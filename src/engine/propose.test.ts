import { describe, expect, it } from "vitest";
import { buildSpecFromChoice, defaultDistribution, defaultRange, niceCeil, parseQuestion, pearson, proposeModel, ProposalBuildError } from "./propose";
import { validateSpec, wordCount } from "./spec";
import { cfbMatchup, inventoryDemand, makeDataset, monthlyFinancials, projectEstimates, salesPipeline, stats } from "./propose.fixtures";
import type { Proposal } from "./types";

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

function expectValid(p: Proposal, profiles: Parameters<typeof validateSpec>[1]) {
  const v = validateSpec(p.spec, profiles);
  if (!v.ok) throw new Error(v.errors.join("\n"));
  expect(wordCount(p.spec.explanation)).toBeLessThanOrEqual(80);
  expect(p.source).toBe("heuristic");
  expect(p.spec.trials).toBe(10000);
  expect(p.spec.seed).toBe(42);
}

describe("proposeModel", () => {
  it("sales pipeline → weighted-pipeline with target $400,000 above", () => {
    const { dataset, profiles } = salesPipeline;
    const p = proposeModel("What's the chance we close more than $400,000 this quarter?", dataset, profiles);
    expectValid(p, profiles);
    expect(p.spec.template).toBe("weighted-pipeline");
    expect(p.spec.target).toEqual({ value: 400000, direction: "above" });
    expect(p.spec.model).toMatchObject({ kind: "rows", amountColumn: "amount", probabilityColumn: "win_probability", labelColumn: "deal" });
    expect(p.spec.explanation).toContain("win_probability");
    expect(p.spec.explanation).toContain("10 deals");
    expect(p.spec.title).toBe("Weighted pipeline — each deal closes or it doesn't");
    const binds = p.spec.parameters.map((x) => x.bind);
    expect(binds).toEqual(["trials", "target.value", "model.amountCv", "model.probabilityMultiplier"]);
    expect(p.spec.parameters[1].format).toBe("currency");
  });

  it("project estimates → three-point-rollup, within 120 days below", () => {
    const { dataset, profiles } = projectEstimates;
    const p = proposeModel("How likely are we to finish within 120 days?", dataset, profiles);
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
    });
    expect(p.spec.model).not.toHaveProperty("amountColumn");
    expect(p.spec.parameters.map((x) => x.bind)).toEqual(["trials", "target.value", "model.threePointShape"]);
  });

  it("monthly financials → period-projection of revenue - expenses with bootstrapRows", () => {
    const { dataset, profiles } = monthlyFinancials;
    const p = proposeModel("How likely are we to make more than $400,000 profit over the next 12 months?", dataset, profiles);
    expectValid(p, profiles);
    expect(p.spec.template).toBe("period-projection");
    expect(p.spec.target).toEqual({ value: 400000, direction: "above" });
    const m = p.spec.model;
    if (m.kind !== "variables") throw new Error("expected variables");
    expect(m.expression).toBe("revenue - expenses");
    expect(m.inputs.map((i) => i.id)).toEqual(["revenue", "expenses"]);
    expect(m.horizon).toBe(12);
    expect(m.aggregate).toBe("sum");
    expect(m.periodLabel).toBe("month");
    expect(m.sampling).toBe("bootstrapRows");
    expect(p.spec.assumptions.some((a) => /move together/.test(a))).toBe(true);
    expect(p.spec.parameters.map((x) => x.bind)).toEqual(["trials", "target.value", "model.horizon", "model.sampling"]);
  });

  it("monthly financials without profit words → the mentioned column", () => {
    const { dataset, profiles } = monthlyFinancials;
    const p = proposeModel("How many new customers will we get in the next 6 months?", dataset, profiles);
    expectValid(p, profiles);
    const m = p.spec.model;
    if (m.kind !== "variables") throw new Error("expected variables");
    expect(m.expression).toBe("new_customers");
    expect(m.horizon).toBe(6);
    expect(m.sampling).toBe("independent");
    expect(p.spec.target).toBeUndefined();
  });

  it("inventory demand → lead-time-demand (wins over period-projection)", () => {
    const { dataset, profiles } = inventoryDemand;
    const p = proposeModel("What's the risk of a stockout if we hold 900 units?", dataset, profiles);
    expectValid(p, profiles);
    expect(p.spec.template).toBe("lead-time-demand");
    expect(p.spec.target).toEqual({ value: 900, direction: "above", label: "Stock on hand" });
    expect(p.spec.output).toEqual({ label: "Demand during lead time", unit: "units" });
    const m = p.spec.model;
    if (m.kind !== "variables") throw new Error("expected variables");
    expect(m.expression).toBe("demand * lead_time");
    expect(m.inputs.map((i) => [i.id, i.column])).toEqual([
      ["demand", "units_demanded"],
      ["lead_time", "lead_time_days"],
    ]);
    expect(m.horizon).toBe(1);
    expect(p.spec.explanation).toMatch(/stockout happens when demand during the lead time/);
    expect(p.spec.parameters.find((x) => x.bind === "target.value")?.label).toBe("Stock on hand");
  });

  it("lead-time-demand without a number gets a default stock target", () => {
    const { dataset, profiles } = inventoryDemand;
    const p = proposeModel("Will we run out of stock?", dataset, profiles);
    expectValid(p, profiles);
    expect(p.spec.target?.direction).toBe("above");
    expect(p.spec.target!.value).toBeGreaterThan(0);
    expect(p.confidence).toBe("medium");
  });

  it("single amount column → uncertain-amount-rollup", () => {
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
    const p = proposeModel("Will invoices total above $5k?", dataset, profiles);
    expectValid(p, profiles);
    expect(p.spec.template).toBe("uncertain-amount-rollup");
    expect(p.spec.model).toMatchObject({ amountColumn: "value", amountCv: 0.1 });
    expect(p.spec.target).toEqual({ value: 5000, direction: "above" });
  });

  it("falls back to single-metric", () => {
    const { dataset, profiles } = makeDataset(
      "temps",
      [{ name: "temperature", type: "number", roles: [] }],
      [[-3], [1], [4], [2], [0], [5], [7], [-1], [3], [2]],
    );
    const p = proposeModel("How often is temperature below 0?", dataset, profiles);
    expectValid(p, profiles);
    expect(p.spec.template).toBe("single-metric");
    expect(p.confidence).toBe("low");
    expect(p.spec.target).toEqual({ value: 0, direction: "below" });
    const m = p.spec.model;
    if (m.kind !== "variables") throw new Error("expected variables");
    expect(m.inputs[0].range.min).toBeLessThan(0);
  });

  it("throws a readable error when nothing is numeric", () => {
    const { dataset, profiles } = makeDataset("x", [{ name: "name", type: "text", roles: ["label"] }], [["a"], ["b"]]);
    expect(() => proposeModel("anything", dataset, profiles)).toThrow(/numeric columns/);
  });
});

