import { describe, expect, it } from "vitest";
import type { Dataset, ModelDef, ModelSpec, VariableInput } from "./types";
import { SPEC_VERSION } from "./types";
import { simulate, spearman, summarize } from "./simulate";

function spec(model: ModelDef, extra: Partial<ModelSpec> = {}): ModelSpec {
  return {
    version: SPEC_VERSION,
    template: model.kind === "rows" ? "uncertain-amount-rollup" : "period-projection",
    title: "t",
    explanation: "e",
    assumptions: [],
    model,
    output: { label: "out", unit: "number" },
    trials: 50_000,
    seed: 7,
    parameters: [],
    ...extra,
  };
}

function ds(rows: Record<string, string | number | null>[]): Dataset {
  return { name: "d", columns: Object.keys(rows[0] ?? {}), rows, warnings: [] };
}

const empty = ds([{}]);

const input = (id: string, dist: VariableInput["dist"], column?: string): VariableInput => ({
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
    const m: ModelDef = { kind: "rows", amountColumn: "v", probabilityColumn: "p", threePointShape: "pert", amountCv: 0.1, probabilityMultiplier: 1 };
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
    const m: ModelDef = {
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
    const m: ModelDef = { kind: "variables", inputs: [input("z", { type: "normal", mean: 5, sd: 1 })], expression: "z", horizon: 1, aggregate: "sum", sampling: "independent" };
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
    const m: ModelDef = { kind: "variables", inputs: [input("a", { type: "constant", value: 1 })], expression: "a + q", horizon: 1, aggregate: "sum", sampling: "independent" };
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
