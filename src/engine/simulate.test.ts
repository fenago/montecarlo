import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type {
  CanonicalSpec,
  CellValue,
  CompoundModel,
  ContextHint,
  Dataset,
  Dependence,
  HintEntry,
  LegacyDistribution,
  LegacyModel,
  LegacyVariableInput,
  ModelDef,
  ModelSpec,
  RowsModel,
  SimulationResult,
  TemplateId,
  TimeSeriesSettings,
  VariableInput,
  VariablesModel,
} from "./types";
import { SPEC_VERSION } from "./types";
import { defaultPrep, migrateSpec } from "./migrate";
import { expectedRowsTotal, simulate, spearman, STRESS_VERDICT, stressVerdict, summarize, trialsNeeded, widenThreePoint } from "./simulate";
import { createRng } from "./rng";

/** Test input: the v2 model fields may be left out (they take the migrateSpec defaults); v1 fields drive the legacy tests. */
type TestModel = LegacyModel;

/** A full v2 spec (prep, context, autoTrials and every v2 model field set), the shape simulate gets in production. */
function full(template: TemplateId, model: TestModel, seed: number, extra: Partial<ModelSpec>): CanonicalSpec {
  return migrateSpec({
    version: SPEC_VERSION,
    template,
    title: "t",
    explanation: "e",
    assumptions: [],
    model: model as ModelDef,
    output: { label: "out", unit: "number" },
    trials: 50_000,
    seed,
    parameters: [],
    prep: { ...defaultPrep(), duplicates: "keep" },
    context: { asOf: "2026-11-29", hints: [] },
    autoTrials: false,
    ...extra,
  });
}

function spec(model: TestModel, extra: Partial<ModelSpec> = {}): CanonicalSpec {
  return full(model.kind === "rows" ? "uncertain-amount-rollup" : "period-projection", model, 7, extra);
}

function ds(rows: Record<string, string | number | null>[]): Dataset {
  return { name: "d", columns: Object.keys(rows[0] ?? {}), rows, warnings: [] };
}

const empty = ds([{}]);

const input = (id: string, dist: LegacyDistribution, column?: string): LegacyVariableInput => ({
  id,
  label: id.toUpperCase(),
  column,
  dist,
  range: { min: 0, max: 100 },
});

describe("summarize / spearman", () => {
  it("computes stats", () => {
    const s = summarize(Float64Array.from([1, 2, 3, 4, 5]));
    expect(s.mean).toBe(3);
    expect(s.p50).toBe(3);
    expect(s.min).toBe(1);
    expect(s.max).toBe(5);
    expect(s.sd).toBeCloseTo(Math.sqrt(2.5));
    expect(s.se).toBeCloseTo(Math.sqrt(2.5) / Math.sqrt(5));
    expect(s.p25).toBe(2);
  });
  it("spearman is rank based with ties", () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 1000])).toBeCloseTo(1);
    expect(spearman([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1);
    expect(spearman([1, 1, 1], [1, 2, 3])).toBe(0);
    expect(spearman([1, 2, 2, 3], [1, 2, 2, 3])).toBeCloseTo(1);
  });
});

describe("simulate — rows model", () => {
  it("sum of independent normals via amountCv matches closed form", () => {
    const data = ds([
      { name: "A", amount: 100 },
      { name: "B", amount: "$200" },
      { name: "C", amount: 300 },
      { name: "skip", amount: null },
    ]);
    const r = simulate(
      spec({ kind: "rows", labelColumn: "name", amountColumn: "amount", threePointShape: "pert", amountCv: 0.1, probabilityMultiplier: 1 }),
      data,
    );
    const sd = Math.sqrt(10 ** 2 + 20 ** 2 + 30 ** 2);
    expect(Math.abs(r.stats.mean - 600)).toBeLessThan(4 * r.stats.se);
    expect(Math.abs(r.stats.sd - sd) / sd).toBeLessThan(0.03);
    expect(r.sensitivity[0].label).toBe("C");
    expect(r.sensitivity.map((s) => s.label)).not.toContain("skip");
  });

  it("Bernoulli pipeline mean = Σ amount·p (percent column normalised)", () => {
    const rows = [
      { deal: "a", value: 1000, prob: 20 },
      { deal: "b", value: 5000, prob: "50%" },
      { deal: "c", value: 2500, prob: 90 },
      { deal: "d", value: 800, prob: 100 },
      { deal: "e", value: 1200, prob: null },
    ];
    const expected = 1000 * 0.2 + 5000 * 0.5 + 2500 * 0.9 + 800;
    const r = simulate(
      spec({ kind: "rows", labelColumn: "deal", amountColumn: "value", probabilityColumn: "prob", threePointShape: "pert", amountCv: 0, probabilityMultiplier: 1 }),
      ds(rows),
    );
    expect(Math.abs(r.stats.mean - expected)).toBeLessThan(4 * r.stats.se);
    expect(r.stats.max).toBe(1000 + 5000 + 2500 + 800);
    expect(r.stats.min).toBe(800);
    expect(r.sensitivity[0].label).toBe("b"); // biggest variance contributor
    expect(r.sensitivity.map((s) => s.label)).not.toContain("d"); // certain → constant → not a driver
  });

  it("probability multiplier is applied and clamped", () => {
    const r = simulate(
      spec({ kind: "rows", amountColumn: "v", probabilityColumn: "p", threePointShape: "pert", amountCv: 0, probabilityMultiplier: 3 }),
      ds([{ v: 10, p: 0.5 }, { v: 1, p: 0.1 }]),
    );
    expect(Math.abs(r.stats.mean - (10 + 0.3))).toBeLessThan(4 * r.stats.se);
  });

  it("three-point roll-up: PERT means, swapped low/high, degenerate rows", () => {
    const data = ds([
      { task: "x", lo: 2, ml: 4, hi: 12 },
      { task: "y", lo: 10, ml: 3, hi: 1 }, // swapped; mode clamped to 3 (inside)
      { task: "z", lo: 5, ml: 5, hi: 5 }, // constant
      { task: "w", lo: 1, ml: null, hi: 3 }, // skipped
    ]);
    const m = { kind: "rows" as const, labelColumn: "task", lowColumn: "lo", modeColumn: "ml", highColumn: "hi", amountCv: 0, probabilityMultiplier: 1 };
    const pert = simulate(spec({ ...m, threePointShape: "pert" }), data);
    expect(Math.abs(pert.stats.mean - ((2 + 16 + 12) / 6 + (1 + 12 + 10) / 6 + 5))).toBeLessThan(4 * pert.stats.se);
    const tri = simulate(spec({ ...m, threePointShape: "triangular" }), data);
    expect(Math.abs(tri.stats.mean - (18 / 3 + 14 / 3 + 5))).toBeLessThan(4 * tri.stats.se);
    expect(pert.sensitivity.map((s) => s.label).sort()).toEqual(["x", "y"]);
  });

  it("labels default to 'Row N'", () => {
    const r = simulate(spec({ kind: "rows", amountColumn: "v", threePointShape: "pert", amountCv: 0.2, probabilityMultiplier: 1 }), ds([{ v: 1 }, { v: 50 }]));
    expect(r.sensitivity[0].label).toBe("Row 2");
  });

  it("is reproducible, clamps trials and reports progress", () => {
    const m: TestModel = { kind: "rows", amountColumn: "v", probabilityColumn: "p", threePointShape: "pert", amountCv: 0.1, probabilityMultiplier: 1 };
    const data = ds([{ v: 10, p: 0.5 }, { v: 20, p: 0.3 }]);
    const a = simulate(spec(m, { trials: 5000, seed: 3 }), data);
    const b = simulate(spec(m, { trials: 5000, seed: 3 }), data);
    const c = simulate(spec(m, { trials: 5000, seed: 4 }), data);
    expect(Array.from(a.samples)).toEqual(Array.from(b.samples));
    expect(Array.from(a.samples)).not.toEqual(Array.from(c.samples));
    expect(simulate(spec(m, { trials: 5 }), data).trials).toBe(100);
    expect(simulate(spec(m, { trials: 1e9 }), data).trials).toBe(200_000);
    const seen: number[] = [];
    simulate(spec(m, { trials: 10_000 }), data, (f) => seen.push(f));
    expect(seen.length).toBeGreaterThanOrEqual(19);
    expect(seen.length).toBeLessThanOrEqual(21);
    expect(seen[seen.length - 1]).toBe(1);
  });

  it("runs 10,000 trials of a 24-row model well under a second", () => {
    const rows = Array.from({ length: 24 }, (_, i) => ({ name: `d${i}`, v: 1000 + i * 250, p: (i * 4) % 100 }));
    const r = simulate(
      spec({ kind: "rows", labelColumn: "name", amountColumn: "v", probabilityColumn: "p", threePointShape: "pert", amountCv: 0.15, probabilityMultiplier: 1 }, { trials: 10_000 }),
      ds(rows),
    );
    expect(r.durationMs).toBeLessThan(500);
    expect(r.sensitivity.length).toBeLessThanOrEqual(12);
  });
});