describe("defaults", () => {
  it("uses triangular when fewer than 8 values", () => {
    expect(defaultDistribution(stats([3, 5, 9]), "x").dist).toEqual({ type: "triangular", min: 3, mode: 5, max: 9 });
  });
  it("uses lognormal for skewed non-negative data", () => {
    expect(defaultDistribution(stats([1, 1, 1, 2, 2, 2, 3, 3, 4, 20, 40]), "x").dist.type).toBe("lognormal");
  });
  it("uses a zero-truncated normal for symmetric non-negative data", () => {
    expect(defaultDistribution(stats([10, 11, 12, 13, 14, 15, 16, 17, 18]), "x").dist).toMatchObject({ type: "normal", truncateAtZero: true });
  });
  it("nice-rounds ranges", () => {
    expect(niceCeil(0.37)).toBe(0.4);
    expect(niceCeil(551000)).toBe(600000);
    expect(defaultRange(stats([100, 120, 140, 160, 180, 200, 220, 240]))).toEqual({ min: 0, max: 500 });
  });
  it("computes Pearson r", () => {
    const rows = [1, 2, 3, 4].map((x) => ({ a: x, b: 2 * x, c: x % 2 }));
    expect(pearson(rows, "a", "b")).toBeCloseTo(1);
    expect(Math.abs(pearson(rows, "a", "c"))).toBeLessThan(0.5);
  });
});

describe("buildSpecFromChoice", () => {
  it("rejects unknown columns", () => {
    const { dataset, profiles } = salesPipeline;
    expect(() =>
      buildSpecFromChoice(
        {
          template: "weighted-pipeline",
          title: "t",
          explanation: "e",
          assumptions: [],
          columns: { label: null, amount: "nope", probability: "win_probability", low: null, mode: null, high: null },
          inputs: [],
          expression: null,
          horizon: null,
          periodLabel: null,
          aggregate: null,
          output: { label: "x", unit: "currency" },
          target: null,
          matchup: null,
          confidence: "high",
          alternatives: [],
        },
        dataset,
        profiles,
      ),
    ).toThrow(ProposalBuildError);
  });
});

describe("matchup", () => {
  it("detects two teams + points columns and wins over period-projection", () => {
    const { dataset, profiles } = cfbMatchup();
    const p = proposeModel("Will Alabama beat Georgia?", dataset, profiles);
    expectValid(p, profiles);
    expect(p.spec.template).toBe("matchup");
    expect(p.spec.title).toBe("Game simulation — Alabama Crimson Tide vs Georgia Bulldogs");
    expect(p.spec.output).toEqual({ label: "Alabama Crimson Tide win margin", unit: "number" });
    expect(p.spec.target).toEqual({ value: 0, direction: "above", label: "Win" });
    expect(p.confidence).toBe("high");
    const m = p.spec.model;
    if (m.kind !== "variables") throw new Error("expected variables");
    expect(m).toMatchObject({ expression: "a_points - b_points + home_edge", horizon: 1, aggregate: "sum", sampling: "independent" });
    expect(m.inputs.map((i) => i.id)).toEqual(["a_points", "b_points", "home_edge"]);
    // A = Alabama: PF mean 195/7, Georgia PA mean 116/7 → (195+116)/14
    expect(m.inputs[0].dist).toMatchObject({ type: "normal", truncateAtZero: true });
    expect((m.inputs[0].dist as { mean: number }).mean).toBeCloseTo((195 + 116) / 14, 2);
    expect((m.inputs[1].dist as { mean: number }).mean).toBeCloseTo((238 + 122) / 14, 2);
    expect(m.inputs[0].label).toBe("Alabama Crimson Tide points");
    expect(m.inputs[0].range).toEqual({ min: 0, max: 80 });
    expect(m.inputs[2]).toMatchObject({ dist: { type: "constant", value: 0 }, range: { min: -10, max: 10 } });
    const edge = p.spec.parameters.find((x) => x.id === "homeEdge")!;
    expect(edge).toMatchObject({ bind: "model.inputs.2.dist.value", min: -10, max: 10, step: 0.5, format: "number" });
    expect(p.spec.parameters.map((x) => x.bind)).toEqual(["trials", "target.value", "model.inputs.2.dist.value"]);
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
    const bad = { ...s, model: { ...s.model, sampling: "bootstrapRows" } };
    const v = validateSpec(bad, profiles);
    expect(v.ok).toBe(false);
  });
});
