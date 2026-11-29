import { describe, expect, it } from "vitest";
import { accuracy, brier, calibration, clusteredBootstrap, coverage, foldFavourite, gaussianLogScore, logLoss, mae, pitHistogram, rmse, wilson } from "./metrics";

describe("metrics on hand-made inputs", () => {
  const p = [0.9, 0.2, 0.5, 0.7];
  const y = [1, 0, 1, 0];

  it("Brier, log loss, accuracy (0.5 counts half)", () => {
    expect(brier(p, y)).toBeCloseTo((0.01 + 0.04 + 0.25 + 0.49) / 4, 12);
    expect(logLoss(p, y)).toBeCloseTo(-(Math.log(0.9) + Math.log(0.8) + Math.log(0.5) + Math.log(0.3)) / 4, 12);
    expect(accuracy(p, y)).toBeCloseTo((1 + 1 + 0.5 + 0) / 4, 12);
    expect(brier([0.5, 0.5], [1, 0])).toBe(0.25);
    expect(logLoss([0.5], [1])).toBeCloseTo(Math.LN2, 12);
    expect(Number.isFinite(logLoss([0, 1], [1, 0]))).toBe(true); // clipped
  });

  it("MAE and RMSE", () => {
    expect(mae([1, 2, 3], [2, 2, 5])).toBeCloseTo(1, 12);
    expect(rmse([1, 2, 3], [2, 2, 5])).toBeCloseTo(Math.sqrt(5 / 3), 12);
  });

  it("Wilson interval (5 of 10 → 0.2366–0.7634) and the n = 0 case", () => {
    const [lo, hi] = wilson(5, 10);
    expect(lo).toBeCloseTo(0.2366, 4);
    expect(hi).toBeCloseTo(0.7634, 4);
    expect(wilson(0, 0)).toEqual([0, 1]);
  });

  it("calibration bins, ECE and the folded favourite view", () => {
    const c = calibration([0.05, 0.15, 0.15, 0.95, 1.0], [0, 0, 1, 1, 1]);
    expect(c.bins).toHaveLength(10);
    expect(c.bins[0]).toMatchObject({ n: 1, observed: 0 });
    expect(c.bins[1]).toMatchObject({ n: 2, observed: 0.5 });
    expect(c.bins[1].meanP).toBeCloseTo(0.15, 12);
    expect(c.bins[9].n).toBe(2); // 1.0 lands in the top bin
    expect(c.ece).toBeCloseTo((1 / 5) * 0.05 + (2 / 5) * 0.35 + (2 / 5) * 0.025, 12);
    const f = foldFavourite([0.2, 0.8], [0, 1]);
    expect(f).toEqual({ p: [0.8, 0.8], y: [1, 1] });
  });

  it("PIT histogram, coverage and Gaussian log score", () => {
    expect(pitHistogram([0, 0], [1, 1], [0.01, -3])).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
    expect(coverage([0, 0, 0], [1, 1, 1], [0.5, 1, 2], 1)).toBeCloseTo(2 / 3, 12);
    expect(gaussianLogScore([0], [1], [0])).toBeCloseTo(0.5 * Math.log(2 * Math.PI), 12);
  });

  it("round-clustered bootstrap is seeded and brackets the mean", () => {
    const d = [1, 2, 3, 4, 5, 6, -1, 0];
    const cl = ["a", "a", "b", "b", "c", "c", "d", "d"];
    const a = clusteredBootstrap(d, cl, { reps: 500, seed: 1 });
    expect(a).toEqual(clusteredBootstrap(d, cl, { reps: 500, seed: 1 }));
    expect(a.mean).toBeCloseTo(2.5, 12);
    expect(a.lo).toBeLessThanOrEqual(a.mean);
    expect(a.hi).toBeGreaterThanOrEqual(a.mean);
    const z = clusteredBootstrap([0, 0, 0], ["a", "b", "c"], { reps: 50 });
    expect([z.lo, z.hi]).toEqual([0, 0]);
  });
});
