import { describe, expect, it } from "vitest";
import { createRng } from "./rng";
import { fitDistribution, niceCeil, suggestRange } from "./fit";

const gen = (n: number, f: (r: ReturnType<typeof createRng>) => number, seed = 3) => {
  const r = createRng(seed);
  return Array.from({ length: n }, () => f(r));
};

describe("fitDistribution", () => {
  it("uses a constant when data is empty or flat", () => {
    expect(fitDistribution([]).dist).toEqual({ type: "constant", value: 0 });
    expect(fitDistribution([5, 5, 5]).dist).toEqual({ type: "constant", value: 5 });
  });

  it("uses triangular(min, median, max) for n < 8", () => {
    expect(fitDistribution([1, 4, 2, 10, 3]).dist).toEqual({ type: "triangular", min: 1, mode: 3, max: 10 });
  });

  it("uses lognormal for positive right-skewed data", () => {
    const xs = gen(200, (r) => Math.exp(1 + 0.8 * r.normal()));
    const f = fitDistribution(xs, "revenue");
    expect(f.dist.type).toBe("lognormal");
    expect(f.reason).toMatch(/revenue/);
  });

  it("uses empirical for irregular (bimodal) data with n >= 30", () => {
    const xs = gen(200, (r) => (r.next() < 0.5 ? -10 : 10) + 0.5 * r.normal());
    expect(fitDistribution(xs, "x").dist).toEqual({ type: "empirical", column: "x" });
    expect(fitDistribution(xs).dist.type).toBe("normal"); // no column → cannot bootstrap
  });

  it("uses a normal (truncated at 0 if non-negative) for symmetric data", () => {
    const xs = gen(200, (r) => 100 + 10 * r.normal());
    const f = fitDistribution(xs);
    expect(f.dist.type).toBe("normal");
    if (f.dist.type === "normal") {
      expect(f.dist.mean).toBeCloseTo(100, -1);
      expect(f.dist.truncateAtZero).toBe(true);
    }
    const ys = gen(200, (r) => 10 * r.normal());
    const g = fitDistribution(ys);
    expect(g.dist.type === "normal" && g.dist.truncateAtZero).toBeFalsy();
  });

  it("ignores non-finite values", () => {
    expect(fitDistribution([NaN, 2, Infinity, 2]).dist).toEqual({ type: "constant", value: 2 });
  });
});

describe("suggestRange / niceCeil", () => {
  it("rounds up to nice numbers", () => {
    expect(niceCeil(1)).toBe(1);
    expect(niceCeil(1.2)).toBe(2);
    expect(niceCeil(2.2)).toBe(2.5);
    expect(niceCeil(3)).toBe(5);
    expect(niceCeil(730)).toBe(1000);
    expect(niceCeil(0.031)).toBe(0.05);
  });

  it("spans 0 → ~2× max for positive data", () => {
    expect(suggestRange([120, 340, 500])).toEqual({ min: 0, max: 1000 });
  });

  it("extends below zero for negative data", () => {
    expect(suggestRange([-30, 40])).toEqual({ min: -100, max: 100 });
    expect(suggestRange([-5, -1])).toEqual({ min: -10, max: 0 });
  });

  it("always returns min < max", () => {
    expect(suggestRange([])).toEqual({ min: 0, max: 1 });
    expect(suggestRange([0, 0])).toEqual({ min: 0, max: 1 });
  });
});
