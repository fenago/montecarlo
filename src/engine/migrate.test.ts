import { describe, expect, it } from "vitest";
import { defaultPrep, migrateSpec, V2_DEFAULTS } from "./migrate";
import { proposeModel } from "./propose";
import { inventoryDemand, monthlyFinancials, projectEstimates, salesPipeline } from "./propose.fixtures";
import type { CompoundModel, ModelSpec } from "./types";
import { SPEC_VERSION } from "./types";

const AS_OF = "2026-11-29";

function v1Pipeline(): ModelSpec {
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
    const v2: ModelSpec = {
      ...v1,
      version: 2,
      model: { ...v1.model, kind: "rows", amountCv: 0.1, dependence: { method: "factor", strength: V2_DEFAULTS.correlation["weighted-pipeline"], source: "default" } } as ModelSpec["model"],
      autoTrials: true,
    };
    const s = migrateSpec(v2, { asOf: AS_OF });
    expect(s.autoTrials).toBe(true);
    expect(s.model.kind === "rows" && s.model.dependence).toEqual({ method: "factor", strength: 0.15, source: "default" });
  });

  it("maps sampling to dependence.method and normal.truncateAtZero to proper truncation", () => {
    const p = proposeModel(
      "How likely are we to make more than $400,000 profit over the next 12 months?",
      monthlyFinancials.dataset,
      monthlyFinancials.profiles,
    );
    const s = migrateSpec(p.spec, { asOf: AS_OF });
    if (s.model.kind !== "variables") throw new Error("expected variables");
    expect(s.model.dependence.method).toBe("bootstrapRows");
    expect(s.model.paramUncertainty).toBe("off");
    expect("sampling" in s.model).toBe(false);

    const t = migrateSpec(
      {
        ...p.spec,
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
    expect(t.model.inputs[0].dist).toEqual({ type: "normal", mean: 1, sd: 1, truncate: { lower: 0 } });
  });

  it("turns the v1 lead-time product into the compound kind (audit LT-1)", () => {
    const p = proposeModel("Chance demand during lead time exceeds 900 units?", inventoryDemand.dataset, inventoryDemand.profiles);
    expect(p.spec.template).toBe("lead-time-demand");
    const s = migrateSpec(p.spec, { asOf: AS_OF });
    const m = s.model as CompoundModel;
    expect(m.kind).toBe("compound");
    expect(m.demand.column).toBe("units_demanded");
    expect(m.leadTime.column).toBe("lead_time_days");
    expect(m.leadTime.round).toBe(true);
    expect(m).toMatchObject({ dailyMethod: "iid", serviceTarget: 0.95, paramUncertainty: "off" });
    expect(s.target).toEqual(p.spec.target);
  });

  it("migrates every proposal the v1 heuristic makes on the samples", () => {
    const cases = [
      [salesPipeline, "What's the chance we close more than $400,000 this quarter?"],
      [projectEstimates, "How likely are we to finish within 120 days?"],
      [monthlyFinancials, "Profit over the next 12 months above $400k?"],
      [inventoryDemand, "Will 900 units cover the lead time?"],
    ] as const;
    for (const [fx, q] of cases) {
      const s = migrateSpec(proposeModel(q, fx.dataset, fx.profiles).spec, { asOf: AS_OF });
      expect(s.version).toBe(2);
      expect(s.prep).toBeDefined();
      expect(s.context.asOf).toBe(AS_OF);
    }
  });
});
