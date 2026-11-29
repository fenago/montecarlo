import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Dataset, HintEntry, PrepOptions } from "../engine/types";
import { parseText } from "./parse";
import { prepare, prepareForSpec, robustZ, tukeyFences, type PrepUse } from "./prepare";
import { profileDataset } from "./profile";

const csv = (file: string) => readFileSync(join(process.cwd(), "public", "samples", file), "utf8");
const base: PrepOptions = { missing: "auto", outliers: "keep", duplicates: "auto" };
const pipeUse: PrepUse = {
  kind: "rows",
  columns: ["deal", "stage", "amount", "win_probability"],
  required: ["amount", "win_probability"],
  groupColumn: "stage",
  roles: { amount: "amount", probability: "win_probability" },
};
const total = (ds: Dataset) => ds.rows.reduce((a, r) => a + (r.amount as number) * (r.win_probability as number), 0);
const WAYNE = 5;

describe("robust helpers", () => {
  it("robustZ and tukeyFences known answers", () => {
    const v = [...Array.from({ length: 20 }, (_, i) => i + 1), 500];
    const z = robustZ(v);
    expect(z[20]).toBeCloseTo((0.6745 * 489) / 5, 6);
    expect(tukeyFences(v, 3)[1]).toBeCloseTo(46, 9);
  });
});

describe("KAT-2.1 blank probability", () => {
  const raw = csv("sales_pipeline.csv").split("\n");
  const clean = parseText(raw.join("\n"), "p");
  const lines = [...raw];
  lines[WAYNE + 1] = "Wayne Enterprises,Proposal,185000,,2027-02";
  const ds = parseText(lines.join("\n"), "p");
  it("fixture is the 378,900 pipeline", () => expect(total(clean)).toBeCloseTo(378_900, 6));
  it("drop-row lowers the expected total by 27,750 and lists the row", () => {
    const { dataset, report } = prepare(ds, { prep: { ...base, missing: "drop-row" }, use: pipeUse });
    expect(dataset.rows.length).toBe(ds.rows.length - 1);
    expect(report.excluded).toEqual([{ row: WAYNE, column: "win_probability", reason: "missing", expectedImpact: 27_750 }]);
    expect(total(dataset)).toBeCloseTo(378_900 - 27_750, 6);
    expect(report.rowsUsed).toBe(ds.rows.length - 1);
  });
  it("impute-median by stage restores 378,900", () => {
    const { dataset, report } = prepare(ds, { prep: { ...base, missing: "impute-median" }, use: pipeUse });
    expect(total(dataset)).toBeCloseTo(378_900, 6);
    expect(report.changed).toEqual([{ row: WAYNE, column: "win_probability", from: null, to: 0.15, reason: "imputed-group-median" }]);
  });
  it("auto: ≤ 10% blank probability with a group column imputes", () => {
    const { dataset } = prepare(ds, { prep: base, use: pipeUse });
    expect(total(dataset)).toBeCloseTo(378_900, 6);
  });
  it("does not mutate its input and passes meta through", () => {
    const frozen = JSON.stringify(ds);
    const withMeta: Dataset = { ...ds, meta: { kind: "x", a: [1] } };
    const out = prepare(withMeta, { prep: { ...base, missing: "drop-row" }, use: pipeUse });
    expect(JSON.stringify(ds)).toBe(frozen);
    expect(withMeta.rows).toHaveLength(ds.rows.length);
    expect(out.dataset.meta).toEqual({ kind: "x", a: [1] });
  });
});