describe("simulate — variables model", () => {
  it("'a - b' over horizon 12: mean ≈ 12·(μa − μb), sd ≈ √(12(σa²+σb²))", () => {
    const r = simulate(
      spec({
        kind: "variables",
        inputs: [input("a", { type: "normal", mean: 10, sd: 2 }), input("b", { type: "normal", mean: 4, sd: 1 })],
        expression: "a - b",
        horizon: 12,
        aggregate: "sum",
        sampling: "independent",
      }),
      empty,
    );
    expect(Math.abs(r.stats.mean - 72)).toBeLessThan(4 * r.stats.se);
    expect(Math.abs(r.stats.sd - Math.sqrt(60)) / Math.sqrt(60)).toBeLessThan(0.03);
    expect(r.sensitivity[0].label).toBe("A");
    expect(r.sensitivity[0].rho).toBeGreaterThan(0);
    expect(r.sensitivity[1].rho).toBeLessThan(0);
  });

  it("aggregates mean / last / min / max", () => {
    const base = {
      kind: "variables" as const,
      inputs: [input("x", { type: "uniform", min: 0, max: 1 })],
      expression: "x",
      horizon: 12,
      sampling: "independent" as const,
    };
    const mean = simulate(spec({ ...base, aggregate: "mean" }), empty).stats.mean;
    const last = simulate(spec({ ...base, aggregate: "last" }), empty).stats.mean;
    const mn = simulate(spec({ ...base, aggregate: "min" }), empty).stats.mean;
    const mx = simulate(spec({ ...base, aggregate: "max" }), empty).stats.mean;
    expect(mean).toBeCloseTo(0.5, 2);
    expect(last).toBeCloseTo(0.5, 2);
    expect(mn).toBeCloseTo(1 / 13, 2);
    expect(mx).toBeCloseTo(12 / 13, 2);
  });

  it("empirical inputs resample the column", () => {
    const data = ds([{ d: 1 }, { d: "2" }, { d: 3 }, { d: null }, { d: "n/a" }]);
    const r = simulate(
      spec({ kind: "variables", inputs: [input("d", { type: "empirical", column: "d" }, "d")], expression: "d", horizon: 1, aggregate: "sum", sampling: "independent" }),
      data,
    );
    expect(new Set(Array.from(r.samples))).toEqual(new Set([1, 2, 3]));
    expect(r.stats.mean).toBeCloseTo(2, 1);
  });

  it("bootstrapRows preserves within-row correlation and falls back to dist for missing cells", () => {
    const data = ds([
      { rev: 100, cost: 90 },
      { rev: 200, cost: 190 },
      { rev: 300, cost: null },
    ]);
    const r = simulate(
      spec({
        kind: "variables",
        inputs: [input("rev", { type: "normal", mean: 0, sd: 1 }, "rev"), input("cost", { type: "constant", value: 250 }, "cost")],
        expression: "rev - cost",
        horizon: 1,
        aggregate: "sum",
        sampling: "bootstrapRows",
      }),
      data,
    );
    expect(new Set(Array.from(r.samples))).toEqual(new Set([10, 50]));
  });

  it("P(target) for a known case", () => {
    const m: TestModel = {
      kind: "variables",
      inputs: [input("u", { type: "uniform", min: 0, max: 10 })],
      expression: "u",
      horizon: 1,
      aggregate: "sum",
      sampling: "independent",
    };
    const below = simulate(spec(m, { target: { value: 3, direction: "below" } }), empty);
    expect(Math.abs(below.probability! - 0.3)).toBeLessThan(0.01);
    const above = simulate(spec(m, { target: { value: 3, direction: "above" } }), empty);
    expect(below.probability! + above.probability!).toBeCloseTo(1, 10);
    expect(simulate(spec(m), empty).probability).toBeUndefined();
    const n = simulate(
      spec({ ...m, inputs: [input("z", { type: "normal", mean: 0, sd: 1 })], expression: "z" }, { target: { value: 1.6449, direction: "above" } }),
      empty,
    );
    expect(Math.abs(n.probability! - 0.05)).toBeLessThan(0.005);
  });

  it("histogram has 40 bins covering every sample; degenerate output is widened", () => {
    const m: TestModel = { kind: "variables", inputs: [input("z", { type: "normal", mean: 5, sd: 1 })], expression: "z", horizon: 1, aggregate: "sum", sampling: "independent" };
    const r = simulate(spec(m), empty);
    expect(r.histogram.counts.length).toBe(40);
    expect(r.histogram.edges.length).toBe(41);
    expect(r.histogram.counts.reduce((a, b) => a + b, 0)).toBe(r.trials);
    const c = simulate(spec({ ...m, inputs: [input("z", { type: "constant", value: 0 })] }), empty);
    expect(c.histogram.edges[0]).toBe(-0.5);
    expect(c.histogram.edges[40]).toBe(0.5);
    expect(c.sensitivity).toEqual([]);
    const k = simulate(spec({ ...m, inputs: [input("z", { type: "constant", value: 200 })] }), empty);
    expect(k.histogram.edges[0]).toBeCloseTo(198);
  });

  it("reports unknown variables and non-finite results", () => {
    const m: TestModel = { kind: "variables", inputs: [input("a", { type: "constant", value: 1 })], expression: "a + q", horizon: 1, aggregate: "sum", sampling: "independent" };
    expect(() => simulate(spec(m), empty)).toThrow("Unknown variable 'q'. Use one of: a");
    expect(() => simulate(spec({ ...m, expression: "a / 0" }), empty)).toThrow(/non-number/);
  });

  it("runs 10,000 trials × 12 periods × 3 inputs well under a second", () => {
    const r = simulate(
      spec(
        {
          kind: "variables",
          inputs: [
            input("rev", { type: "lognormal", mean: 1000, sd: 200 }),
            input("cost", { type: "pert", min: 400, mode: 600, max: 900 }),
            input("other", { type: "normal", mean: 50, sd: 20, truncateAtZero: true }),
          ],
          expression: "max(rev - cost - other, -100)",
          horizon: 12,
          aggregate: "sum",
          sampling: "independent",
        },
        { trials: 10_000 },
      ),
      empty,
    );
    expect(r.durationMs).toBeLessThan(500);
    expect(r.sensitivity.length).toBe(3);
  });
});

// =====================================================================================================================
// v2 known-answer tests (robust-modeling.md §13; build plan wave 2)
// =====================================================================================================================

