import { describe, expect, it } from "vitest";
import type { Distribution, LegacyDistribution, ModelSpec } from "./types";
import { migrateSpec } from "./migrate";
import { createRng } from "./rng";
import {
  cdf,
  distributionMean,
  type EmpiricalSource,
  lognormalParams,
  normCdf,
  normQuantile,
  quantile,
  quantileFunction,
  sampleDistribution,
  samplePert,
  sampleTriangular,
  sampleTruncatedNormal,
  studentTQuantile,
} from "./distributions";

const N = 50_000;

function draw(d: Distribution, seed = 123, empirical?: EmpiricalSource): number[] {
  const rng = createRng(seed);
  const out: number[] = [];
  for (let i = 0; i < N; i++) out.push(sampleDistribution(d, rng, empirical));
  return out;
}

function meanVar(xs: number[]): { mean: number; variance: number } {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const variance = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1);
  return { mean, variance };
}

function expectMoments(xs: number[], mean: number, variance: number) {
  const m = meanVar(xs);
  const sd = Math.sqrt(variance);
  // mean within 4 standard errors, variance within 5% relative
  expect(Math.abs(m.mean - mean)).toBeLessThan((4 * sd) / Math.sqrt(xs.length) + 1e-12);
  expect(Math.abs(m.variance - variance) / variance).toBeLessThan(0.05);
}

