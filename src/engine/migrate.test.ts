import { describe, expect, it } from "vitest";
import { defaultPrep, migrateSpec, V2_DEFAULTS } from "./migrate";
import { proposeModel } from "./propose";
import { inventoryDemand, monthlyFinancials, projectEstimates, salesPipeline } from "./propose.fixtures";
import type { CompoundModel, LegacySpec } from "./types";
import { SPEC_VERSION } from "./types";

const AS_OF = "2026-11-29";

function v1Pipeline(): LegacySpec {
  return {
    version: 1,
    template: "weighted-pipeline",
    title: "Pipeline",
    explanation: "Each deal closes or it doesn't.",
    assumptions: [],
    model: {
      kind: "rows",
      labelColumn: "deal",
      amountColumn: "amount",
      probabilityColumn: "win_probability",
      threePointShape: "pert",
      amountCv: 0.1,
      probabilityMultiplier: 1,
    },
    output: { label: "Closed revenue", unit: "currency" },
    target: { value: 400000, direction: "above" },
    trials: 10000,
    seed: 42,
    parameters: [],
  };
}

/** A v1 period projection as the v1 heuristic emitted it (profit = revenue − expenses, bootstrapped rows). */
function v1Financials(): LegacySpec {
  return {
    version: 1,
    template: "period-projection",
    title: "Period projection",
    explanation: "Each month we draw revenue and expenses and take the difference.",
    assumptions: ["The next 12 months behave like the past 36: no new trend or one-off shocks."],
    model: {
      kind: "variables",
      inputs: [
        { id: "revenue", label: "Revenue", column: "revenue", dist: { type: "normal", mean: 120000, sd: 15000, truncateAtZero: true }, range: { min: 0, max: 200000 } },
        { id: "expenses", label: "Expenses", column: "expenses", dist: { type: "normal", mean: 85000, sd: 9000, truncateAtZero: true }, range: { min: 0, max: 150000 } },
      ],
      expression: "revenue - expenses",
      horizon: 12,
      periodLabel: "month",
      aggregate: "sum",
      sampling: "bootstrapRows",
    },
    output: { label: "Total profit over 12 months", unit: "currency" },
    target: { value: 400000, direction: "above" },
    trials: 10000,
    seed: 42,
    parameters: [],
  };
}

/** A v1 lead-time-demand spec: one daily draw times one lead-time draw (the LT-1 audit defect). */
function v1LeadTime(): LegacySpec {
  return {
    version: 1,
    template: "lead-time-demand",
    title: "Lead-time demand",
    explanation: "We multiply a daily demand by a lead time.",
    assumptions: [],
    model: {
      kind: "variables",
      inputs: [
        { id: "demand", label: "Units demanded", column: "units_demanded", dist: { type: "empirical", column: "units_demanded" }, range: { min: 0, max: 200 } },
        { id: "lead_time", label: "Lead time days", column: "lead_time_days", dist: { type: "empirical", column: "lead_time_days" }, range: { min: 0, max: 30 } },
      ],
      expression: "demand * lead_time",
      horizon: 1,
      aggregate: "sum",
      sampling: "independent",
    },
    output: { label: "Demand during lead time", unit: "units" },
    target: { value: 900, direction: "above", label: "Stock on hand" },
    trials: 10000,
    seed: 42,
    parameters: [],
  };
}