function sampleDataset(file: string): Dataset {
  const [head, ...lines] = readFileSync(new URL(`../../public/samples/${file}`, import.meta.url), "utf8").trim().split(/\r?\n/);
  const columns = head.split(",");
  const rows = lines.map((l) => {
    const cells = l.split(",");
    return Object.fromEntries(columns.map((c, i) => [c, /^-?\d+(\.\d+)?$/.test(cells[i]) ? Number(cells[i]) : cells[i]])) as Record<string, CellValue>;
  });
  return { name: file, columns, rows, warnings: [] };
}

function v2(template: TemplateId, model: TestModel, extra: Partial<ModelSpec> = {}): CanonicalSpec {
  return full(template, model, 11, extra);
}
const rowsOf = (n: number, f: (i: number) => Record<string, CellValue>): Dataset => ({ name: "d", columns: Object.keys(f(0)), rows: Array.from({ length: n }, (_, i) => f(i)), warnings: [] });
const month = (i: number, start = 2023) => `${start + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
const indep: Dependence = { method: "independent", source: "default" };
const factor = (strength: number, extra: Partial<Dependence> = {}): Dependence => ({ method: "factor", strength, source: "user", ...extra });
const noNoise = { cv: 0, discount: 0, source: "assumed" as const };
const tsSettings = (series: string[], extra: Partial<TimeSeriesSettings> = {}): TimeSeriesSettings => ({
  timeColumn: "month",
  granularity: "month",
  series,
  trend: "auto",
  seasonality: "auto",
  residuals: "bootstrap",
  trendUncertainty: true,
  ...extra,
});
const compound = (demand: VariableInput, leadTime: VariableInput, extra: Partial<CompoundModel> = {}): CompoundModel => ({
  kind: "compound",
  demand,
  leadTime,
  dailyMethod: "iid",
  serviceTarget: 0.95,
  paramUncertainty: "off",
  ...extra,
});

describe("simulate v2 — rows: factor dependence, bounds, bias, window (§5.3, §7)", () => {
  it("KAT-5.3a: 100 deals p = 0.5, ρ = 0.3 → sd of the count 22.47 ± 0.3; ρ = 0 → 5.00 ± 0.05", () => {
    const deals = rowsOf(100, () => ({ a: 1, p: 0.5 }));
    const m = (rho: number): TestModel => ({ kind: "rows", amountColumn: "a", probabilityColumn: "p", threePointShape: "pert", probabilityMultiplier: 1, dependence: factor(rho), amountNoise: noNoise });
    const r3 = simulate(v2("weighted-pipeline", m(0.3)), deals);
    const r0 = simulate(v2("weighted-pipeline", m(0)), deals);
    expect(Math.abs(r3.stats.sd - Math.sqrt(25 + (9900 * Math.asin(0.3)) / (2 * Math.PI)))).toBeLessThan(0.3);
    expect(Math.abs(r0.stats.sd - 5)).toBeLessThan(0.05);
    expect(Math.abs(r3.stats.mean - 50)).toBeLessThan(4 * r3.stats.se); // each p preserved exactly
    expect(r3.sensitivity[0].label).toBe("Market conditions (shared)");
    expect(r3.dependenceNote).toMatch(/move together/);
  });

  it("KAT-5.3b: project_estimates, ρ = 0.3 (absolute bounds) → sd 14.7 ± 0.5, mean 119.17 ± 0.15", () => {
    const pe = sampleDataset("project_estimates.csv");
    const r = simulate(
      v2("three-point-rollup", { kind: "rows", labelColumn: "task", lowColumn: "optimistic_days", modeColumn: "most_likely_days", highColumn: "pessimistic_days", threePointShape: "pert", probabilityMultiplier: 1, boundsMeaning: "absolute", dependence: factor(0.3) }),
      pe,
    );
    expect(Math.abs(r.stats.sd - 14.7)).toBeLessThan(0.5);
    expect(Math.abs(r.stats.mean - 119.17)).toBeLessThan(0.15);
  });

  it("KAT-5.3c: the stress band is monotone, sd(ρ = 0) < sd(default) < sd(ρ = 0.5)", () => {
    const pe = sampleDataset("project_estimates.csv");
    const r = simulate(
      v2("three-point-rollup", { kind: "rows", labelColumn: "task", lowColumn: "optimistic_days", modeColumn: "most_likely_days", highColumn: "pessimistic_days", threePointShape: "pert", probabilityMultiplier: 1, boundsMeaning: "p5-p95", dependence: { method: "factor", strength: 0.3, source: "default" } }, { trials: 10_000, target: { value: 140, direction: "above" } }),
      pe,
    );
    expect(r.stress).toBeDefined();
    expect(r.stress!.independent.rho).toBe(0);
    expect(r.stress!.strong.rho).toBe(0.5);
    expect(r.stress!.independent.sd).toBeLessThan(r.stats.sd);
    expect(r.stats.sd).toBeLessThan(r.stress!.strong.sd);
    expect(r.stress!.independent.p5).toBeGreaterThan(r.stress!.strong.p5);
    expect(r.stress!.independent.p95).toBeLessThan(r.stress!.strong.p95);
    expect(r.stress!.independent.p).toBeLessThan(r.stress!.strong.p!); // P(> 140) grows with linkage
    const plain: TestModel = { kind: "rows", lowColumn: "optimistic_days", modeColumn: "most_likely_days", highColumn: "pessimistic_days", threePointShape: "pert", probabilityMultiplier: 1 };
    expect(simulate(v2("three-point-rollup", plain, { trials: 1000 }), pe, undefined, { stress: false }).stress).toBeUndefined();
  });

  it("stress verdict (copy.md §8.2): project_estimates at ρ 0 vs 0.5 matters; the verdict rides on the result", () => {
    const pe = sampleDataset("project_estimates.csv");
    const r = simulate(
      v2("three-point-rollup", { kind: "rows", labelColumn: "task", lowColumn: "optimistic_days", modeColumn: "most_likely_days", highColumn: "pessimistic_days", threePointShape: "pert", probabilityMultiplier: 1, boundsMeaning: "p5-p95", dependence: { method: "factor", strength: 0.3, source: "default" } }, { trials: 2_000, target: { value: 140, direction: "above" } }),
      pe,
    );
    const v = stressVerdict(r.stress!);
    expect(v.verdict).toBe("large"); // sd 2.2× apart (§5.3): width ratio far above 1.2
    expect(v.widthRatio).toBeGreaterThan(1.5);
    expect((r.stress as unknown as { verdict: string }).verdict).toBe("large");
  });

  it("stress verdict thresholds: 5 points, 20% width, rare events 2 points and a doubled tail", () => {
    const pt = (p: number | undefined, p5: number, p95: number) => ({ rho: 0, ...(p !== undefined ? { p } : {}), p5, p95, sd: 1 });
    expect(stressVerdict({ independent: pt(0.4, 100, 200), strong: pt(0.44, 95, 210) }).verdict).toBe("small"); // 4 pts, ×1.15
    expect(stressVerdict({ independent: pt(0.4, 100, 200), strong: pt(0.45, 100, 200) }).verdict).toBe("large"); // 5 pts
    expect(stressVerdict({ independent: pt(undefined, 100, 200), strong: pt(undefined, 90, 210) }).verdict).toBe("large"); // ×1.2
    expect(stressVerdict({ independent: pt(undefined, 100, 200), strong: pt(undefined, 95, 210) }).verdict).toBe("small"); // ×1.15
    expect(stressVerdict({ independent: pt(0.02, 100, 200), strong: pt(0.045, 100, 200) }).verdict).toBe("large"); // rare: 2.5 pts, ×2.25
    expect(stressVerdict({ independent: pt(0.05, 100, 200), strong: pt(0.08, 100, 200) }).verdict).toBe("small"); // rare: 3 pts but ×1.6
    expect(stressVerdict({ independent: pt(0.97, 100, 200), strong: pt(0.94, 100, 200) }).verdict).toBe("large"); // rare high side: tail 3% → 6%
    expect(stressVerdict({ independent: pt(0.01, 100, 200), strong: pt(0.02, 100, 200) }).verdict).toBe("small"); // 1 pt: within noise
    expect(STRESS_VERDICT.points).toBe(0.05);
  });


  it("KAT-7.2: one task 3/5/9 read as P5/P95 → simulated P5 = 3 ± 0.05, P95 = 9 ± 0.1", () => {
    const r = simulate(
      v2("three-point-rollup", { kind: "rows", lowColumn: "l", modeColumn: "m", highColumn: "h", threePointShape: "pert", probabilityMultiplier: 1, boundsMeaning: "p5-p95" }, { trials: 100_000 }),
      rowsOf(1, () => ({ l: 3, m: 5, h: 9 })),
    );
    expect(Math.abs(r.stats.p5 - 3)).toBeLessThan(0.05);
    expect(Math.abs(r.stats.p95 - 9)).toBeLessThan(0.1);
    const w = widenThreePoint(3, 5, 9, "p10-p90", "triangular", true);
    expect(w.min).toBeLessThan(3);
    expect(w.max).toBeGreaterThan(9);
    expect(widenThreePoint(3, 5, 9, "absolute", "pert", true)).toEqual({ min: 3, max: 9, k: 1 });
    // a non-negative task whose widened low would go below 0 is floored at 0, the high still lands on P95
    const f = widenThreePoint(0.1, 1, 4, "p5-p95", "pert", true);
    expect(f.min).toBe(0);
    expect(widenThreePoint(0.1, 1, 4, "p5-p95", "pert", false).min).toBeLessThan(0);
    const tri = simulate(v2("three-point-rollup", { kind: "rows", lowColumn: "l", modeColumn: "m", highColumn: "h", threePointShape: "pert", probabilityMultiplier: 1, boundsMeaning: "p5-p95" }, { trials: 100_000 }), rowsOf(1, () => ({ l: 0.1, m: 1, h: 4 })));
    expect(Math.abs(tri.stats.p95 - 4)).toBeLessThan(0.05);
    expect(tri.stats.min).toBeGreaterThanOrEqual(0);
  });

  it("p5-p95 widening on project_estimates: mean widening 1.73 (P5/P95) and 2.11 (P10/P90)", () => {
    const pe = sampleDataset("project_estimates.csv");
    const k = (meaning: "p5-p95" | "p10-p90") =>
      pe.rows.reduce((s, r) => s + widenThreePoint(r.optimistic_days as number, r.most_likely_days as number, r.pessimistic_days as number, meaning, "pert", true).k, 0) / pe.rows.length;
    expect(Math.abs(k("p5-p95") - 1.73)).toBeLessThan(0.01);
    expect(Math.abs(k("p10-p90") - 2.11)).toBeLessThan(0.01);
  });

  it("KAT-7.3: 24 amounts of 1 with CV 0.1 → sd 0.490 ± 0.01 at ρ = 0, 1.377 ± 0.03 at ρ = 0.3; the mean stays 24", () => {
    const rows = rowsOf(24, () => ({ a: 1 }));
    const m = (rho: number): TestModel => ({ kind: "rows", amountColumn: "a", threePointShape: "pert", probabilityMultiplier: 1, dependence: factor(rho), amountNoise: { cv: 0.1, discount: 0, source: "assumed" } });
    const r0 = simulate(v2("uncertain-amount-rollup", m(0)), rows);
    const r3 = simulate(v2("uncertain-amount-rollup", m(0.3)), rows);
    expect(Math.abs(r0.stats.sd - 0.1 * Math.sqrt(24))).toBeLessThan(0.01);
    expect(Math.abs(r3.stats.sd - 0.1 * Math.sqrt(24 + 24 * 23 * 0.3))).toBeLessThan(0.03);
    expect(Math.abs(r0.stats.mean - 24)).toBeLessThan(4 * r0.stats.se); // mean-preserving lognormal noise
    expect(Math.abs(r3.stats.mean - 24)).toBeLessThan(4 * r3.stats.se);
    expect(r0.stats.min).toBeGreaterThan(0);
  });

  it("amount discount: the noise has mean 1 − discount; expectedRowsTotal agrees", () => {
    const rows = rowsOf(10, (i) => ({ a: 100 * (i + 1), p: 0.5 }));
    const m: TestModel = { kind: "rows", amountColumn: "a", probabilityColumn: "p", threePointShape: "pert", probabilityMultiplier: 1, dependence: factor(0.15), amountNoise: { cv: 0.2, discount: 0.1, source: "data" } };
    const r = simulate(v2("weighted-pipeline", m), rows);
    const expected = 0.5 * 0.9 * 5500;
    expect(expectedRowsTotal(m as RowsModel, rows)).toBeCloseTo(expected, 6);
    expect(Math.abs(r.stats.mean - expected)).toBeLessThan(4 * r.stats.se);
  });

  it("group factor: rows sharing a group move together more than across groups", () => {
    const rows = rowsOf(40, (i) => ({ a: 1, p: 0.5, g: i % 2 ? "x" : "y" }));
    const base: TestModel = { kind: "rows", amountColumn: "a", probabilityColumn: "p", threePointShape: "pert", probabilityMultiplier: 1, amountNoise: noNoise };
    const flat = simulate(v2("weighted-pipeline", { ...base, dependence: factor(0.1) }), rows);
    const grouped = simulate(v2("weighted-pipeline", { ...base, dependence: factor(0.1, { groupColumn: "g", withinGroup: 0.5 }) }), rows);
    expect(grouped.stats.sd).toBeGreaterThan(flat.stats.sd * 1.5);
    expect(Math.abs(grouped.stats.mean - 20)).toBeLessThan(4 * grouped.stats.se);
    expect(grouped.dependenceNote).toBe("Deals, especially those with the same g, move together, so they share credit for the result.");
    expect(flat.dependenceNote).toBe("Deals move together, so they share credit for the result."); // results.drivers.shared: no raw ρ in primary copy
  });

  it("estimateBias multiplies every three-point draw", () => {
    const rows = rowsOf(3, (i) => ({ l: 2 + i, m: 4 + i, h: 9 + i }));
    const m: RowsModel = {
      kind: "rows",
      lowColumn: "l",
      modeColumn: "m",
      highColumn: "h",
      threePointShape: "pert",
      probabilityMultiplier: 1,
      boundsMeaning: "absolute",
      estimateBias: 1,
      dependence: { method: "independent", source: "default" },
      amountNoise: { cv: 0, discount: 0, source: "assumed" },
    };
    const a = simulate(v2("three-point-rollup", m), rows);
    const b = simulate(v2("three-point-rollup", { ...m, estimateBias: 1.2 }), rows);
    expect(b.stats.mean / a.stats.mean).toBeCloseTo(1.2, 2);
    expect(expectedRowsTotal({ ...m, estimateBias: 1.2 }, rows)).toBeCloseTo(1.2 * ((2 + 16 + 9) / 6 + (3 + 20 + 10) / 6 + (4 + 24 + 11) / 6), 6);
  });

  it("window keeps rows closing by the end date; slip removes a share of the rest (WP-1 on the sample)", () => {
    const sp = sampleDataset("sales_pipeline.csv");
    const m: TestModel = { kind: "rows", labelColumn: "deal", amountColumn: "amount", probabilityColumn: "win_probability", threePointShape: "pert", probabilityMultiplier: 1, dependence: { method: "factor", strength: 0.15, source: "default" }, amountNoise: { cv: 0.1, discount: 0, source: "assumed" } };
    const all = simulate(v2("weighted-pipeline", m, { trials: 10_000, target: { value: 400_000, direction: "above" } }), sp);
    const win: TestModel = { ...m, window: { dateColumn: "close_month", end: "2026-12-31" } };
    const q = simulate(v2("weighted-pipeline", win, { trials: 10_000, target: { value: 400_000, direction: "above" } }), sp);
    const inWindow = sp.rows.filter((r) => String(r.close_month) <= "2026-12");
    const exp = inWindow.reduce((s, r) => s + (r.amount as number) * (r.win_probability as number), 0);
    expect(expectedRowsTotal(win as RowsModel, sp)).toBeCloseTo(exp, 6);
    expect(Math.abs(q.stats.mean - exp)).toBeLessThan(4 * q.stats.se);
    expect(q.probability!).toBeLessThan(0.01); // WP-1: P(> $400k this quarter) < 1%
    expect(all.probability!).toBeGreaterThan(0.3);
    expect(expectedRowsTotal({ ...win, window: { dateColumn: "close_month", end: "2026-12" } } as RowsModel, sp)).toBeCloseTo(exp, 6); // bare month = its last day
    const slipped = simulate(v2("weighted-pipeline", { ...win, slip: 0.5 }, { trials: 10_000 }), sp);
    expect(Math.abs(slipped.stats.mean - exp / 2)).toBeLessThan(4 * slipped.stats.se);
  });

  it("window follows contract §7.11 (shared inWindow): coarser cells compare at their precision, unparseable dates are out", () => {
    // A month cell against a mid-month start: "2026-03" overlaps [2026-03-15, 2026-04-30] → in (day precision dropped it).
    // "TBD" can't be placed in time → out (the old filter kept it). Feb is before the window, May after.
    const data = ds([
      { close: "2026-02", a: 1, p: 1 },
      { close: "2026-03", a: 10, p: 1 },
      { close: "2026-04-10", a: 100, p: 1 },
      { close: "2026-05", a: 1000, p: 1 },
      { close: "TBD", a: 10_000, p: 1 },
    ]);
    const m: TestModel = { kind: "rows", amountColumn: "a", probabilityColumn: "p", threePointShape: "pert", probabilityMultiplier: 1, amountNoise: noNoise, window: { dateColumn: "close", start: "2026-03-15", end: "2026-04-30" } };
    expect(expectedRowsTotal(m as RowsModel, data)).toBe(110);
    const r = simulate(v2("weighted-pipeline", m, { trials: 1000 }), data);
    expect(r.stats.mean).toBe(110);
    expect(r.stats.sd).toBe(0);
  });

  it("probabilities clamped at 1 are reported in clipped; percent columns are read per value (§2.3)", () => {
    const r = simulate(v2("weighted-pipeline", { kind: "rows", amountColumn: "a", probabilityColumn: "p", threePointShape: "pert", probabilityMultiplier: 2, amountNoise: noNoise }, { trials: 2000 }), rowsOf(4, (i) => ({ a: 10, p: [0.3, 0.6, 0.7, 70][i] })));
    expect(r.clipped?.probability).toBeCloseTo(0.75, 10); // 0.6, 0.7 and 70 (→ 0.70) × 2 exceed 1
    expect(Math.abs(r.stats.mean - (6 + 30))).toBeLessThan(4 * r.stats.se);
  });
});

describe("simulate v2 — variables: parameter uncertainty, copula, series (§3.6, §4.6–4.7, §5.2)", () => {
  it("KAT-3.6 end to end: normal input, n = 10, parameter uncertainty on → variance 1.414 ± 0.02", () => {
    const raw = [-1.5, -1, -0.6, -0.3, 0, 0.05, 0.3, 0.6, 1, 1.5];
    const mu = raw.reduce((a, b) => a + b) / 10;
    const s = Math.sqrt(raw.reduce((a, b) => a + (b - mu) ** 2, 0) / 9);
    const xs = raw.map((x) => (x - mu) / s); // x̄ = 0, s = 1 exactly
    const m: TestModel = { kind: "variables", inputs: [{ id: "x", label: "X", column: "x", dist: { type: "normal", mean: 0, sd: 1 }, range: { min: -5, max: 5 } }], expression: "x", horizon: 1, aggregate: "sum", paramUncertainty: "on", dependence: indep };
    const r = simulate(v2("single-metric", m, { trials: 100_000 }), rowsOf(10, (i) => ({ x: xs[i] })));
    expect(Math.abs(r.stats.sd ** 2 - (9 / 7) * 1.1)).toBeLessThan(0.02);
    // auto = on for n < 30; off keeps the plain N(0, 1)
    const auto = simulate(v2("single-metric", { ...m, paramUncertainty: "auto" }, { trials: 100_000 }), rowsOf(10, (i) => ({ x: xs[i] })));
    expect(Math.abs(auto.stats.sd ** 2 - 1.414)).toBeLessThan(0.02);
    const off = simulate(v2("single-metric", { ...m, paramUncertainty: "off" }, { trials: 100_000 }), rowsOf(10, (i) => ({ x: xs[i] })));
    expect(Math.abs(off.stats.sd ** 2 - 1)).toBeLessThan(0.02);
  });

  it("parameter uncertainty draws once per trial, so it widens a multi-period sum more than one period", () => {
    const xs = [8, 9, 10, 11, 12, 9.5, 10.5, 10, 11.5, 8.5];
    const inputs: VariableInput[] = [{ id: "x", label: "X", column: "x", dist: { type: "gamma", shape: 60, scale: 10 / 60 }, range: { min: 0, max: 20 } }];
    const m = (pu: "on" | "off"): VariablesModel => ({ kind: "variables", inputs, expression: "x", horizon: 12, aggregate: "sum", paramUncertainty: pu, dependence: indep });
    const data = rowsOf(10, (i) => ({ x: xs[i] }));
    const on = simulate(v2("period-projection", m("on"), { trials: 20_000 }), data);
    const off = simulate(v2("period-projection", m("off"), { trials: 20_000 }), data);
    expect(on.stats.sd).toBeGreaterThan(off.stats.sd * 1.3); // ≈ √(20 + 24)/√20 = 1.49: per-trial mean error doesn't average out over 12 periods
    const emp = simulate(v2("period-projection", { ...m("on"), inputs: [{ ...inputs[0], dist: { type: "empirical", column: "x" } }] }, { trials: 20_000 }), data);
    expect(emp.stats.sd).toBeGreaterThan(off.stats.sd); // Bayesian bootstrap
  });

  it("KAT-5.2b: copula N(0,1) × lognormal(10, 5) with ρ_s = 0.6 → sample Spearman 0.600 ± 0.01, marginals kept", () => {
    const inputs: VariableInput[] = [
      { id: "a", label: "A", dist: { type: "normal", mean: 0, sd: 1 }, range: { min: -5, max: 5 } },
      { id: "b", label: "B", dist: { type: "lognormal", mean: 10, sd: 5 }, range: { min: 0, max: 50 } },
    ];
    const dep: Dependence = { method: "copula", matrix: { ids: ["a", "b"], spearman: [[1, 0.6], [0.6, 1]] }, source: "data" };
    const m = (expression: string): TestModel => ({ kind: "variables", inputs, expression, horizon: 1, aggregate: "sum", paramUncertainty: "off", dependence: dep });
    const ra = simulate(v2("single-metric", m("a + 0 * b")), empty);
    const rb = simulate(v2("single-metric", m("b + 0 * a")), empty);
    expect(Math.abs(ra.sensitivity.find((s) => s.label === "B")!.rho - 0.6)).toBeLessThan(0.01);
    expect(Math.abs(ra.stats.mean)).toBeLessThan(4 * ra.stats.se);
    expect(Math.abs(ra.stats.sd - 1)).toBeLessThan(4 / Math.sqrt(2 * 50_000));
    expect(Math.abs(rb.stats.mean - 10)).toBeLessThan(4 * rb.stats.se);
    expect(Math.abs(rb.stats.sd - 5) / 5).toBeLessThan(0.03);
    expect(ra.dependenceNote).toMatch(/move together/);
    expect(ra.stress).toBeDefined(); // a copula has a correlation knob
    // uniform strength override and gamma/PERT marginals through the quantile table
    const g = simulate(
      v2("single-metric", { kind: "variables", inputs: [{ ...inputs[0], dist: { type: "gamma", shape: 2, scale: 3 } }, { ...inputs[1], dist: { type: "pert", min: 0, mode: 2, max: 10 } }], expression: "a + 0 * b", horizon: 1, aggregate: "sum", paramUncertainty: "off", dependence: { method: "copula", strength: 0.4, source: "user" } }),
      empty,
    );
    expect(Math.abs(g.sensitivity.find((s) => s.label === "B")!.rho - 0.4)).toBeLessThan(0.015);
    expect(Math.abs(g.stats.mean - 6)).toBeLessThan(4 * g.stats.se);
  });

  it("KAT-4.6: y = 100 + 2t, n = 36, h = 12 → mean of the 12-period sum 2,196 ± 3", () => {
    // residuals 5·(+1, −1, −1, +1) are orthogonal to [1, t] and have no lag-1 correlation: OLS recovers 100 + 2t exactly
    const pat = [1, -1, -1, 1];
    const data = rowsOf(36, (t) => ({ month: month(t), y: 100 + 2 * t + 5 * pat[t % 4] }));
    const m: TestModel = { kind: "variables", inputs: [{ id: "y", label: "Y", column: "y", dist: { type: "normal", mean: 0, sd: 1 }, range: { min: 0, max: 1 } }], expression: "y", horizon: 12, aggregate: "sum", paramUncertainty: "auto", dependence: indep, timeSeries: tsSettings(["y"], { seasonality: "off" }) };
    const r = simulate(v2("period-projection", m), data);
    expect(Math.abs(r.stats.mean - 2196)).toBeLessThan(3);
  });

  it("KAT-4.6: the nominal 80% interval for the 12-period sum covers 80 ± 5% over 300 replications", () => {
    const rng = createRng(2026);
    let hits = 0;
    let meanSum = 0;
    const R = 300;
    for (let rep = 0; rep < R; rep++) {
      const data = rowsOf(36, (t) => ({ month: month(t), y: 100 + 2 * t + 5 * rng.normal() }));
      let future = 0;
      for (let t = 36; t < 48; t++) future += 100 + 2 * t + 5 * rng.normal();
      const m: TestModel = { kind: "variables", inputs: [{ id: "y", label: "Y", column: "y", dist: { type: "normal", mean: 0, sd: 1 }, range: { min: 0, max: 1 } }], expression: "y", horizon: 12, aggregate: "sum", paramUncertainty: "auto", dependence: indep, timeSeries: tsSettings(["y"]) };
      const r = simulate(v2("period-projection", m, { trials: 1000, seed: rep + 1 }), data, undefined, { stress: false });
      if (future >= r.stats.p10 && future <= r.stats.p90) hits++;
      meanSum += r.stats.mean / R;
    }
    expect(Math.abs(hits / R - 0.8)).toBeLessThan(0.05);
    expect(Math.abs(meanSum - 2196)).toBeLessThan(6); // the fitted line's own error, ≈ 25/√300 = 1.45 per SE
  });

  it("KAT-4.7: revenue − expenses with residual ρ = 0.9 → shared τ keeps the profit sd ≈ 15.5 (independent ≈ 49)", () => {
    const rng = createRng(3);
    const rows = Array.from({ length: 36 }, (_, t) => {
      const z1 = rng.normal();
      const z2 = 0.9 * z1 + Math.sqrt(1 - 0.81) * rng.normal();
      return { month: month(t), revenue: 200 + 3 * t + 10 * z1, expenses: 150 + 2 * t + 10 * z2 };
    });
    const data: Dataset = { name: "x", columns: ["month", "revenue", "expenses"], rows, warnings: [] };
    const inputs: VariableInput[] = ["revenue", "expenses"].map((c) => ({ id: c, label: c, column: c, dist: { type: "normal", mean: 0, sd: 1 }, range: { min: 0, max: 1 } }));
    const m = (dep: Dependence, trendUncertainty: boolean): TestModel => ({ kind: "variables", inputs, expression: "revenue - expenses", horizon: 12, aggregate: "sum", paramUncertainty: "off", dependence: dep, timeSeries: tsSettings(["revenue", "expenses"], { trend: "linear", seasonality: "off", trendUncertainty }) });
    const fixed = simulate(v2("period-projection", m(indep, false)), data);
    expect(Math.abs(fixed.stats.sd - Math.sqrt(12) * 10 * Math.sqrt(2 - 1.8)) / 15.5).toBeLessThan(0.1);
    const apart = simulate(v2("period-projection", m({ method: "independent", source: "user" }, false)), data);
    expect(Math.abs(apart.stats.sd - 49.0) / 49).toBeLessThan(0.1);
    // with trend uncertainty: the β draws are correlated like the residuals, so the analytic answer is
    // s_d²·(12 + gᵀ(XᵀX)⁻¹g), s_d² = residual variance of the profit line (same design for both series)
    const n = 36;
    const d = rows.map((r) => r.revenue - r.expenses);
    const tm = (n - 1) / 2;
    const stt = (n * (n * n - 1)) / 12;
    const dm = d.reduce((a, b) => a + b) / n;
    const b = d.reduce((s, v, t) => s + (t - tm) * (v - dm), 0) / stt;
    const rss = d.reduce((s, v, t) => s + (v - dm - b * (t - tm)) ** 2, 0);
    const sd2 = rss / (n - 2);
    let gtg = 0;
    for (let t = 36; t < 48; t++) for (let u = 36; u < 48; u++) gtg += 1 / n + ((t - tm) * (u - tm)) / stt;
    const full = simulate(v2("period-projection", m(indep, true)), data);
    expect(Math.abs(full.stats.sd - Math.sqrt(sd2 * (12 + gtg))) / Math.sqrt(sd2 * (12 + gtg))).toBeLessThan(0.1);
    expect(full.dependenceNote).toMatch(/move together/);
  });

  it("KAT-11 drift: +5%/year on a flat monthly series → the month-12 mean is ×1.05; level hints apply from their date", () => {
    const rng = createRng(9);
    const flat = rowsOf(36, (t) => ({ month: month(t), y: 100 + 3 * rng.normal() }));
    const m: TestModel = { kind: "variables", inputs: [{ id: "y", label: "Y", column: "y", dist: { type: "normal", mean: 0, sd: 1 }, range: { min: 0, max: 1 } }], expression: "y", horizon: 12, aggregate: "last", paramUncertainty: "off", dependence: indep, timeSeries: tsSettings(["y"]) };
    const hint = (h: ContextHint): HintEntry => ({ ...h, id: "h", text: "", source: "notes" } as HintEntry);
    const base = simulate(v2("period-projection", m, { trials: 20_000 }), flat);
    const drift = simulate(v2("period-projection", m, { trials: 20_000, context: { asOf: "2026-01-01", hints: [hint({ kind: "drift", ratePerYear: 0.05 })] } }), flat);
    expect(Math.abs(base.stats.mean - 100)).toBeLessThan(2);
    expect(drift.stats.mean / base.stats.mean).toBeCloseTo(1.05, 6);
    const knob = simulate(v2("period-projection", { ...m, timeSeries: tsSettings(["y"], { drift: 0.05 }) }, { trials: 20_000, context: { asOf: "2026-01-01", hints: [hint({ kind: "drift", ratePerYear: 0.5 })] } }), flat);
    expect(knob.stats.mean / base.stats.mean).toBeCloseTo(1.05, 6); // the knob wins over a column-less hint
    const dismissed = simulate(v2("period-projection", m, { trials: 20_000, context: { asOf: "2026-01-01", hints: [{ ...hint({ kind: "drift", ratePerYear: 0.05 }), dismissed: true }] } }), flat);
    expect(dismissed.stats.mean).toBe(base.stats.mean);
    // level: lose 20 a month from March 2026 (the data ends Dec 2025); "sum" over 12 months drops by 20 × 10
    const sum = { ...m, aggregate: "sum" as const };
    const s0 = simulate(v2("period-projection", sum, { trials: 20_000 }), flat);
    const s1 = simulate(v2("period-projection", sum, { trials: 20_000, context: { asOf: "2026-01-01", hints: [hint({ kind: "level", column: "y", delta: -20, from: "2026-03" })] } }), flat);
    expect(s0.stats.mean - s1.stats.mean).toBeCloseTo(200, 6);
  });

  it("non-negative series are kept ≥ 0 and the truncated share is reported in clipped", () => {
    const rng = createRng(4);
    const data = rowsOf(24, (t) => ({ month: month(t), y: Math.max(0, 3 + 4 * rng.normal()) }));
    const r = simulate(
      v2("period-projection", { kind: "variables", inputs: [{ id: "y", label: "Y", column: "y", dist: { type: "normal", mean: 0, sd: 1 }, range: { min: 0, max: 1 } }], expression: "y", horizon: 6, aggregate: "min", paramUncertainty: "off", dependence: indep, timeSeries: tsSettings(["y"]) }, { trials: 5000 }),
      data,
    );
    expect(r.stats.min).toBeGreaterThanOrEqual(0);
    expect(r.clipped?.y).toBeGreaterThan(0.01);
  });

  it("VariableInput.round draws whole numbers", () => {
    const r = simulate(v2("single-metric", { kind: "variables", inputs: [{ id: "k", label: "K", dist: { type: "normal", mean: 5, sd: 2 }, round: true, range: { min: 0, max: 10 } }], expression: "k", horizon: 3, aggregate: "sum", paramUncertainty: "off", dependence: indep }, { trials: 2000 }), empty);
    expect(Array.from(r.samples).every((x) => Number.isInteger(x))).toBe(true);
  });

  it("bootstrapRows: an input pinned to another shape is drawn from it, not from the rows (PP-2)", () => {
    const data = rowsOf(3, (i) => ({ rev: 100 * (i + 1), cost: 90 * (i + 1) }));
    const inputs: VariableInput[] = [
      { id: "rev", label: "Rev", column: "rev", dist: { type: "empirical", column: "rev" }, range: { min: 0, max: 1 } },
      { id: "cost", label: "Cost", column: "cost", dist: { type: "constant", value: 0 }, fitMode: "manual", range: { min: 0, max: 1 } },
    ];
    const r = simulate(v2("single-metric", { kind: "variables", inputs, expression: "rev - cost", horizon: 1, aggregate: "sum", paramUncertainty: "off", dependence: { method: "bootstrapRows", source: "default" } }, { trials: 2000 }), data);
    expect(new Set(Array.from(r.samples))).toEqual(new Set([100, 200, 300]));
    expect(r.dependenceNote).toMatch(/shape you chose/);
  });
});

describe("simulate v2 — compound lead-time demand (§6, ADR 0005)", () => {
  const input = (id: string, label: string, dist: VariableInput["dist"], column?: string): VariableInput => ({ id, label, dist, ...(column ? { column } : {}), range: { min: 0, max: 100 } });

  it("KAT-6a: D ~ N(50, 10²), L ~ U{10..20} → E[X] = 750 ± 2, sd 162.8 ± 1.5", () => {
    const r = simulate(
      v2("lead-time-demand", compound(input("d", "Daily demand", { type: "normal", mean: 50, sd: 10 }), input("l", "Lead time", { type: "empirical", column: "L", discrete: true }, "L")), { trials: 100_000 }),
      rowsOf(11, (i) => ({ L: 10 + i })),
    );
    expect(Math.abs(r.stats.mean - 750)).toBeLessThan(2);
    expect(Math.abs(r.stats.sd - Math.sqrt(15 * 100 + 2500 * 10))).toBeLessThan(1.5);
    expect(r.sensitivity.map((s) => s.label)).toEqual(["Lead time", "Daily demand"]);
    const sm = r.serviceMetrics!;
    expect(sm.serviceTarget).toBe(0.95);
    expect(sm.cycleServiceLevel).toBeGreaterThanOrEqual(0.95); // no target: stock = the reorder point
    expect(sm.safetyStock).toBeCloseTo(sm.reorderPoint - r.stats.mean, 6);
    expect(sm.safetyStockNormal).toBeCloseTo(1.6448536 * r.stats.sd, 3);
    expect(sm.reorderPointCI[0]).toBeLessThanOrEqual(sm.reorderPoint);
    expect(sm.reorderPointCI[1]).toBeGreaterThanOrEqual(sm.reorderPoint);
  });

  it("KAT-6b: D ≡ 10, L ∈ {5, 15} → X ∈ {50, 150}, P(X > 100) = 0.5, ESC 25 at s = 100, ROP 150, fill rate", () => {
    const r = simulate(
      v2("lead-time-demand", compound(input("d", "D", { type: "constant", value: 10 }), input("l", "L", { type: "empirical", column: "L", discrete: true }, "L"), { orderQuantity: 200 }), { trials: 50_000, target: { value: 100, direction: "above" } }),
      rowsOf(2, (i) => ({ L: i ? 15 : 5 })),
    );
    expect(new Set(Array.from(r.samples))).toEqual(new Set([50, 150]));
    expect(Math.abs(r.probability! - 0.5)).toBeLessThan(4 * Math.sqrt(0.25 / 50_000));
    const sm = r.serviceMetrics!;
    expect(Math.abs(sm.expectedShort - 25)).toBeLessThan(4 * (25 / Math.sqrt(50_000)));
    expect(sm.reorderPoint).toBe(150);
    expect(Math.abs(sm.cycleServiceLevel - 0.5)).toBeLessThan(0.01);
    expect(sm.fillRate!).toBeCloseTo(1 - sm.expectedShort / 200, 10);
  });

  it("KAT-6c: D ~ N(60, 25²), L ≡ 14 → sd 93.5 ± 1 (the v1 product gave 350)", () => {
    const r = simulate(v2("lead-time-demand", compound(input("d", "D", { type: "normal", mean: 60, sd: 25 }), input("l", "L", { type: "constant", value: 14 }))), empty);
    expect(Math.abs(r.stats.sd - 25 * Math.sqrt(14))).toBeLessThan(1);
    expect(r.clipped?.d).toBeGreaterThan(0); // the 0.8% of negative daily draws are clamped at 0 and reported
    expect(r.clipped!.d).toBeLessThan(0.01);
  });

  it("a migrated v1 'demand × lead time' spec runs as the compound sum (LT-1)", () => {
    const v1 = {
      ...v2("lead-time-demand", {
        kind: "variables",
        inputs: [input("demand", "Demand", { type: "normal", mean: 60, sd: 25 }), { ...input("lead_time", "Lead", { type: "constant", value: 14 }), unit: "days" }],
        expression: "demand * lead_time",
        horizon: 1,
        aggregate: "sum",
      }),
      version: 1,
      context: undefined,
    } as unknown as ModelSpec; // a saved v1 spec: simulate migrates it itself
    const r = simulate(v1, empty);
    expect(Math.abs(r.stats.sd - 93.5)).toBeLessThan(1.5);
    expect(r.serviceMetrics).toBeDefined();
  });

  it("block / ar1 / review period on the inventory sample (KAT-6d preview: block P(X > 1200) ∈ [0.07, 0.12])", () => {
    const inv = sampleDataset("inventory_demand.csv");
    const D = input("d", "Daily demand", { type: "empirical", column: "units_demanded" }, "units_demanded");
    const L = input("l", "Lead time", { type: "empirical", column: "lead_time_days", discrete: true }, "lead_time_days");
    const run = (extra: Partial<CompoundModel>) => simulate(v2("lead-time-demand", compound(D, L, { timeColumn: "date", ...extra }), { trials: 10_000, target: { value: 1200, direction: "above" } }), inv);
    const block = run({ dailyMethod: "block" });
    expect(block.probability!).toBeGreaterThanOrEqual(0.07);
    expect(block.probability!).toBeLessThanOrEqual(0.12);
    const ar1 = run({ dailyMethod: "ar1" });
    expect(ar1.stats.mean).toBeGreaterThan(700);
    expect(ar1.stats.mean).toBeLessThan(1000);
    const iid = run({ dailyMethod: "iid" });
    const review = run({ dailyMethod: "iid", reviewPeriod: 7 });
    const dbar = (inv.rows.reduce((s, r) => s + (r.units_demanded as number), 0) / inv.rows.length) * 7;
    expect(Math.abs(review.stats.mean - iid.stats.mean - dbar)).toBeLessThan(4 * Math.hypot(review.stats.se, iid.stats.se));
  });
});

describe("simulate v2 — convergence, intervals, auto-trials (§8.2)", () => {
  it("KAT-8.2: a Bernoulli(0.3) output with N = 10,000 → SE 0.00458 ± 0.0001; N* = 8,068 at p = 0.3", () => {
    const r = simulate(v2("single-metric", { kind: "variables", inputs: [{ id: "u", label: "U", dist: { type: "uniform", min: 0, max: 1 }, range: { min: 0, max: 1 } }], expression: "u", horizon: 1, aggregate: "sum", paramUncertainty: "off", dependence: indep }, { trials: 10_000, target: { value: 0.3, direction: "below" } }), empty);
    expect(Math.abs(r.convergence!.seP! - 0.00458)).toBeLessThan(0.0001);
    expect(trialsNeeded(0.3, 0.01)).toBe(8068);
    expect(trialsNeeded(0.5, 0.01)).toBe(9604);
    expect(r.convergence!.trialsForOnePt).toBe(trialsNeeded(r.probability!, 0.01));
    expect(r.convergence!.converged).toBe(true); // 1.96 × 0.00458 < 0.01
    expect(r.convergence!.extended).toBe(false);
    const [lo, hi] = r.probabilityCI!;
    expect(lo).toBeLessThan(r.probability!);
    expect(hi).toBeGreaterThan(r.probability!);
    expect(hi - lo).toBeCloseTo(2 * 1.96 * r.convergence!.seP!, 3);
    const pc = r.percentileCI!;
    expect(pc.p5[0]).toBeLessThanOrEqual(r.stats.p5);
    expect(pc.p5[1]).toBeGreaterThanOrEqual(r.stats.p5);
    expect(pc.p50[0]).toBeLessThanOrEqual(r.stats.p50);
    expect(pc.p95[1]).toBeGreaterThanOrEqual(r.stats.p95);
    expect(pc.p50[1] - pc.p50[0]).toBeLessThan(0.03); // ≈ 2 × 1.96 × √(0.25/N)
  });

  it("auto-trials extend until the P(target) half-width is ≤ 1 point (capped at 100k)", () => {
    const m: TestModel = { kind: "variables", inputs: [{ id: "u", label: "U", dist: { type: "uniform", min: 0, max: 1 }, range: { min: 0, max: 1 } }], expression: "u", horizon: 1, aggregate: "sum", paramUncertainty: "off", dependence: indep };
    const r = simulate(v2("single-metric", m, { trials: 2000, autoTrials: true, target: { value: 0.5, direction: "above" } }), empty);
    expect(r.convergence!.extended).toBe(true);
    expect(r.trials).toBeGreaterThanOrEqual(9000);
    expect(r.samples.length).toBe(r.trials);
    expect(r.convergence!.converged).toBe(true);
    const fixed = simulate(v2("single-metric", m, { trials: 2000, autoTrials: false, target: { value: 0.5, direction: "above" } }), empty);
    expect(fixed.trials).toBe(2000);
    expect(fixed.convergence!.converged).toBe(false);
  });

  it("migrates v1 specs: truncateAtZero is now a proper truncation (no point mass at 0)", () => {
    // A raw saved-v1 spec (no prep/context/autoTrials, v1 fields only): simulate must migrate it itself.
    const legacy = {
      version: 1,
      template: "period-projection",
      title: "t",
      explanation: "e",
      assumptions: [],
      model: { kind: "variables", inputs: [input("x", { type: "normal", mean: 1, sd: 1, truncateAtZero: true })], expression: "x", horizon: 1, aggregate: "sum", sampling: "independent" },
      output: { label: "out", unit: "number" },
      trials: 50_000,
      seed: 7,
      parameters: [],
    } as unknown as ModelSpec;
    const r = simulate(legacy, empty);
    expect(r.stats.min).toBeGreaterThan(0);
    expect(Math.abs(r.stats.mean - 1.2876)).toBeLessThan(0.006 * 2); // KAT-3.4 through the engine (v1 clamp: 1.0833)
  });
});

describe("simulate v2 — performance on the bundled samples (10k trials each, incl. the stress band)", () => {
  const ms = (f: () => SimulationResult) => {
    f(); // warm the JIT once
    const t0 = performance.now();
    const r = f();
    return { r, t: performance.now() - t0 };
  };
  it("pipeline, project, monthly profit and inventory each run well under 1 s", () => {
    const sp = sampleDataset("sales_pipeline.csv");
    const pe = sampleDataset("project_estimates.csv");
    const mf = sampleDataset("monthly_financials.csv");
    const inv = sampleDataset("inventory_demand.csv");
    const runs = {
      pipeline: () => simulate(v2("weighted-pipeline", { kind: "rows", labelColumn: "deal", amountColumn: "amount", probabilityColumn: "win_probability", threePointShape: "pert", probabilityMultiplier: 1, dependence: { method: "factor", strength: 0.15, source: "default" }, amountNoise: { cv: 0.1, discount: 0, source: "assumed" } }, { trials: 10_000, target: { value: 400_000, direction: "above" } }), sp),
      project: () => simulate(v2("three-point-rollup", { kind: "rows", labelColumn: "task", lowColumn: "optimistic_days", modeColumn: "most_likely_days", highColumn: "pessimistic_days", threePointShape: "pert", probabilityMultiplier: 1, boundsMeaning: "p5-p95", dependence: { method: "factor", strength: 0.3, source: "default" } }, { trials: 10_000 }), pe),
      monthly: () =>
        simulate(
          v2("period-projection", { kind: "variables", inputs: ["revenue", "expenses"].map((c) => ({ id: c, label: c, column: c, dist: { type: "normal" as const, mean: 0, sd: 1 }, range: { min: 0, max: 1 } })), expression: "revenue - expenses", horizon: 12, aggregate: "sum", paramUncertainty: "auto", dependence: indep, timeSeries: tsSettings(["revenue", "expenses"]) }, { trials: 10_000 }),
          mf,
        ),
      inventory: () =>
        simulate(
          v2("lead-time-demand", compound({ id: "d", label: "Daily demand", column: "units_demanded", dist: { type: "lognormal", mean: 49.6, sd: 21 }, range: { min: 0, max: 1 } }, { id: "l", label: "Lead time", column: "lead_time_days", dist: { type: "empirical", column: "lead_time_days", discrete: true }, range: { min: 0, max: 1 } }, { timeColumn: "date", dailyMethod: "block" }), { trials: 10_000, target: { value: 1200, direction: "above" } }),
          inv,
        ),
    };
    for (const [name, f] of Object.entries(runs)) {
      const { r, t } = ms(f);
      expect(t, name).toBeLessThan(1000);
      expect(r.durationMs, name).toBeLessThan(1000);
      expect(r.trials, name).toBe(10_000);
    }
  });
});
