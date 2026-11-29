import { describe, expect, it } from "vitest";
import { buildProposalFromChoice, buildSpecFromChoice, defaultRange, niceCeil, parseQuestion, proposeModel, ProposalBuildError } from "./propose";
import { ProposalSchema, validateSpec, wordCount, type ProposalChoice } from "./spec";
import { cfbMatchup, inventoryDemand, makeDataset, monthlyFinancials, projectEstimates, salesPipeline, stats } from "./propose.fixtures";
import { defaultPrep, defaultTimePrefs, migrateSpec, V2_DEFAULTS } from "./migrate";
import { chipHint, interpretNotes } from "./hints";
import type { CompoundModel, DataContext, HintEntry, Proposal, RowsModel, VariablesModel } from "./types";

const AS_OF = "2026-11-29";
const ctx = (over: Partial<DataContext> = {}): DataContext => ({ notes: "", hints: [], columns: [], prep: defaultPrep(), time: defaultTimePrefs(), asOf: AS_OF, ...over });

describe("parseQuestion", () => {
  it.each([
    ["What's the chance we close more than $400,000 this quarter?", 400000, "above"],
    ["Can we exceed 400k?", 400000, "above"],
    ["Will revenue be above 1.2m?", 1_200_000, "above"],
    ["Odds we hit $1.5 million", 1_500_000, "above"],
    ["Will we beat 250k?", 250000, "above"],
    ["Is there a chance of at least 300,000?", 300000, "above"],
    ["How likely are we to finish within 120 days?", 120, "below"],
    ["Risk of spending no more than $50k", 50000, "below"],
    ["Probability costs stay under 75k", 75000, "below"],
    ["Will it take less than 90 days?", 90, "below"],
    ["At most 30 days?", 30, "below"],
  ])("%s → %d %s", (q, target, direction) => {
    const p = parseQuestion(q);
    expect(p.target).toBe(target);
    expect(p.direction).toBe(direction);
  });

  it("reads a horizon from 'next 12 months' and keeps it out of the target", () => {
    const p = parseQuestion("How likely are we to make more than $400,000 profit over the next 12 months?");
    expect(p.horizon).toBe(12);
    expect(p.periodWord).toBe("month");
    expect(p.target).toBe(400000);
    expect(p.direction).toBe("above");
  });

  it("treats a bare '12 months' as a horizon and '6 weeks' too", () => {
    expect(parseQuestion("What will profit be in 12 months?")).toMatchObject({ horizon: 12, periodWord: "month" });
    expect(parseQuestion("Total sales for 6 weeks")).toMatchObject({ horizon: 6, periodWord: "week" });
    expect(parseQuestion("What will total profit be over the next 12 months?").target).toBeUndefined();
  });

  it("a bare period word: 'next month' → horizon 1 (PP-4); 'this quarter' → the word only", () => {
    expect(parseQuestion("What's the range of revenue next month?")).toMatchObject({ horizon: 1, periodWord: "month" });
    const q = parseQuestion("close more than $400,000 this quarter?", { asOf: AS_OF });
    expect(q.horizon).toBeUndefined();
    expect(q.periodWord).toBe("quarter");
  });

  it("windows resolve against asOf: 'this quarter' → 2026-12-31 (WP-1), 'by March' → 2027-03-31, 'next quarter' has a start", () => {
    expect(parseQuestion("close more than $400,000 this quarter?", { asOf: AS_OF }).window).toEqual({ end: "2026-12-31", phrase: "this quarter" });
    expect(parseQuestion("revenue by March", { asOf: AS_OF }).window).toMatchObject({ end: "2027-03-31" });
    expect(parseQuestion("deals next quarter", { asOf: AS_OF }).window).toMatchObject({ start: "2027-01-01", end: "2027-03-31" });
    expect(parseQuestion("total revenue?", { asOf: AS_OF }).window).toBeUndefined();
  });

  it("flow vs stock words: 'at the end of' is a level; 'by March' alone is not (contract §7.3)", () => {
    expect(parseQuestion("cash balance at the end of March", { asOf: AS_OF }).aggregateKind).toBe("stock");
    expect(parseQuestion("revenue by March", { asOf: AS_OF }).aggregateKind).toBeUndefined();
  });

  it("'120 days' is a target, not a horizon", () => {
    const p = parseQuestion("finish within 120 days");
    expect(p.horizon).toBeUndefined();
    expect(p.target).toBe(120);
    expect(p.direction).toBe("below");
  });

  it("collects mentioned tokens without stopwords", () => {
    const p = parseQuestion("What will total profit be over the next 12 months?");
    expect(p.mentioned).toContain("profit");
    expect(p.mentioned).not.toContain("the");
  });

  it("ignores bare years", () => {
    expect(parseQuestion("Will we beat $1m in 2027?").target).toBe(1_000_000);
  });

  it("handles a question with no numbers", () => {
    expect(parseQuestion("What could happen?")).toEqual({ mentioned: ["happen"] });
  });
});