describe("migrateSpec", () => {
  it("bumps the version and fills every v2 field, preserving v1 judgements on rows models", () => {
    const s = migrateSpec(v1Pipeline(), { asOf: AS_OF });
    expect(s.version).toBe(SPEC_VERSION);
    expect(s.prep).toEqual({ ...defaultPrep(), duplicates: "keep" });
    expect(s.context).toEqual({ asOf: AS_OF, hints: [] });
    expect(s.autoTrials).toBe(false);
    expect(s.model).toMatchObject({
      kind: "rows",
      dependence: { method: "independent", source: "default" },
      boundsMeaning: "absolute",
      estimateBias: 1,
      amountNoise: { cv: 0.1, discount: 0, source: "assumed" },
    });
    expect("amountCv" in s.model).toBe(false);
  });

  it("never mutates its input and is idempotent", () => {
    const v1 = v1Pipeline();
    const copy = structuredClone(v1);
    const once = migrateSpec(v1, { asOf: AS_OF });
    expect(v1).toEqual(copy);
    expect(migrateSpec(once, { asOf: "1999-01-01" })).toEqual(once);
  });

  it("keeps v2 fields a producer already set", () => {
    const v1 = v1Pipeline();
    const v2: LegacySpec = {
      ...v1,
      version: 2,
      model: { ...v1.model, kind: "rows", amountCv: 0.1, dependence: { method: "factor", strength: V2_DEFAULTS.correlation["weighted-pipeline"], source: "default" } } as LegacySpec["model"],
      autoTrials: true,
    };
    const s = migrateSpec(v2, { asOf: AS_OF });
    expect(s.autoTrials).toBe(true);
    expect(s.model.kind === "rows" && s.model.dependence).toEqual({ method: "factor", strength: 0.15, source: "default" });
  });

  it("maps sampling to dependence.method and normal.truncateAtZero to proper truncation", () => {
    const s = migrateSpec(v1Financials(), { asOf: AS_OF });
    if (s.model.kind !== "variables") throw new Error("expected variables");
    expect(s.model.dependence).toEqual({ method: "bootstrapRows", source: "default" });
    expect(s.model.paramUncertainty).toBe("off");
    expect("sampling" in s.model).toBe(false);
    expect(s.model.inputs.map((i) => i.column)).toEqual(["revenue", "expenses"]);

    const t = migrateSpec(
      {
        ...v1Financials(),
        model: {
          kind: "variables",
          inputs: [{ id: "x", label: "X", dist: { type: "normal", mean: 1, sd: 1, truncateAtZero: true }, range: { min: 0, max: 5 } }],
          expression: "x",
          horizon: 1,
          aggregate: "sum",
          sampling: "independent",
        },
      },
      { asOf: AS_OF },
    );
    if (t.model.kind !== "variables") throw new Error("expected variables");
    expect(t.model.dependence.method).toBe("independent");
    expect(t.model.inputs[0].dist).toEqual({ type: "normal", mean: 1, sd: 1, truncate: { lower: 0 } });
  });

  it("turns the v1 lead-time product into the compound kind (audit LT-1)", () => {
    const v1 = v1LeadTime();
    const s = migrateSpec(v1, { asOf: AS_OF });
    const m = s.model as CompoundModel;
    expect(m.kind).toBe("compound");
    expect(m.demand.column).toBe("units_demanded");
    expect(m.leadTime.column).toBe("lead_time_days");
    expect(m.leadTime.round).toBe(true);
    expect(m).toMatchObject({ dailyMethod: "iid", serviceTarget: 0.95, paramUncertainty: "off" });
    expect("expression" in m).toBe(false);
    expect(s.target).toEqual(v1.target);
  });

  it("leaves today's (v2) heuristic proposals on the samples unchanged: producers already emit every v2 field", () => {
    const cases = [
      [salesPipeline, "What's the chance we close more than $400,000 this quarter?"],
      [projectEstimates, "How likely are we to finish within 120 days?"],
      [monthlyFinancials, "Profit over the next 12 months above $400k?"],
      [inventoryDemand, "Will 900 units cover the lead time?"],
    ] as const;
    for (const [fx, q] of cases) {
      const spec = proposeModel(q, fx.dataset, fx.profiles).spec;
      const s = migrateSpec(spec, { asOf: AS_OF });
      expect(s).toEqual(spec);
      expect(s.version).toBe(2);
      expect(s.prep).toBeDefined();
      expect(s.context.asOf).toBeTruthy();
    }
  });
});
