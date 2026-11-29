import { describe, expect, it } from "vitest";
import { CHIPS, chipHint, chipSentence, interpretNotes, OTHER_OPTION, matchesCond, resolveHints, resolveWindow } from "./hints";
import { makeDataset } from "./propose.fixtures";
import type { ColumnProfile, ContextChipId, HintEntry } from "./types";

const AS_OF = "2026-11-29";

/** Core of a hint: the structured part without id/text/source metadata. */
function core(h: HintEntry): Record<string, unknown> {
  const { id: _i, text: _t, source: _s, chip: _c, evidence: _e, dismissed: _d, applied: _a, note: _n, ...rest } = h;
  return rest;
}

const months36 = Array.from({ length: 36 }, (_, i) => `${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
const financials = makeDataset(
  "monthly_financials.csv",
  [
    { name: "month", type: "date", roles: ["period"] },
    { name: "revenue", type: "currency", roles: ["amount"] },
    { name: "expenses", type: "currency", roles: ["amount"] },
    { name: "new_customers", type: "number", roles: ["quantity"] },
  ],
  months36.map((m, i) => [m, 200000 + i * 3000 + (m === "2024-09" ? 50000 : 0), 150000 + i * 2000, 30 + (i % 7)]),
);
financials.profiles[0].granularity = "month";
financials.profiles[0].regular = true;

const pipelineWithIndustry = makeDataset(
  "pipeline.csv",
  [
    { name: "deal", type: "text", roles: ["label"] },
    { name: "industry", type: "category", roles: ["group"] },
    { name: "amount", type: "currency", roles: ["amount"] },
    { name: "win_probability", type: "probability", roles: ["probability"] },
    { name: "close_month", type: "date", roles: ["period"] },
  ],
  [
    ["Acme", "Retail", 30000, 0.7, "2026-12"],
    ["Globex", "Energy", 125000, 0.15, "2026-12"],
    ["Initech", "Retail", 210000, 0.1, "2027-01"],
    ["Umbrella", "Energy", 52000, 0.55, "2027-02"],
  ],
);
const pipelineNoIndustry = makeDataset(
  "pipeline.csv",
  [
    { name: "deal", type: "text", roles: ["label"] },
    { name: "stage", type: "category", roles: [] },
    { name: "amount", type: "currency", roles: ["amount"] },
    { name: "win_probability", type: "probability", roles: ["probability"] },
    { name: "close_month", type: "date", roles: ["period"] },
  ],
  [
    ["Acme", "Proposal", 30000, 0.7, "2026-12"],
    ["Globex", "Commit", 125000, 0.15, "2026-12"],
    ["Initech", "Proposal", 210000, 0.1, "2027-01"],
  ],
);
const projects = makeDataset(
  "project_estimates.csv",
  [
    { name: "task", type: "text", roles: ["label"] },
    { name: "owner", type: "category", roles: ["group"] },
    { name: "optimistic_days", type: "number", roles: ["low", "duration"] },
    { name: "most_likely_days", type: "number", roles: ["mode", "duration"] },
    { name: "pessimistic_days", type: "number", roles: ["high", "duration"] },
  ],
  [
    ["Design", "Priya", 3, 5, 9],
    ["Build", "Marcus", 4, 6, 12],
    ["Test", "Priya", 3, 5, 8],
  ],
);
const inventory = makeDataset(
  "inventory_demand.csv",
  [
    { name: "date", type: "date", roles: ["period"] },
    { name: "units_demanded", type: "number", roles: ["quantity"] },
    { name: "lead_time_days", type: "number", roles: ["duration"] },
  ],
  Array.from({ length: 20 }, (_, i) => [`2026-06-${String(i + 1).padStart(2, "0")}`, 40 + (i % 9) * 5, 12 + (i % 4)]),
);
inventory.profiles[0].granularity = "day";

const one = (notes: string, profiles: ColumnProfile[]) => {
  const hs = interpretNotes(notes, profiles, AS_OF);
  expect(hs).toHaveLength(1);
  return hs[0];
};

describe("CHIPS", () => {
  it("has the nine chips of data-context.md §3.3.1: five visible, four behind More", () => {
    expect(CHIPS.map((c) => c.id)).toEqual([
      "rowIsPeriod", "rowIsItem", "oneOffSpike", "growsOverTime", "seasonal", "cantBeNegative", "moveTogether", "optimistic", "recentMatters",
    ]);
    expect(CHIPS.filter((c) => !c.more)).toHaveLength(5);
    expect(new Set(CHIPS.map((c) => c.label)).size).toBe(9);
    expect(CHIPS.find((c) => c.id === "rowIsItem")?.asks).toBe("rowNoun");
    expect(CHIPS.find((c) => c.id === "rowIsPeriod")?.asks).toBe("period");
  });

  it("fills the chip sentence with the follow-up value (copy context.chipText.*)", () => {
    expect(chipSentence("rowIsPeriod", "Week")).toBe("Each row is one week.");
    expect(chipSentence("rowIsItem", "Deal")).toBe("Each row is one deal.");
    expect(chipSentence("seasonal")).toBe("The business is seasonal.");
  });
});

describe("chipHint", () => {
  it("the row-noun chip offers Deal · Task · Project · Item · Other… (copy context.ask.rowNoun.options); Other falls back to the data's noun", () => {
    const chip = CHIPS.find((c) => c.id === "rowIsItem")!;
    expect(chip.options?.map((o) => o.label)).toEqual(["Deal", "Task", "Project", "Item", "Other…"]);
    expect(chip.options?.at(-1)).toEqual({ value: OTHER_OPTION, label: "Other…", other: true });
    expect(CHIPS.find((c) => c.id === "rowIsPeriod")!.options?.map((o) => o.value)).toEqual(["day", "week", "month", "quarter", "year"]);
    // "Other…" picked but nothing typed yet: never "Each row is a other."
    const h = chipHint("rowIsItem", OTHER_OPTION, pipelineWithIndustry.profiles);
    expect(h.text).not.toMatch(/\bother\b/i);
    expect(chipSentence("rowIsItem", OTHER_OPTION)).toBe("Each row is one item.");
    // a typed word is used as is
    expect(core(chipHint("rowIsItem", "Policies", pipelineWithIndustry.profiles))).toEqual({ kind: "rowMeaning", is: "item", noun: "policy" });
  });

  it.each<[ContextChipId, string | undefined, Record<string, unknown>]>([
    ["rowIsPeriod", "month", { kind: "rowMeaning", is: "period", period: "month" }],
    ["rowIsItem", "Deal", { kind: "rowMeaning", is: "item", noun: "deal" }],
    ["oneOffSpike", undefined, { kind: "outliers", action: "exclude" }],
    ["growsOverTime", undefined, { kind: "trend", expect: "growth" }],
    ["seasonal", undefined, { kind: "seasonality", on: true }],
    ["cantBeNegative", undefined, { kind: "bounds", min: 0 }],
    ["optimistic", undefined, { kind: "bias", factor: 1.1 }],
    ["recentMatters", undefined, { kind: "recency" }],
  ])("%s → %o", (id, value, expected) => {
    const h = chipHint(id, value, financials.profiles);
    expect(core(h)).toEqual(expected);
    expect(h).toMatchObject({ id: `chip:${id}`, source: "chip", chip: id });
    expect(h.text.length).toBeGreaterThan(5);
  });

  it("writes the copy.md echo lines", () => {
    expect(chipHint("rowIsPeriod", undefined, financials.profiles).text).toBe("Each row is one month, in order of month.");
    expect(chipHint("growsOverTime", undefined, financials.profiles).text).toBe("Check for growth over time.");
    expect(chipHint("seasonal", undefined, financials.profiles).text).toBe("Look for a pattern that repeats every year.");
    expect(chipHint("seasonal", undefined, inventory.profiles).text).toBe("Look for a pattern that repeats every week.");
    expect(chipHint("cantBeNegative", undefined, financials.profiles).text).toBe("Never go below zero.");
    expect(chipHint("recentMatters", undefined, financials.profiles).text).toBe("Give recent months more weight.");
  });

  it("moveTogether picks the group column for a rows model", () => {
    const h = chipHint("moveTogether", undefined, pipelineWithIndustry.profiles);
    expect(core(h)).toEqual({ kind: "correlate", group: "industry", strength: "medium" });
    expect(h.text).toBe("Deals in the same industry move together.");
    expect(core(chipHint("moveTogether", undefined, financials.profiles))).toEqual({ kind: "correlate", strength: "medium" });
  });

  it("rowIsPeriod falls back to the detected grain", () => {
    expect(core(chipHint("rowIsPeriod", undefined, inventory.profiles))).toMatchObject({ period: "day" });
  });

  it("chip toggle round-trip: the inserted sentence reads back as the same hint and is de-duplicated, removal restores the notes", () => {
    const before = "Each row is a month.";
    for (const id of ["oneOffSpike", "growsOverTime", "seasonal", "cantBeNegative", "optimistic"] as ContextChipId[]) {
      const chip = chipHint(id, undefined, financials.profiles);
      const notes = `${before}\n${chipSentence(id)}`;
      const fromNotes = interpretNotes(notes, financials.profiles, AS_OF);
      const same = fromNotes.find((h) => h.kind === chip.kind);
      expect(same && core(same), id).toEqual(core(chip));
      const resolved = resolveHints([chip, ...fromNotes], financials.dataset, financials.profiles);
      expect(resolved[0].applied, id).toBe(true);
      const dup = resolved.find((h) => h.source === "notes" && h.kind === chip.kind)!;
      expect(dup.applied, id).toBe(false);
      expect(dup.note, id).toMatch(/^Already covered by/);
      // untoggle: remove the unedited sentence → the notes are back to what the user typed
      expect(notes.replace(`\n${chipSentence(id)}`, "")).toBe(before);
    }
  });
});

describe("interpretNotes — robust-modeling.md §11 table", () => {
  it('"revenue includes a one-off $50k in Sept 2024" → adjust revenue at 2024-09 by −50,000', () => {
    const h = one("Revenue includes a one-off $50k in Sept 2024.", financials.profiles);
    expect(core(h)).toEqual({ kind: "adjust", column: "revenue", where: { column: "month", op: "=", value: "2024-09" }, delta: -50000 });
    expect(h.evidence).toBe("Revenue includes a one-off $50k in Sept 2024.");
    expect(h.source).toBe("notes");
    expect(h.text).toContain("one-off");
  });

  it('"deals in the same industry move together" → correlate {group: industry, strength: medium}', () => {
    const h = one("Deals in the same industry move together.", pipelineWithIndustry.profiles);
    expect(core(h)).toEqual({ kind: "correlate", group: "industry", strength: "medium" });
    expect(h.text).toBe("Deals in the same industry move together.");
  });

  it('"prices rise 5% next year" → drift revenue 5% a year from next January', () => {
    const h = one("Prices rise 5% next year.", financials.profiles);
    expect(core(h)).toEqual({ kind: "drift", column: "revenue", ratePerYear: 0.05, from: "2027-01" });
  });

  it('"ignore 2020, that was COVID" → exclude where year = 2020', () => {
    const h = one("Ignore 2020, that was COVID.", financials.profiles);
    expect(core(h)).toEqual({ kind: "exclude", where: { column: "month", op: "=", value: "2020" } });
  });

  it('"our estimates are usually 20% optimistic" → bias 1.2', () => {
    const h = one("Our estimates are usually 20% optimistic.", projects.profiles);
    expect(core(h)).toEqual({ kind: "bias", factor: 1.2 });
  });

  it('"we lose Acme (−$20k/month) from March" → level revenue −20,000 from 2027-03', () => {
    const h = one("We lose Acme (−$20k/month) from March.", financials.profiles);
    expect(core(h)).toEqual({ kind: "level", column: "revenue", delta: -20000, from: "2027-03" });
  });

  it('"lead time never under 10 days" → bounds lead_time_days min 10', () => {
    const h = one("Lead time is never under 10 days.", inventory.profiles);
    expect(core(h)).toEqual({ kind: "bounds", column: "lead_time_days", min: 10 });
  });

  it('"only count deals closing this quarter" → window ending 2026-12-31', () => {
    const h = interpretNotes("Only count deals closing this quarter.", pipelineNoIndustry.profiles, AS_OF).find((x) => x.kind === "window")!;
    expect(core(h)).toEqual({ kind: "window", end: "2026-12-31" });
  });

  it("reads 'can't be negative', 'recent matters', 'not seasonal', 'no growth', 'sandbag' and 'independent'", () => {
    expect(core(one("Demand can't be negative.", inventory.profiles))).toEqual({ kind: "bounds", column: "units_demanded", min: 0 });
    expect(core(one("Recent months matter most.", financials.profiles))).toEqual({ kind: "recency" });
    expect(core(one("We're not seasonal.", financials.profiles))).toEqual({ kind: "seasonality", on: false });
    expect(core(one("Revenue has been flat.", financials.profiles))).toEqual({ kind: "trend", expect: "none" });
    expect(core(one("The team likes to sandbag.", projects.profiles))).toEqual({ kind: "bias", factor: 0.9 });
    expect(core(one("Revenue and expenses are independent.", financials.profiles))).toEqual({ kind: "independent", columns: ["expenses", "revenue"] });
    expect(core(one("Treat the low and high as hard limits.", projects.profiles))).toEqual({ kind: "meaning", value: "absolute" });
    expect(core(one("A blank in revenue means zero.", financials.profiles))).toEqual({ kind: "meaning", column: "revenue", value: "missing-is-zero" });
  });
});

describe("interpretNotes — the sample placeholders (copy context.placeholder.*)", () => {
  it("pipeline: a deal per row; industry grouping (no such column → kept for resolveHints to flag)", () => {
    const hs = interpretNotes(
      "Each row is a deal in our Q3 pipeline. Amounts are in USD. Deals in the same industry tend to close together.",
      pipelineNoIndustry.profiles,
      AS_OF,
    );
    expect(hs.map(core)).toEqual([
      { kind: "rowMeaning", is: "item", noun: "deal" },
      { kind: "unit", unit: "currency", currencySymbol: "$" },
      { kind: "correlate", group: "industry", strength: "medium" },
    ]);
    expect(hs[1].text).toBe("Amounts are in dollars ($).");
  });

  it("projects: a task per row; 20% optimistic", () => {
    const hs = interpretNotes("Each row is a task. Days are working days. Our estimates usually run about 20% optimistic.", projects.profiles, AS_OF);
    expect(hs.map(core)).toEqual([
      { kind: "rowMeaning", is: "item", noun: "task" },
      { kind: "bias", factor: 1.2 },
    ]);
  });

  it("financials: a month per row; seasonal December; steady growth", () => {
    const hs = interpretNotes(
      "Each row is a month. Amounts are in USD. December is always our busiest month, and revenue has grown steadily.",
      financials.profiles,
      AS_OF,
    );
    expect(hs.map(core)).toEqual([
      { kind: "rowMeaning", is: "period", period: "month" },
      { kind: "unit", unit: "currency", currencySymbol: "$" },
      { kind: "seasonality", on: true },
      { kind: "trend", expect: "growth" },
    ]);
  });

  it("inventory: holiday spikes are a recurring pattern, not a one-off", () => {
    const hs = interpretNotes(
      "Each row is a day. Demand spikes on public holidays. Lead times got longer after we changed supplier in March.",
      inventory.profiles,
      AS_OF,
    );
    expect(hs.map(core)).toEqual([
      { kind: "rowMeaning", is: "period", period: "day" },
      { kind: "seasonality", on: true },
    ]);
  });

  it("own file: a one-off bulk order in March 2023 → exclude that month", () => {
    const hs = interpretNotes("Each row is a month of sales in euros. March 2023 had a one-off bulk order.", financials.profiles, AS_OF);
    expect(hs.map(core)).toEqual([
      { kind: "rowMeaning", is: "period", period: "month" },
      { kind: "unit", column: "revenue", unit: "currency", currencySymbol: "€" },
      { kind: "exclude", where: { column: "month", op: "=", value: "2023-03" } },
    ]);
    expect(hs[1].text).toBe("revenue is in euros (€).");
  });

  it("units from notes (contract §7.5): currency words and symbols, days; a money amount is not a unit", () => {
    expect(core(interpretNotes("Amounts are in GBP.", financials.profiles, AS_OF)[0])).toEqual({ kind: "unit", unit: "currency", currencySymbol: "£" });
    expect(core(interpretNotes("lead_time_days is in days.", inventory.profiles, AS_OF)[0])).toEqual({ kind: "unit", column: "lead_time_days", unit: "days" });
    expect(interpretNotes("We lost $50k in March.", financials.profiles, AS_OF).filter((h) => h.kind === "unit")).toEqual([]);
  });

  it("unrecognised text produces nothing", () => {
    expect(interpretNotes("The starting quarterback was injured for weeks 4–6.", financials.profiles, AS_OF)).toEqual([]);
    expect(interpretNotes("", financials.profiles, AS_OF)).toEqual([]);
    expect(interpretNotes("Thanks!", financials.profiles, AS_OF)).toEqual([]);
  });

  it("ids are stable for the same text and differ between hints", () => {
    const a = interpretNotes("Revenue has grown steadily. The business is seasonal.", financials.profiles, AS_OF);
    const b = interpretNotes("Revenue has grown steadily. The business is seasonal.", financials.profiles, AS_OF);
    expect(a.map((h) => h.id)).toEqual(b.map((h) => h.id));
    expect(new Set(a.map((h) => h.id)).size).toBe(a.length);
  });
});

describe("resolveHints", () => {
  it("a hint for a missing column → applied: false + note", () => {
    const [h] = interpretNotes("Deals in the same industry tend to close together.", pipelineNoIndustry.profiles, AS_OF);
    const [r] = resolveHints([h], pipelineNoIndustry.dataset, pipelineNoIndustry.profiles);
    expect(r.applied).toBe(false);
    expect(r.note).toContain("industry");
    const [ok] = resolveHints(interpretNotes("Deals in the same industry move together.", pipelineWithIndustry.profiles, AS_OF), pipelineWithIndustry.dataset, pipelineWithIndustry.profiles);
    expect(ok.applied).toBe(true);
  });

  it("fixes column case and validates periods against the data", () => {
    const hint: HintEntry = { kind: "adjust", column: "Revenue", where: { column: "Month", op: "=", value: "2024-09" }, delta: -50000, id: "x", text: "t", source: "claude", evidence: "e" };
    const [r] = resolveHints([hint], financials.dataset, financials.profiles);
    expect(r).toMatchObject({ applied: true, column: "revenue", where: { column: "month", op: "=", value: "2024-09" } });
    const [none] = resolveHints([{ ...hint, where: { column: "month", op: "=", value: "2019-01" } }], financials.dataset, financials.profiles);
    expect(none.applied).toBe(false);
    expect(none.note).toMatch(/No rows/);
    const [notNum] = resolveHints([{ ...hint, column: "month" }], financials.dataset, financials.profiles);
    expect(notNum.applied).toBe(false);
  });

  it("needs a date column for time hints, low/high columns for bounds meaning; recency is noted, not applied", () => {
    const noTime = makeDataset("t", [{ name: "amount", type: "currency", roles: ["amount"] }], [[1], [2], [3]]);
    const [t] = resolveHints([chipHint("growsOverTime", undefined, noTime.profiles)], noTime.dataset, noTime.profiles);
    expect(t).toMatchObject({ applied: false });
    const [m] = resolveHints([{ kind: "meaning", value: "absolute", id: "m", text: "t", source: "notes" }], financials.dataset, financials.profiles);
    expect(m.applied).toBe(false);
    const [r] = resolveHints([chipHint("recentMatters", undefined, financials.profiles)], financials.dataset, financials.profiles);
    expect(r.applied).toBe(false);
    expect(r.note).toBeTruthy();
  });

  it("a chip beats a conflicting note; dismissed entries pass through; the input is not mutated", () => {
    const chip = chipHint("growsOverTime", undefined, financials.profiles);
    const [note] = interpretNotes("Revenue has been flat.", financials.profiles, AS_OF);
    const dismissed = { ...chipHint("seasonal", undefined, financials.profiles), dismissed: true };
    const input = [note, chip, dismissed];
    const snapshot = JSON.stringify(input);
    const out = resolveHints(input, financials.dataset, financials.profiles);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(out[1].applied).toBe(true);
    expect(out[0]).toMatchObject({ applied: false });
    expect(out[0].note).toContain("Check for growth over time.");
    expect(out[2]).toBe(dismissed);
  });
});

describe("resolveWindow (asOf 2026-11-29)", () => {
  it.each([
    ["What's the chance we close more than $400,000 this quarter?", { end: "2026-12-31" }],
    ["this month", { end: "2026-11-30" }],
    ["this year", { end: "2026-12-31" }],
    ["next quarter", { start: "2027-01-01", end: "2027-03-31" }],
    ["next month", { start: "2026-12-01", end: "2026-12-31" }],
    ["by March", { end: "2027-03-31" }],
    ["before March", { end: "2027-02-28" }],
    ["by the end of the year", { end: "2026-12-31" }],
    ["in Q1", { start: "2027-01-01", end: "2027-03-31" }],
    ["by Q4 2027", { end: "2027-12-31" }],
    ["by 2027-02-15", { end: "2027-02-15" }],
  ])("%s", (q, expected) => {
    const w = resolveWindow(q, AS_OF);
    expect(w && { ...(w.start ? { start: w.start } : {}), end: w.end }).toEqual(expected);
  });

  it("no window → null", () => {
    expect(resolveWindow("How likely are we to finish within 120 days?", AS_OF)).toBeNull();
    expect(resolveWindow("What will total profit be over the next 12 months?", AS_OF)).toBeNull();
  });
});

describe("matchesCond", () => {
  it("matches partial ISO dates by period and numbers by value", () => {
    expect(matchesCond({ m: "2020-04" }, { column: "m", op: "=", value: "2020" })).toBe(true);
    expect(matchesCond({ m: "2021-01-15" }, { column: "m", op: "=", value: "2020" })).toBe(false);
    expect(matchesCond({ m: "2024-09-30" }, { column: "m", op: "=", value: "2024-09" })).toBe(true);
    expect(matchesCond({ m: "2026-12" }, { column: "m", op: "<=", value: "2026-12-31" })).toBe(true);
    expect(matchesCond({ m: "2027-01" }, { column: "m", op: "<=", value: "2026-12-31" })).toBe(false);
    expect(matchesCond({ m: "2023-06" }, { column: "m", op: "between", value: ["2023-01", "2023-12"] })).toBe(true);
    expect(matchesCond({ x: 5 }, { column: "x", op: ">", value: 3 })).toBe(true);
    expect(matchesCond({ x: null }, { column: "x", op: "=", value: 0 })).toBe(false);
    expect(matchesCond({ s: "Retail" }, { column: "s", op: "=", value: "retail" })).toBe(true);
  });
});