describe("KAT-2.2 outliers", () => {
  const ds: Dataset = {
    name: "o",
    columns: ["x"],
    rows: [...Array.from({ length: 20 }, (_, i) => i + 1), 500].map((x) => ({ x })),
    warnings: [],
  };
  it("flags only 500 and keeps it by default", () => {
    const { dataset, report } = prepare(ds, { prep: base });
    expect(report.outliers).toHaveLength(1);
    expect(report.outliers[0]).toMatchObject({ row: 20, column: "x", value: 500, extreme: true, action: "keep" });
    expect(report.outliers[0].z).toBeCloseTo(65.97, 1);
    expect(dataset.rows[20].x).toBe(500);
  });
  it("cap goes to 46", () => {
    const { dataset, report } = prepare(ds, { prep: { ...base, outliers: "cap" } });
    expect(dataset.rows[20].x).toBeCloseTo(46, 9);
    expect(report.changed).toEqual([{ row: 20, column: "x", from: 500, to: 46, reason: "capped" }]);
    expect(ds.rows[20].x).toBe(500);
  });
  it("exclude blanks the value and reports it", () => {
    const { dataset, report } = prepare(ds, { prep: { ...base, outliers: "exclude" } });
    expect(dataset.rows[20].x).toBeNull();
    expect(report.excluded).toEqual([{ row: 20, column: "x", reason: "outlier" }]);
  });
  it("time-series variant flags exactly t = 20, not the trend", () => {
    let seed = 123456789;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
    const rows = Array.from({ length: 40 }, (_, k) => {
      const t = k + 1;
      return { t, y: 100 + 2 * t + gauss() + (t === 20 ? 30 : 0) };
    });
    const ts: Dataset = { name: "ts", columns: ["t", "y"], rows, warnings: [] };
    const { report } = prepare(ts, { prep: base, timeColumn: "t" });
    expect(report.outliers.map((o) => [o.column, o.row])).toEqual([["y", 19]]);
    expect(report.timeColumn).toBe("t");
  });
});

describe("KAT-2.3 one 70 in a probability column", () => {
  const lines = csv("sales_pipeline.csv").split("\n");
  lines[2] = "Globex expansion,Proposal,125000,70,2026-12"; // was 0.15 → row 1; make it a stray 70 on Acme instead
  lines[1] = "Acme Corp renewal,Negotiation,30000,70,2026-12";
  lines[2] = "Globex expansion,Proposal,125000,0.15,2026-12";
  const ds = parseText(lines.join("\n"), "p");
  it("keeps the probability role and fills scaleMix", () => {
    const p = profileDataset(ds).find((c) => c.name === "win_probability")!;
    expect(p.type).toBe("probability");
    expect(p.roles[0]).toBe("probability");
    expect(p.scaleMix).toEqual({ fractions: 23, percents: 1, invalid: 0 });
  });
  it("converts the 70 to 0.70 and the total equals the clean file", () => {
    const { dataset, report } = prepare(ds, { prep: base, use: pipeUse });
    expect(dataset.rows[0].win_probability).toBeCloseTo(0.7, 12);
    expect(total(dataset)).toBeCloseTo(378_900, 6);
    expect(report.changed).toEqual([{ row: 0, column: "win_probability", from: 70, to: 0.7, reason: "rescaled" }]);
  });
  it("a whole percent column is converted", () => {
    const pc = parseText("deal,win_probability,amount\nA,70,10\nB,15,10\nC,40,10\nD,95,10\nE,5,10\n", "p");
    const prof = profileDataset(pc).find((c) => c.name === "win_probability")!;
    expect(prof.roles[0]).toBe("probability");
    const { dataset } = prepare(pc, { prep: base });
    expect(dataset.rows.map((r) => r.win_probability)).toEqual([0.7, 0.15, 0.4, 0.95, 0.05]);
  });
});

describe("KAT-2.3b stray percent with a window", () => {
  it("decides the probability scale on the full column, then applies it in-window", () => {
    const lines = csv("sales_pipeline.csv").split("\n");
    lines[1] = "Acme Corp renewal,Negotiation,30000,70,2026-12";
    const ds = parseText(lines.join("\n"), "p");
    const window = { dateColumn: "close_month", start: "2026-10-01", end: "2026-12-31" };
    const use: PrepUse = { ...pipeUse, columns: [...pipeUse.columns, "close_month"], window };
    const { dataset, report } = prepare(ds, { prep: base, use });
    expect(report.rowsUsed).toBeLessThan(24);
    expect(dataset.rows.find((r) => r.deal === "Acme Corp renewal")!.win_probability).toBeCloseTo(0.7, 12);
    expect(report.changed).toEqual([{ row: 0, column: "win_probability", from: 70, to: 0.7, reason: "rescaled" }]);
    // via prepareForSpec
    const spec = {
      prep: base,
      context: { hints: [] },
      model: { kind: "rows", amountColumn: "amount", probabilityColumn: "win_probability", dependence: { groupColumn: "stage" }, window },
    } as never;
    const r2 = prepareForSpec(ds, spec);
    expect(r2.report.changed.some((c) => c.reason === "rescaled" && c.to === 0.7)).toBe(true);
  });
});