function expectValid(p: Proposal, profiles: Parameters<typeof validateSpec>[1], source: Proposal["source"] = "heuristic") {
  const v = validateSpec(p.spec, profiles);
  if (!v.ok) throw new Error(v.errors.join("\n"));
  expect(wordCount(p.spec.explanation)).toBeLessThanOrEqual(80);
  expect(p.source).toBe(source);
  expect(p.spec.trials).toBe(10000);
  expect(p.spec.seed).toBe(42);
  expect(ProposalSchema.safeParse(p).success).toBe(true);
}

describe("proposeModel v2", () => {
  it("sales pipeline → weighted-pipeline; 'this quarter' becomes a window; ρ 0.15 stated", () => {
    const { dataset, profiles } = salesPipeline;
    const p = proposeModel("What's the chance we close more than $400,000 this quarter?", dataset, profiles, ctx());
    expectValid(p, profiles);
    expect(p.spec.template).toBe("weighted-pipeline");
    expect(p.spec.target).toEqual({ value: 400000, direction: "above" });
    const m = p.spec.model as RowsModel;
    expect(m).toMatchObject({ kind: "rows", amountColumn: "amount", probabilityColumn: "win_probability", labelColumn: "deal" });
    expect(m.window).toEqual({ dateColumn: "close_month", end: "2026-12-31" });
    expect(m.dependence).toEqual({ method: "factor", strength: V2_DEFAULTS.correlation["weighted-pipeline"], source: "default" });
    expect(m.amountNoise).toEqual({ cv: 0.1, discount: 0, source: "assumed" });
    expect(m).not.toHaveProperty("amountCv");
    expect(p.spec.explanation).toContain("win_probability");
    expect(p.spec.explanation).toContain("each of your 5 deals with a close_month up to Dec 31, 2026");
    expect(p.spec.assumptions.some((a) => /Deals tend to win or lose together a little/.test(a))).toBe(true);
    expect(p.spec.assumptions.some((a) => /correlation|ρ|p = |lag-1|MASE/.test(a))).toBe(false); // plain words; the number is on the knob
    expect(p.spec.assumptions.some((a) => /Only the 5 deals .* up to Dec 31, 2026 count/.test(a))).toBe(true);
    expect(p.spec.title).toBe("Weighted pipeline — each deal closes or it doesn't");
    expect(p.spec.context).toEqual({ asOf: AS_OF, hints: [] });
    expect(p.spec.prep).toEqual(defaultPrep());
    expect(p.spec.autoTrials).toBe(true);
    const binds = p.spec.parameters.map((x) => x.bind);
    expect(binds.slice(0, 5)).toEqual(["trials", "target.value", "model.amountNoise.cv", "model.amountNoise.discount", "model.probabilityMultiplier"]);
    expect(binds).toContain("model.dependence.strength");
    expect(binds).toContain("model.slip");
    expect(p.spec.parameters[1].format).toBe("currency");
    expect(p.fits?.map((f) => f.id)).toEqual(["amount", "probability"]);
    expect(p.checks?.filter((c) => c.severity === "fix")).toEqual([]);
  });

  it("no window in the question → every deal counts (and the critic says so as info)", () => {
    const { dataset, profiles } = salesPipeline;
    const p = proposeModel("What's the chance we close more than $400,000?", dataset, profiles, ctx());
    expect((p.spec.model as RowsModel).window).toBeUndefined();
    expect(p.spec.explanation).toContain("each of your 10 deals wins");
    expect(p.checks?.find((c) => c.id === "C-24")?.severity).toBe("info");
  });

  it("project estimates → three-point-rollup with P5/P95 bounds and ρ 0.3, both stated", () => {
    const { dataset, profiles } = projectEstimates;
    const p = proposeModel("How likely are we to finish within 120 days?", dataset, profiles, ctx());
    expectValid(p, profiles);
    expect(p.spec.template).toBe("three-point-rollup");
    expect(p.spec.target).toMatchObject({ value: 120, direction: "below" });
    expect(p.spec.output.unit).toBe("days");
    expect(p.spec.model).toMatchObject({
      kind: "rows",
      lowColumn: "optimistic_days",
      modeColumn: "most_likely_days",
      highColumn: "pessimistic_days",
      threePointShape: "pert",
      boundsMeaning: "p5-p95",
      estimateBias: 1,
      dependence: { method: "factor", strength: 0.3, source: "default" },
    });
    expect(p.spec.model).not.toHaveProperty("amountColumn");
    expect(p.spec.assumptions.some((a) => /about 1 in 20 lands below the low, and 1 in 20 above the high/.test(a))).toBe(true);
    expect(p.spec.assumptions.some((a) => /Tasks tend to run over together a little/.test(a))).toBe(true);
    expect(p.spec.parameters.map((x) => x.bind)).toEqual([
      "trials",
      "target.value",
      "model.threePointShape",
      "model.boundsMeaning",
      "model.estimateBias",
      "model.dependence.strength",
      "autoTrials",
      "seed",
    ]);
    expect(p.spec.parameters.find((x) => x.bind === "model.dependence.strength")?.group).toBe("How inputs behave");
    expect(p.spec.parameters.find((x) => x.bind === "model.boundsMeaning")?.advanced).toBe(true);
  });

  it("monthly financials → period-projection: series inputs with a time-series model, fits via fitInput", () => {
    const { dataset, profiles } = monthlyFinancials;
    const p = proposeModel("How likely are we to make more than $400,000 profit over the next 12 months?", dataset, profiles, ctx());
    expectValid(p, profiles);
    expect(p.spec.template).toBe("period-projection");
    expect(p.spec.target).toEqual({ value: 400000, direction: "above" });
    const m = p.spec.model as VariablesModel;
    expect(m.expression).toBe("revenue - expenses");
    expect(m.inputs.map((i) => i.id)).toEqual(["revenue", "expenses"]);
    expect(m.inputs.every((i) => i.fitMode === "auto")).toBe(true);
    expect(m).toMatchObject({ horizon: 12, aggregate: "sum", periodLabel: "month", paramUncertainty: "auto" });
    expect(m.timeSeries).toEqual({
      timeColumn: "month",
      granularity: "month",
      series: ["revenue", "expenses"],
      trend: "auto",
      seasonality: "auto",
      residuals: "bootstrap",
      trendUncertainty: true,
      drift: 0,
    });
    expect(m).not.toHaveProperty("sampling");
    expect(p.fits?.map((f) => [f.id, f.source, f.n])).toEqual([
      ["revenue", "data", 12],
      ["expenses", "data", 12],
    ]);
    expect(p.fits?.every((f) => f.series !== undefined)).toBe(true);
    const binds = p.spec.parameters.map((x) => x.bind);
    expect(binds).toEqual(expect.arrayContaining(["model.horizon", "model.timeSeries.trend", "model.timeSeries.seasonality", "model.dependence.method", "model.paramUncertainty"]));
    expect(binds).not.toContain("model.sampling");
  });

  it("revenue next month → horizon 1 (PP-4)", () => {
    const { dataset, profiles } = monthlyFinancials;
    const p = proposeModel("What's the range of revenue next month?", dataset, profiles, ctx());
    expectValid(p, profiles);
    const m = p.spec.model as VariablesModel;
    expect(m.horizon).toBe(1);
    expect(m.expression).toBe("revenue");
    expect(p.spec.output.label).toBe("Revenue next month");
  });

  it("'next quarter' on monthly data → 3; 'by March' → every month through March, added up", () => {
    const { dataset, profiles } = monthlyFinancials;
    expect((proposeModel("revenue next quarter", dataset, profiles, ctx()).spec.model as VariablesModel).horizon).toBe(3);
    const p = proposeModel("What will revenue be by March?", dataset, profiles, ctx());
    const m = p.spec.model as VariablesModel;
    expect(m.horizon).toBe(15); // the fixture ends Dec 2025; asOf Nov 2026 → March 2027
    expect(m.aggregate).toBe("sum");
    expect(p.spec.assumptions.some((a) => /until Mar 31, 2027 \(15 months\)/.test(a))).toBe(true);
  });

  it("no horizon → one cycle, stated as an assumption", () => {
    const { dataset, profiles } = monthlyFinancials;
    const p = proposeModel("What will revenue be?", dataset, profiles, ctx());
    expect((p.spec.model as VariablesModel).horizon).toBe(12);
    expect(p.spec.assumptions.some((a) => /didn't say how far ahead/.test(a))).toBe(true);
  });

  it("a stock column is aggregated with 'last'", () => {
    const d = makeDataset(
      "cash",
      [
        { name: "month", type: "date", roles: ["period"] },
        { name: "cash_balance", type: "currency", roles: ["amount"] },
      ],
      Array.from({ length: 12 }, (_, i) => [`2025-${String(i + 1).padStart(2, "0")}`, 100000 + 1000 * i + (i % 3) * 700]),
    );
    const p = proposeModel("cash balance in 6 months", d.dataset, d.profiles, ctx());
    expectValid(p, d.profiles);
    expect((p.spec.model as VariablesModel).aggregate).toBe("last");
  });

  it("monthly financials without profit words → the mentioned column", () => {
    const { dataset, profiles } = monthlyFinancials;
    const p = proposeModel("How many new customers will we get in the next 6 months?", dataset, profiles, ctx());
    expectValid(p, profiles);
    const m = p.spec.model as VariablesModel;
    expect(m.expression).toBe("new_customers");
    expect(m.horizon).toBe(6);
    expect(m.dependence).toEqual({ method: "independent", source: "default" });
    expect(p.spec.target).toBeUndefined();
  });

  it("inventory demand → lead-time-demand as the compound kind (Σ of L daily demands)", () => {
    const { dataset, profiles } = inventoryDemand;
    const p = proposeModel("What's the risk of a stockout if we hold 900 units?", dataset, profiles, ctx());
    expectValid(p, profiles);
    expect(p.spec.template).toBe("lead-time-demand");
    expect(p.spec.target).toEqual({ value: 900, direction: "above", label: "Stock on hand" });
    expect(p.spec.output).toEqual({ label: "Demand during lead time", unit: "units" });
    const m = p.spec.model as CompoundModel;
    expect(m.kind).toBe("compound");
    expect([m.demand.id, m.demand.column, m.demand.unit, m.demand.timeUnit]).toEqual(["demand", "units_demanded", "units", "day"]);
    expect([m.leadTime.id, m.leadTime.column, m.leadTime.unit]).toEqual(["lead_time", "lead_time_days", "days"]);
    expect(m).toMatchObject({ serviceTarget: 0.95, paramUncertainty: "auto", reviewPeriod: 0 });
    expect(["iid", "block", "ar1"]).toContain(m.dailyMethod);
    expect(p.spec.explanation).toMatch(/add up that many days of units_demanded/);
    expect(p.spec.parameters.find((x) => x.bind === "target.value")?.label).toBe("Stock on hand");
    expect(p.spec.parameters.map((x) => x.bind)).toEqual(expect.arrayContaining(["model.serviceTarget", "model.dailyMethod", "model.paramUncertainty"]));
    expect(p.fits?.map((f) => f.id)).toEqual(["demand", "lead_time"]);
  });

  it("lead-time-demand without a number starts near the 95% reorder point", () => {
    const { dataset, profiles } = inventoryDemand;
    const p = proposeModel("Will we run out of stock?", dataset, profiles, ctx());
    expectValid(p, profiles);
    expect(p.spec.target?.direction).toBe("above");
    const mean = stats([30, 49, 54, 79, 41, 38, 62, 45, 51, 120, 44, 39, 57, 48, 52, 36]).mean * stats([14, 15, 14, 12, 16, 14, 13, 15, 21, 14, 12, 15, 14, 17, 13, 14]).mean;
    expect(p.spec.target!.value).toBeGreaterThan(mean);
    expect(p.spec.assumptions.some((a) => /covers 95% of waits/.test(a))).toBe(true);
    expect(p.confidence).toBe("medium");
  });

  it("single amount column → uncertain-amount-rollup with assumed spread (C-25) and ρ 0.3", () => {
    const { dataset, profiles } = makeDataset(
      "invoices",
      [
        { name: "invoice", type: "id", roles: ["label"] },
        { name: "value", type: "currency", roles: ["amount"] },
      ],
      [
        ["A1", 1200],
        ["A2", 800],
        ["A3", 4300],
      ],
    );
    const p = proposeModel("Will invoices total above $5k?", dataset, profiles, ctx());
    expectValid(p, profiles);
    expect(p.spec.template).toBe("uncertain-amount-rollup");
    expect(p.spec.model).toMatchObject({ amountColumn: "value", amountNoise: { cv: 0.1, source: "assumed" }, dependence: { strength: 0.3 } });
    expect(p.spec.target).toEqual({ value: 5000, direction: "above" });
    expect(p.checks?.filter((c) => c.severity === "fix").map((c) => c.id)).toEqual(["C-25"]);
  });

  it("falls back to single-metric with a fitted input", () => {
    const { dataset, profiles } = makeDataset(
      "temps",
      [{ name: "temperature", type: "number", roles: [] }],
      [[-3], [1], [4], [2], [0], [5], [7], [-1], [3], [2]],
    );
    const p = proposeModel("How often is temperature below 0?", dataset, profiles, ctx());
    expectValid(p, profiles);
    expect(p.spec.template).toBe("single-metric");
    expect(p.confidence).toBe("low");
    expect(p.spec.target).toEqual({ value: 0, direction: "below" });
    const m = p.spec.model as VariablesModel;
    expect(m.inputs[0].range.min).toBeLessThan(0);
    expect(p.fits?.[0]).toMatchObject({ id: "temperature", source: "data", n: 10 });
    expect(m.inputs[0].dist).toEqual(p.fits?.[0].dist);
  });

  it("small discrete inputs with a parametric fit are rounded", () => {
    const { dataset, profiles } = makeDataset("calls", [{ name: "calls", type: "number", roles: [] }], [[3], [5], [4], [6], [2], [5], [4], [7], [3], [5], [4], [6]]);
    const p = proposeModel("calls per day?", dataset, profiles, ctx());
    const i = (p.spec.model as VariablesModel).inputs[0];
    expect(i.dist.type).not.toBe("empirical");
    expect(i.round).toBe(true);
    expect(p.fits?.[0].round).toBe(true);
  });

  it("throws a readable error when nothing is numeric", () => {
    const { dataset, profiles } = makeDataset("x", [{ name: "name", type: "text", roles: ["label"] }], [["a"], ["b"]]);
    expect(() => proposeModel("anything", dataset, profiles)).toThrow(/numeric columns/);
  });
});

describe("hints shape the model (notes, chips)", () => {
  const withNotes = (notes: string, fx: { dataset: Parameters<typeof proposeModel>[1]; profiles: Parameters<typeof proposeModel>[2] }, q: string, extra: HintEntry[] = []) => {
    const hints = [...interpretNotes(notes, fx.profiles, AS_OF), ...extra];
    return proposeModel(q, fx.dataset, fx.profiles, ctx({ notes, hints }));
  };

  it("'our estimates run 20% optimistic' and 'hard limits' → estimateBias 1.2, absolute bounds; listed in notesUsed", () => {
    const p = withNotes("Our estimates usually run about 20% optimistic. These are hard limits.", projectEstimates, "finish within 120 days?");
    expect(p.spec.model).toMatchObject({ estimateBias: 1.2, boundsMeaning: "absolute" });
    expect(p.notesUsed).toHaveLength(2);
    expect(p.spec.context?.hints.map((h) => h.kind)).toEqual(["bias", "meaning"]);
    expect(p.hints?.every((h) => h.applied)).toBe(true);
  });

  it("moveTogether chip with a group column → within-group correlation", () => {
    const fx = makeDataset(
      "deals",
      [
        { name: "deal", type: "text", roles: ["label"] },
        { name: "industry", type: "category", roles: ["group"] },
        { name: "amount", type: "currency", roles: ["amount"] },
        { name: "win_probability", type: "probability", roles: ["probability"] },
      ],
      Array.from({ length: 12 }, (_, i) => [`D${i}`, i % 2 ? "Retail" : "Energy", 10000 + i * 1000, 0.3 + (i % 5) / 10]),
    );
    const p = proposeModel("more than $50k?", fx.dataset, fx.profiles, ctx({ hints: [chipHint("moveTogether", undefined, fx.profiles)] }));
    expectValid(p, fx.profiles);
    expect((p.spec.model as RowsModel).dependence).toEqual({ method: "factor", strength: 0.15, groupColumn: "industry", withinGroup: 0.3, source: "hint" });
    expect(p.notesUsed).toEqual(["Deals in the same industry move together."]);
  });

  it("a unit hint sets the currency symbol below the user's column setting", () => {
    const fx = salesPipeline;
    const p = withNotes("Amounts are in EUR.", fx, "more than 400k?");
    expect(p.spec.output).toMatchObject({ unit: "currency", currencySymbol: "€" });
    const q = proposeModel("more than 400k?", fx.dataset, fx.profiles, ctx({ hints: interpretNotes("Amounts are in EUR.", fx.profiles, AS_OF), columns: [{ name: "amount", unit: "currency", currencySymbol: "£", include: true }] }));
    expect(q.spec.output.currencySymbol).toBe("£");
  });

  it("a window hint applies when the question has none; the question's own window wins", () => {
    const fx = salesPipeline;
    const p = withNotes("We only care about deals closing by end of year.", fx, "more than $400k?");
    expect((p.spec.model as RowsModel).window).toEqual({ dateColumn: "close_month", end: "2026-12-31" });
    const q = withNotes("We only care about deals closing by end of year.", fx, "more than $400k by March?");
    expect((q.spec.model as RowsModel).window?.end).toBe("2027-03-31");
    expect(q.hints?.find((h) => h.kind === "window")).toMatchObject({ applied: false, note: expect.stringMatching(/own time window/) });
  });

  it("a hint that doesn't apply comes back with applied: false and a reason; it isn't copied into the spec", () => {
    const p = withNotes("Our estimates usually run about 20% optimistic.", salesPipeline, "more than $400k?");
    expect(p.hints?.[0]).toMatchObject({ kind: "bias", applied: false, note: expect.any(String) });
    expect(p.spec.context?.hints).toEqual([]);
    expect(p.notesUsed).toEqual([]);
  });

  it("'no growth' turns the trend off (the critic then checks it against the data)", () => {
    const p = withNotes("Revenue has no real growth.", monthlyFinancials, "profit over the next 12 months?");
    expect((p.spec.model as VariablesModel).timeSeries?.trend).toBe("none");
    expect(p.checks?.some((c) => c.id === "C-29" || c.id === "C-31")).toBe(true);
  });

  it("TimePrefs (the user's knob) beat a hint", () => {
    const fx = monthlyFinancials;
    const hints = interpretNotes("Revenue has no real growth.", fx.profiles, AS_OF);
    const p = proposeModel("profit over the next 12 months?", fx.dataset, fx.profiles, ctx({ hints, time: { ...defaultTimePrefs(), trend: "linear" } }));
    expect((p.spec.model as VariablesModel).timeSeries?.trend).toBe("linear");
  });
});

describe("defaults", () => {
  it("nice-rounds ranges", () => {
    expect(niceCeil(0.37)).toBe(0.4);
    expect(niceCeil(551000)).toBe(600000);
    expect(defaultRange(stats([100, 120, 140, 160, 180, 200, 220, 240]))).toEqual({ min: 0, max: 500 });
  });
});

const pipelineChoice = (over: Partial<ProposalChoice> = {}): ProposalChoice => ({
  template: "weighted-pipeline",
  title: "Weighted pipeline — each deal closes or it doesn't",
  explanation: "Each deal wins with its own win_probability.",
  assumptions: [],
  columns: { label: "deal", amount: "amount", probability: "win_probability", low: null, mode: null, high: null },
  inputs: [],
  expression: null,
  horizon: null,
  periodLabel: null,
  aggregate: null,
  output: { label: "Total won amount", unit: "currency" },
  target: null,
  matchup: null,
  confidence: "high",
  alternatives: [],
  hints: [],
  timeSeries: null,
  dependence: null,
  window: null,
  boundsMeaning: null,
  aggregateKind: null,
  ...over,
});

describe("buildSpecFromChoice / buildProposalFromChoice (the Claude path)", () => {
  it("rejects unknown columns", () => {
    const { dataset, profiles } = salesPipeline;
    expect(() => buildSpecFromChoice(pipelineChoice({ columns: { label: null, amount: "nope", probability: "win_probability", low: null, mode: null, high: null } }), dataset, profiles)).toThrow(ProposalBuildError);
  });

  it("a Claude choice goes through the same builder: v2 defaults, fits, checks", () => {
    const { dataset, profiles } = salesPipeline;
    const b = buildProposalFromChoice(pipelineChoice(), dataset, profiles, { question: "more than $400k this quarter?", context: ctx() });
    expect(validateSpec(b.spec, profiles).ok).toBe(true);
    const m = b.spec.model as RowsModel;
    expect(m.dependence?.strength).toBe(0.15);
    expect(m.window?.end).toBe("2026-12-31"); // from the question when Claude leaves window null
    expect(b.fits.length).toBe(2);
    expect(Array.isArray(b.checks)).toBe(true);
  });

  it("Claude's window, dependence and bounds choices are used", () => {
    const { dataset, profiles } = salesPipeline;
    const b = buildProposalFromChoice(pipelineChoice({ window: { start: null, end: "2027-01-31" }, dependence: { strength: 0.3, groupColumn: "stage" } }), dataset, profiles, { question: "q", context: ctx() });
    expect((b.spec.model as RowsModel).window).toEqual({ dateColumn: "close_month", end: "2027-01-31" });
    expect((b.spec.model as RowsModel).dependence).toMatchObject({ groupColumn: "stage", withinGroup: 0.3, strength: 0.15 });
    const t = buildProposalFromChoice(
      {
        ...pipelineChoice({ template: "three-point-rollup", columns: { label: "task", amount: null, probability: null, low: "optimistic_days", mode: "most_likely_days", high: "pessimistic_days" }, boundsMeaning: "p10-p90" }),
        output: { label: "Total", unit: "days" },
      },
      projectEstimates.dataset,
      projectEstimates.profiles,
      { question: "q", context: ctx() },
    );
    expect((t.spec.model as RowsModel).boundsMeaning).toBe("p10-p90");
  });

  it("Claude's hints count only with evidence quoted from the notes; they get source 'claude'", () => {
    const { dataset, profiles } = projectEstimates;
    const choice = pipelineChoice({
      template: "three-point-rollup",
      columns: { label: "task", amount: null, probability: null, low: "optimistic_days", mode: "most_likely_days", high: "pessimistic_days" },
      output: { label: "Total", unit: "days" },
      hints: [
        { kind: "bias", column: null, factor: 1.25, text: "Estimates run 25% short.", evidence: "usually 25% too short" },
        { kind: "meaning", column: null, value: "absolute", text: "Hard limits.", evidence: "never quoted" },
      ],
    });
    const b = buildProposalFromChoice(choice, dataset, profiles, { question: "q", context: ctx({ notes: "Our guesses are usually 25% too short." }) });
    expect((b.spec.model as RowsModel).estimateBias).toBe(1.25);
    expect((b.spec.model as RowsModel).boundsMeaning).toBe("p5-p95");
    expect(b.hints.map((h) => [h.kind, h.source, h.evidence])).toEqual([["bias", "claude", "usually 25% too short"]]);
    expect(b.notesUsed).toEqual(["Estimates run 25% short."]);
  });

  it("a v1-shaped choice (no v2 fields) still builds", () => {
    const { dataset, profiles } = salesPipeline;
    const { hints: _h, timeSeries: _t, dependence: _d, window: _w, boundsMeaning: _b, aggregateKind: _a, ...v1 } = pipelineChoice();
    expect(validateSpec(buildSpecFromChoice(v1, dataset, profiles), profiles).ok).toBe(true);
  });
});

describe("matchup (unchanged)", () => {
  it("detects two teams + points columns and wins over period-projection", () => {
    const { dataset, profiles } = cfbMatchup();
    const p = proposeModel("Will Alabama beat Georgia?", dataset, profiles);
    expectValid(p, profiles);
    expect(p.spec.template).toBe("matchup");
    expect(p.spec.title).toBe("Game simulation — Alabama Crimson Tide vs Georgia Bulldogs");
    expect(p.spec.output).toEqual({ label: "Alabama Crimson Tide win margin", unit: "number" });
    expect(p.spec.target).toEqual({ value: 0, direction: "above", label: "Win" });
    expect(p.confidence).toBe("high");
    const m = p.spec.model as VariablesModel;
    expect(m).toMatchObject({ expression: "a_points - b_points + home_edge", horizon: 1, aggregate: "sum", dependence: { method: "independent", source: "default" }, paramUncertainty: "off" });
    expect(m).not.toHaveProperty("sampling");
    expect(m.inputs.map((i) => i.id)).toEqual(["a_points", "b_points", "home_edge"]);
    // A = Alabama: PF mean 195/7, Georgia PA mean 116/7 → (195+116)/14
    expect(m.inputs[0].dist).toMatchObject({ type: "normal", truncate: { lower: 0 } });
    expect(m.inputs[0].dist).not.toHaveProperty("truncateAtZero");
    expect((m.inputs[0].dist as { mean: number }).mean).toBeCloseTo((195 + 116) / 14, 2);
    expect((m.inputs[1].dist as { mean: number }).mean).toBeCloseTo((238 + 122) / 14, 2);
    expect(m.inputs[0].label).toBe("Alabama Crimson Tide points");
    expect(m.inputs[0].range).toEqual({ min: 0, max: 80 });
    expect(m.inputs[2]).toMatchObject({ dist: { type: "constant", value: 0 }, range: { min: -10, max: 10 } });
    const edge = p.spec.parameters.find((x) => x.id === "homeEdge")!;
    expect(edge).toMatchObject({ bind: "model.inputs.2.dist.value", min: -10, max: 10, step: 0.5, format: "number" });
    expect(p.spec.parameters.map((x) => x.bind)).toEqual(["trials", "target.value", "model.inputs.2.dist.value"]);
    expect(p.spec).toMatchObject({ autoTrials: false, prep: { duplicates: "keep" }, context: { hints: [] } });
    expect(migrateSpec(p.spec, { asOf: p.spec.context!.asOf })).toEqual(p.spec);
  });

  it("team A = first named; falls back to row order; reads 'by more than 7'", () => {
    const { dataset, profiles } = cfbMatchup();
    const p = proposeModel("Will Georgia beat Alabama by more than 7 in week 12?", dataset, profiles);
    expectValid(p, profiles);
    expect(p.spec.output.label).toBe("Georgia Bulldogs win margin");
    expect(p.spec.target).toMatchObject({ value: 7, direction: "above" });
    const q = proposeModel("Who wins?", dataset, profiles);
    expect(q.spec.output.label).toBe("Georgia Bulldogs win margin");
    const r = proposeModel("Can the crimson tide cover -3.5?", dataset, profiles);
    expect(r.spec.output.label).toBe("Alabama Crimson Tide win margin");
    expect(r.spec.target).toMatchObject({ value: 3.5, direction: "above" });
  });

  it("confidence drops and sd is blended with few games", () => {
    const med = cfbMatchup(7, 3);
    expect(proposeModel("x", med.dataset, med.profiles).confidence).toBe("medium");
    const low = cfbMatchup(2, 7);
    const p = proposeModel("x", low.dataset, low.profiles);
    expectValid(p, low.profiles);
    expect(p.confidence).toBe("low");
    expect(p.spec.assumptions.some((a) => /only 2 games.*blended/.test(a))).toBe(true);
  });

  it("validateSpec rejects bootstrapRows for a matchup", () => {
    const { dataset, profiles } = cfbMatchup();
    const s = proposeModel("x", dataset, profiles).spec;
    const bad = { ...s, model: { ...s.model, dependence: { method: "bootstrapRows", source: "user" } } };
    expect(validateSpec(bad, profiles).ok).toBe(false);
    const bad2 = { ...s, model: { ...s.model, dependence: { method: "copula", source: "user" } } };
    expect(validateSpec(bad2, profiles).ok).toBe(false);
    const legacy = { ...s, model: { ...s.model, dependence: undefined, sampling: "bootstrapRows" } }; // v1 saved spec
    expect(validateSpec(migrateSpec(legacy as unknown as Parameters<typeof migrateSpec>[0]), profiles).ok).toBe(false);
  });
});
