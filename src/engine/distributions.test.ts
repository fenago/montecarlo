import { describe, expect, it } from "vitest";
import type { Distribution } from "./types";
import { createRng } from "./rng";
import { distributionMean, lognormalParams, sampleDistribution, samplePert, sampleTriangular } from "./distributions";

const N = 50_000;

function draw(d: Distribution, seed = 123, empirical?: (c: string) => number): number[] {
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

  it("normal truncateAtZero never goes negative and matches E[max(0,X)]", () => {
    const d: Distribution = { type: "normal", mean: 1, sd: 2, truncateAtZero: true };
    const xs = draw(d);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(meanVar(xs).mean).toBeCloseTo(distributionMean(d)!, 1);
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
    const rng = createRng(1);
    const xs = draw({ type: "empirical", column: "c" }, 1, () => pool[Math.floor(rng.next() * pool.length)]);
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