describe("KAT-2.4 duplicates", () => {
  it("3 exact duplicates are dropped, total unchanged", () => {
    const lines = csv("sales_pipeline.csv").trimEnd().split("\n");
    const ds = parseText([...lines, lines[2], lines[5], lines[7]].join("\n"), "p");
    const { dataset, report } = prepare(ds, { prep: base, use: pipeUse });
    expect(report.excluded.filter((e) => e.reason === "duplicate")).toHaveLength(3);
    expect(report.duplicates.filter((d) => d.action === "drop")).toHaveLength(3);
    expect(total(dataset)).toBeCloseTo(378_900, 6);
    expect(report.rowsIn - report.rowsUsed).toBe(3);
  });
  it("without a key the rows are kept and counted", () => {
    const ds = parseText("a,b\n1,2\n1,2\n3,4\n", "d");
    const { dataset, report } = prepare(ds, { prep: base });
    expect(dataset.rows).toHaveLength(3);
    expect(report.duplicates).toEqual([{ row: 1, firstRow: 0, exact: true, action: "keep" }]);
  });
});

describe("KAT-11 adjust hint", () => {
  it("adjust(revenue, 2024-09, -50,000) → 255,800 and the outlier flag is gone", () => {
    const lines = csv("monthly_financials.csv").trimEnd().split("\n");
    const i = lines.findIndex((l) => l.startsWith("2024-09"));
    const [m, , e, c] = lines[i].split(",");
    lines[i] = [m, 305_800, e, c].join(",");
    const ds = parseText(lines.join("\n"), "m");
    const before = prepare(ds, { prep: base });
    expect(before.report.outliers.some((o) => o.column === "revenue" && o.row === i - 1)).toBe(true);
    const hint = {
      id: "h1", text: "one-off", source: "notes", kind: "adjust", column: "revenue", delta: -50_000,
      where: { column: "month", op: "=", value: "2024-09" },
    } as HintEntry;
    const { dataset, report } = prepare(ds, { prep: base, hints: [hint] });
    expect(dataset.rows[i - 1].revenue).toBe(255_800);
    expect(report.changed).toEqual([{ row: i - 1, column: "revenue", from: 305_800, to: 255_800, reason: "adjusted", hint: "h1" }]);
    expect(report.outliers.some((o) => o.column === "revenue")).toBe(false);
  });
});

describe("other rules", () => {
  it("swaps reversed low/high and clamps the mode", () => {
    const ds = parseText("task,optimistic,likely,pessimistic\nA,10,12,20\nB,30,25,15\nC,5,50,9\n", "t");
    const { dataset, report } = prepare(ds, { prep: base });
    expect(dataset.rows[1]).toMatchObject({ optimistic: 15, pessimistic: 30, likely: 25 });
    expect(dataset.rows[2].likely).toBe(9);
    expect(report.changed.every((c) => c.reason === "swapped")).toBe(true);
  });
  it("interpolates a short interior gap in a series and reports it", () => {
    const rows = Array.from({ length: 12 }, (_, k) => ({ month: `2024-${String(k + 1).padStart(2, "0")}`, v: k === 4 ? null : 10 + k }));
    const ds: Dataset = { name: "s", columns: ["month", "v"], rows, warnings: [] };
    const use: PrepUse = { kind: "variables", columns: ["month", "v"], required: [] };
    const { dataset, report } = prepare(ds, { prep: base, use, timeColumn: "month" });
    expect(dataset.rows[4].v).toBe(14);
    expect(report.changed[0]).toMatchObject({ row: 4, column: "v", reason: "interpolated" });
    expect(report.granularity).toBe("month");
  });
  it("hint exclude drops matching rows", () => {
    const ds: Dataset = { name: "s", columns: ["year", "v"], rows: [2019, 2020, 2021].map((year) => ({ year: String(year) + "-06", v: 1 })), warnings: [] };
    const hint = { id: "e", text: "", source: "notes", kind: "exclude", where: { column: "year", op: "=", value: "2020" } } as HintEntry;
    const { dataset, report } = prepare(ds, { prep: base, hints: [hint] });
    expect(dataset.rows).toHaveLength(2);
    expect(report.excluded).toEqual([{ row: 1, reason: "hint" }]);
  });
});