describe("samplers (50k draws)", () => {
  it("normal", () => expectMoments(draw({ type: "normal", mean: 10, sd: 3 }), 10, 9));

  it("normal truncated at 0 never goes negative and matches the truncated-normal moments", () => {
    const d: Distribution = { type: "normal", mean: 1, sd: 2, truncate: { lower: 0 } };
    const a = -0.5; // (0 − μ)/σ
    const phi = Math.exp(-0.5 * a * a) / Math.sqrt(2 * Math.PI);
    const lam = phi / (1 - normCdf(a));
    const xs = draw(d);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expectMoments(xs, 1 + 2 * lam, 4 * (1 + a * lam - lam * lam));
    expect(distributionMean(d)!).toBeCloseTo(1 + 2 * lam, 10);
  });

  it("lognormal matches its arithmetic mean/sd", () => {
    const xs = draw({ type: "lognormal", mean: 100, sd: 40 });
    expect(Math.min(...xs)).toBeGreaterThan(0);
    expectMoments(xs, 100, 1600);
  });

  it("lognormal parameters follow σ² = ln(1+s²/m²), μ = ln m − σ²/2", () => {
    const { mu, sigma } = lognormalParams(100, 40);
    expect(sigma ** 2).toBeCloseTo(Math.log(1 + 0.16), 10);
    expect(mu).toBeCloseTo(Math.log(100) - Math.log(1.16) / 2, 10);
  });

  it("lognormal with mean <= 0 falls back to normal", () => {
    const xs = draw({ type: "lognormal", mean: -5, sd: 2 });
    expectMoments(xs, -5, 4);
  });

  it("triangular", () => {
    const [a, m, b] = [2, 5, 14];
    const xs = draw({ type: "triangular", min: a, mode: m, max: b });
    const variance = (a * a + b * b + m * m - a * b - a * m - b * m) / 18;
    expectMoments(xs, (a + m + b) / 3, variance);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(a);
    expect(Math.max(...xs)).toBeLessThanOrEqual(b);
  });

  it("PERT", () => {
    const [a, m, b] = [10, 20, 60];
    const xs = draw({ type: "pert", min: a, mode: m, max: b });
    const alpha = 1 + (4 * (m - a)) / (b - a);
    const beta = 1 + (4 * (b - m)) / (b - a);
    const mean = a + ((b - a) * alpha) / (alpha + beta);
    const variance = ((b - a) ** 2 * alpha * beta) / ((alpha + beta) ** 2 * (alpha + beta + 1));
    expect(mean).toBeCloseTo((a + 4 * m + b) / 6, 10);
    expectMoments(xs, mean, variance);
  });

  it("uniform", () => expectMoments(draw({ type: "uniform", min: -3, max: 7 }), 2, 100 / 12));

  it("constant and empirical", () => {
    expect(draw({ type: "constant", value: 4 }).every((x) => x === 4)).toBe(true);
    const pool = [1, 2, 3];
    const xs = draw({ type: "empirical", column: "c" }, 1, () => pool);
    expect(new Set(xs)).toEqual(new Set(pool));
    expect(() => sampleDistribution({ type: "empirical", column: "c" }, createRng(1))).toThrow(/c/);
  });

  it("sanitises three-point parameters", () => {
    const rng = createRng(5);
    for (let i = 0; i < 1000; i++) {
      const t = sampleTriangular(10, 50, 0, rng); // swapped, mode clamped to 10
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThanOrEqual(10);
      const p = samplePert(8, -1, 2, rng);
      expect(p).toBeGreaterThanOrEqual(2);
      expect(p).toBeLessThanOrEqual(8);
    }
    expect(samplePert(3, 3, 3, rng)).toBe(3);
    expect(sampleTriangular(3, 9, 3, rng)).toBe(3);
  });

  it("same seed → identical samples", () => {
    const d: Distribution = { type: "pert", min: 1, mode: 2, max: 9 };
    expect(draw(d, 99).slice(0, 200)).toEqual(draw(d, 99).slice(0, 200));
    expect(draw(d, 99).slice(0, 20)).not.toEqual(draw(d, 100).slice(0, 20));
  });

  it("distributionMean", () => {
    expect(distributionMean({ type: "pert", min: 0, mode: 3, max: 6 })).toBe(3);
    expect(distributionMean({ type: "triangular", min: 0, mode: 3, max: 9 })).toBe(4);
    expect(distributionMean({ type: "uniform", min: 2, max: 4 })).toBe(3);
    expect(distributionMean({ type: "empirical", column: "x" })).toBeNull();
    expect(distributionMean({ type: "normal", mean: 5, sd: 1 })).toBe(5);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// v2: accuracy of the normal functions, truncation, new families, inverse CDFs (robust-modeling.md §3.4, §5.2)
// ---------------------------------------------------------------------------------------------------------------------

describe("normCdf / normQuantile accuracy", () => {
  it("normCdf matches reference values (mpmath; relative 1e-12 in the lower tail)", () => {
    const ref: [number, number][] = [
      [0, 0.5],
      [1, 0.8413447460685429],
      [-1.96, 0.024997895148220435],
      [-3, 0.0013498980316300946],
      [-5, 2.866515718791939e-7],
      [-2.5, 0.00620966532577613],
      [-10, 7.619853024160527e-24],
      [-30, 4.90671392714819e-198],
    ];
    for (const [z, p] of ref) expect(Math.abs(normCdf(z) - p) / p).toBeLessThan(1e-12);
  });

  it("normQuantile is the inverse (Acklam + Halley)", () => {
    expect(normQuantile(0.975)).toBeCloseTo(1.959963984540054, 12);
    expect(normQuantile(0.5)).toBe(0);
    expect(normQuantile(1e-10)).toBeCloseTo(-6.361340902404056, 9);
    expect(normQuantile(0)).toBe(-Infinity);
    expect(normQuantile(1)).toBe(Infinity);
    for (const p of [1e-12, 1e-6, 0.01, 0.3, 0.7, 0.99, 1 - 1e-9]) {
      const z = normQuantile(p);
      const back = p < 0.5 ? normCdf(z) : 1 - normCdf(-z);
      expect(Math.abs(back - p) / Math.min(p, 1 - p)).toBeLessThan(1e-9);
    }
  });

  it("studentTQuantile matches reference t tables", () => {
    expect(studentTQuantile(0.975, 4)).toBeCloseTo(2.7764451051977934, 9);
    expect(studentTQuantile(0.95, 2)).toBeCloseTo(2.9199855803537242, 9);
    expect(studentTQuantile(0.05, 9)).toBeCloseTo(-1.8331129326562376, 9);
    expect(studentTQuantile(0.6, 30)).toBeCloseTo(0.2556053649519128, 9);
  });
});

describe("truncated normal (§3.4)", () => {
  it("KAT-3.4: N(1,1) truncated at 0 has mean 1 + φ(1)/Φ(1) = 1.2876 ± 0.006 over 50k draws, no zeros", () => {
    const rng = createRng(34);
    let s = 0;
    let min = Infinity;
    for (let i = 0; i < N; i++) {
      const x = sampleTruncatedNormal(1, 1, { lower: 0 }, rng);
      s += x;
      if (x < min) min = x;
    }
    // The spec's ± 0.006 is ≈ 1.7 SE at 50k draws (sd ≈ 0.78); it holds on every seed tried (1–5, 34) but is tighter
    // than the 4-SE rule, so the exact analytic mean is checked as well.
    expect(Math.abs(s / N - 1.2876)).toBeLessThan(0.006);
    expect(min).toBeGreaterThan(0);
    expect(distributionMean({ type: "normal", mean: 1, sd: 1, truncate: { lower: 0 } })).toBeCloseTo(1.28760, 4);
  });

  it("two-sided and far-tail windows stay inside and match the analytic mean", () => {
    const d: Distribution = { type: "normal", mean: 0, sd: 1, truncate: { lower: 6, upper: 7 } };
    const xs = draw(d, 7);
    expect(Math.min(...xs)).toBeGreaterThan(6);
    expect(Math.max(...xs)).toBeLessThan(7);
    const m = distributionMean(d)!;
    expect(m).toBeGreaterThan(6.1);
    expectMoments(xs, m, meanVar(xs).variance); // mean within 4 SE of the analytic truncated mean
    const sym = draw({ type: "normal", mean: 10, sd: 2, truncate: { lower: 8, upper: 12 } }, 8);
    const v = 4 * (1 - (2 * 1 * normPdfLocal(1)) / (normCdf(1) - normCdf(-1))); // Var of N(0,1) on [-1,1], scaled by σ²
    expectMoments(sym, 10, v);
  });

  it("sd 0 degenerates to the clamped mean", () => {
    expect(sampleTruncatedNormal(-3, 0, { lower: 0 }, createRng(1))).toBe(0);
  });
});

function normPdfLocal(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

describe("new samplers (50k draws: mean within 4 SE, variance within 5%)", () => {
  it("gamma(k, θ)", () => {
    expectMoments(draw({ type: "gamma", shape: 2, scale: 10 }), 20, 200);
    expectMoments(draw({ type: "gamma", shape: 0.6, scale: 3 }, 9), 1.8, 0.6 * 9);
  });

  it("gamma truncated matches its analytic truncated mean and never leaves the window", () => {
    const d: Distribution = { type: "gamma", shape: 2, scale: 10, truncate: { lower: 5, upper: 40 } };
    const xs = draw(d, 11);
    expect(Math.min(...xs)).toBeGreaterThan(5);
    expect(Math.max(...xs)).toBeLessThan(40);
    expectMoments(xs, distributionMean(d)!, meanVar(xs).variance);
  });

  it("studentT (location–scale)", () => {
    const df = 8;
    expectMoments(draw({ type: "studentT", mean: 3, scale: 2, df }), 3, (4 * df) / (df - 2));
  });

  it("studentT on the log scale, truncated, matches the quadrature mean", () => {
    const d: Distribution = { type: "studentT", mean: Math.log(50), scale: 0.3, df: 6, logScale: true, truncate: { upper: 400 } };
    const xs = draw(d, 12);
    expect(Math.min(...xs)).toBeGreaterThan(0);
    expect(Math.max(...xs)).toBeLessThanOrEqual(400);
    expectMoments(xs, distributionMean(d)!, meanVar(xs).variance);
    expect(distributionMean({ ...d, truncate: undefined })).toBeNull(); // E[e^T] = ∞
  });

  it("lognormal truncated matches its analytic truncated mean", () => {
    const d: Distribution = { type: "lognormal", mean: 100, sd: 60, truncate: { lower: 50, upper: 200 } };
    const xs = draw(d, 13);
    expect(Math.min(...xs)).toBeGreaterThan(50);
    expect(Math.max(...xs)).toBeLessThan(200);
    expectMoments(xs, distributionMean(d)!, meanVar(xs).variance);
  });

  const data = Float64Array.from([3, 5, 5, 6, 8, 9, 12, 13, 13, 14, 15, 18, 21, 22, 30, 41]);
  const src: EmpiricalSource = () => data;
  const n = data.length;
  const mean = data.reduce((a, b) => a + b, 0) / n;
  const popVar = data.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const s2 = (popVar * n) / (n - 1);

  it("discrete empirical: exactly the observed values with the population mean and variance", () => {
    const xs = draw({ type: "empirical", column: "x", discrete: true, smooth: true }, 14, src);
    expect(xs.every((x) => data.includes(x))).toBe(true);
    expectMoments(xs, mean, popVar);
  });

  it("truncated empirical resamples only the values inside the bounds", () => {
    const xs = draw({ type: "empirical", column: "x", truncate: { lower: 6, upper: 21 } }, 15, src);
    expect(Math.min(...xs)).toBe(6);
    expect(Math.max(...xs)).toBe(21);
  });

  it("smoothed empirical (shrunk Silverman KDE) keeps the mean and the variance ≈ s²", () => {
    // Var = (popVar + h²)/(1 + h²/s²) — exactly s² up to the (n−1)/n factor
    const sorted = [...data];
    const q = (p: number) => {
      const pos = (n - 1) * p;
      const lo = Math.floor(pos);
      return sorted[lo] + (sorted[Math.min(n - 1, lo + 1)] - sorted[lo]) * (pos - lo);
    };
    const h = 0.9 * Math.min(Math.sqrt(s2), (q(0.75) - q(0.25)) / 1.34) * Math.pow(n, -0.2);
    const v = (popVar + h * h) / (1 + (h * h) / s2);
    const xs = draw({ type: "empirical", column: "x", smooth: true }, 16, src);
    expect(new Set(xs.slice(0, 100)).size).toBe(100); // continuous
    expectMoments(xs, mean, v);
  });

  it("smoothed empirical reflects at a lower bound of 0", () => {
    const small = Float64Array.from([0.1, 0.2, 0.4, 0.5, 0.9, 1.5, 2.2, 3.0, 0.05, 0.3].sort((a, b) => a - b));
    const xs = draw({ type: "empirical", column: "x", smooth: true, truncate: { lower: 0 } }, 17, () => small);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
  });
});

describe("KAT-5.2c: quantile(cdf(x)) = x within 1e-6 for every family", () => {
  const data = Float64Array.from([2, 3, 3, 4, 7, 8, 8, 8, 11, 15, 16, 19, 25, 31, 40, 52, 60, 75, 90, 140]);
  const src: EmpiricalSource = () => data;
  const families: [string, Distribution][] = [
    ["normal", { type: "normal", mean: 10, sd: 3 }],
    ["normal truncated [0, ∞)", { type: "normal", mean: 1, sd: 2, truncate: { lower: 0 } }],
    ["normal right tail [5, 9]σ", { type: "normal", mean: 0, sd: 1, truncate: { lower: 5, upper: 9 } }],
    ["lognormal", { type: "lognormal", mean: 100, sd: 40 }],
    ["lognormal truncated", { type: "lognormal", mean: 100, sd: 80, truncate: { lower: 20, upper: 300 } }],
    ["gamma k=0.5", { type: "gamma", shape: 0.5, scale: 4 }],
    ["gamma k=2", { type: "gamma", shape: 2, scale: 10 }],
    ["gamma k=80", { type: "gamma", shape: 80, scale: 0.5 }],
    ["gamma truncated", { type: "gamma", shape: 3, scale: 2, truncate: { lower: 1, upper: 15 } }],
    ["studentT df=2", { type: "studentT", mean: 5, scale: 2, df: 2 }],
    ["studentT df=4.5", { type: "studentT", mean: -1, scale: 0.5, df: 4.5 }],
    ["studentT df=40", { type: "studentT", mean: 0, scale: 1, df: 40 }],
    ["studentT log, truncated", { type: "studentT", mean: 3, scale: 0.4, df: 4, logScale: true, truncate: { lower: 5, upper: 200 } }],
    ["triangular", { type: "triangular", min: 2, mode: 5, max: 14 }],
    ["pert", { type: "pert", min: 10, mode: 20, max: 60 }],
    ["pert skewed", { type: "pert", min: 0, mode: 0.5, max: 100 }],
    ["uniform", { type: "uniform", min: -3, max: 7 }],
    ["empirical smoothed", { type: "empirical", column: "x", smooth: true }],
    ["empirical smoothed, reflected at 0", { type: "empirical", column: "x", smooth: true, truncate: { lower: 0 } }],
  ];
  const us = [0.001, 0.01, 0.05, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9, 0.95, 0.99, 0.999];

  for (const [name, d] of families)
    it(name, () => {
      for (const u of us) {
        const x = quantile(d, u, src);
        expect(Number.isFinite(x)).toBe(true);
        const back = quantile(d, cdf(d, x, src), src);
        expect(Math.abs(back - x)).toBeLessThanOrEqual(1e-6 * Math.max(1, Math.abs(x)));
        expect(Math.abs(cdf(d, x, src) - u)).toBeLessThan(1e-8);
      }
    });

  it("empirical (plain and discrete): the inverse ECDF returns every observed value", () => {
    for (const d of [
      { type: "empirical", column: "x" },
      { type: "empirical", column: "x", discrete: true },
      { type: "empirical", column: "x", truncate: { lower: 4, upper: 60 } },
    ] as Distribution[])
      for (const x of data) {
        if (d.type === "empirical" && d.truncate && (x < 4 || x > 60)) continue;
        expect(quantile(d, cdf(d, x, src), src)).toBe(x);
      }
    expect(quantile({ type: "empirical", column: "x" }, 0, src)).toBe(2);
    expect(quantile({ type: "empirical", column: "x" }, 1, src)).toBe(140);
  });

  it("constant", () => {
    const d: Distribution = { type: "constant", value: 4 };
    expect(cdf(d, 3.9)).toBe(0);
    expect(cdf(d, 4)).toBe(1);
    expect(quantile(d, 0.3)).toBe(4);
  });

  it("quantileFunction tables iterative inverses to < 1e-4 of the range", () => {
    for (const d of [
      { type: "gamma", shape: 2, scale: 10 },
      { type: "pert", min: 10, mode: 20, max: 60 },
      { type: "studentT", mean: 0, scale: 1, df: 3 },
    ] as Distribution[]) {
      const q = quantileFunction(d);
      const range = quantile(d, 0.999) - quantile(d, 0.001);
      for (let u = 0.0005; u < 1; u += 0.0123) expect(Math.abs(q(u) - quantile(d, u))).toBeLessThan(1e-4 * range);
    }
  });

  it("a v1 normal with truncateAtZero is a proper truncation once migrated (no atom at 0)", () => {
    const v1: LegacyDistribution = { type: "normal", mean: 1, sd: 2, truncateAtZero: true };
    const canon = migrateSpec({
      version: 1,
      template: "single-metric",
      title: "",
      explanation: "",
      assumptions: [],
      model: { kind: "variables", inputs: [{ id: "x", label: "X", dist: v1, range: { min: 0, max: 5 } }], expression: "x", horizon: 1, aggregate: "sum" },
      output: { label: "", unit: "number" },
      trials: 1,
      seed: 1,
      parameters: [],
    } as unknown as ModelSpec);
    if (canon.model.kind !== "variables") throw new Error("expected variables");
    const d = canon.model.inputs[0].dist;
    expect(d).toEqual({ type: "normal", mean: 1, sd: 2, truncate: { lower: 0 } });
    expect(cdf(d, 0)).toBe(0);
    expect(cdf(d, 1)).toBeCloseTo((normCdf(0) - normCdf(-0.5)) / (1 - normCdf(-0.5)), 12);
    expect(quantile(d, 0.1)).toBeGreaterThan(0);
  });
});