describe("duplicate periods in a series (aggregated)", () => {
  const rows = [
    { month: "2024-01", revenue: 10, cash: 100 },
    { month: "2024-02", revenue: 20, cash: 110 },
    { month: "2024-02", revenue: 5, cash: 90 },
    { month: "2024-03", revenue: 30, cash: 120 },
  ];
  const ds: Dataset = { name: "s", columns: ["month", "revenue", "cash"], rows, warnings: [] };
  const use: PrepUse = { kind: "variables", columns: ["month", "revenue", "cash"], required: [] };
  it("sums flows and keeps the last stock, listing folded and surviving rows", () => {
    const { dataset, report } = prepare(ds, {
      prep: base, use, timeColumn: "month",
      foldSeries: [{ column: "revenue", kind: "flow" }, { column: "cash", kind: "stock" }],
    });
    expect(dataset.rows).toHaveLength(3);
    expect(dataset.rows[1]).toMatchObject({ revenue: 25, cash: 90 });
    expect(report.excluded).toEqual([{ row: 2, reason: "aggregated" }]);
    expect(report.changed.map((c) => [c.row, c.column, c.from, c.to, c.reason])).toEqual([
      [1, "revenue", 20, 25, "aggregated"],
      [1, "cash", 110, 90, "aggregated"],
    ]);
    expect(report.rowsUsed).toBe(3);
  });
  it("prepareForSpec folds only series inputs (flow by name, stock by name)", () => {
    const spec = {
      prep: base,
      context: { hints: [] },
      model: {
        kind: "variables",
        inputs: [{ id: "rev", column: "revenue" }, { id: "bal", column: "cash" }],
        timeSeries: { timeColumn: "month", granularity: "month", series: ["rev"] },
      },
    } as never;
    const { dataset, report } = prepareForSpec(ds, spec);
    expect(dataset.rows[1].revenue).toBe(25);
    expect(dataset.rows[1].cash).toBe(110); // not a series input: first row kept
    expect(report.excluded[0]).toMatchObject({ row: 2, reason: "aggregated" });
  });
  it("without foldSeries nothing is merged", () => {
    expect(prepare(ds, { prep: base, use, timeColumn: "month" }).dataset.rows).toHaveLength(4);
  });
});

describe("calendar / regular", () => {
  it("period index is not calendar; dates are", () => {
    const idx = parseText("period,v\n" + Array.from({ length: 10 }, (_, i) => `${i + 1},${i * 3}`).join("\n"), "i");
    const p = profileDataset(idx)[0];
    expect(p).toMatchObject({ granularity: "irregular", regular: true, calendar: false });
    const dt = parseText("month,v\n" + Array.from({ length: 10 }, (_, i) => `2024-${String(i + 1).padStart(2, "0")},${i}`).join("\n"), "d");
    expect(profileDataset(dt)[0]).toMatchObject({ granularity: "month", regular: true, calendar: true });
    const r = prepare(idx, { prep: base, timeColumn: "period" }).report;
    expect(r).toMatchObject({ regular: true, calendar: false });
    expect(prepare(dt, { prep: base, timeColumn: "month" }).report).toMatchObject({ regular: true, calendar: true, granularity: "month" });
  });
});
