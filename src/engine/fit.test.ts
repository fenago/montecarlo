import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createRng } from "./rng";
import { andersonDarling, createParamSampler, fitDistribution, fitInput, niceCeil, sampleIndexByWeight, suggestRange } from "./fit";
import { cdf, normCdf, normQuantile, quantile, sampleDistribution } from "./distributions";
import type { DistributionV2 } from "./types";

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

// =====================================================================================================================
// v2 fitInput (robust-modeling.md §3)
// =====================================================================================================================

function sampleColumn(file: string, column: string): number[] {
  const [head, ...rows] = readFileSync(new URL(`../../public/samples/${file}`, import.meta.url), "utf8").trim().split(/\r?\n/);
  const k = head.split(",").indexOf(column);
  return rows.map((r) => Number(r.split(",")[k]));
}
const sortedSource = (xs: number[]) => {
  const sorted = Float64Array.from(xs).sort();
  return () => sorted;
};

describe("fitInput: small and degenerate samples", () => {
  it("n < 3 → no fit, ask for a range", () => {
    const f = fitInput([4, 9], { id: "x", label: "Cost", column: "cost" });
    expect(f.dist).toBeUndefined();
    expect(f.source).toBe("assumed");
    expect(f.chosenBecause).toMatch(/low, most likely and high/);
    expect(f.gof.verdict).toBe("untested");
  });

  it("all values equal → constant", () => {
    const f = fitInput([5, 5, 5, 5], { id: "x", label: "x" });
    expect(f.dist).toEqual({ type: "constant", value: 5 });
    expect(f.source).toBe("fixed");
  });

  it("n 3–7 → Student-t predictive x̄ + s√(1+1/n)·T_{n−1}, parameter uncertainty built in", () => {
    const xs = [-1.2, 0.4, 2.0, -0.3, 0.9];
    const f = fitInput(xs, { id: "x", label: "x" });
    const mean = xs.reduce((a, b) => a + b, 0) / 5;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / 4);
    expect(f.dist).toEqual({ type: "studentT", mean, scale: sd * Math.sqrt(1.2), df: 4 });
    expect(f.paramUncertainty).toBe(true);
    expect(f.gof.verdict).toBe("untested");
  });

  it("small positive right-skewed data → Student-t on the log scale with a finite-mean cap", () => {
    const f = fitInput([12, 15, 18, 25, 90], { id: "x", label: "x" });
    expect(f.dist?.type).toBe("studentT");
    if (f.dist?.type !== "studentT") return;
    expect(f.dist.logScale).toBe(true);
    expect(f.dist.truncate?.upper).toBeGreaterThan(90);
    expect(quantile(f.dist, 0.001)).toBeGreaterThan(0);
  });

  it("small non-negative symmetric data → Student-t truncated at 0", () => {
    const f = fitInput([1, 5, 3, 4, 2, 3], { id: "x", label: "x" });
    expect(f.dist?.type === "studentT" && f.dist.truncate?.lower).toBe(0);
  });

  it("KAT-3.5: n = 5 from N(0,1), the 90% predictive interval covers a fresh draw 90 ± 0.6% (40,000 replications)", () => {
    const rng = createRng(35);
    const reps = 40_000;
    let hits = 0;
    for (let r = 0; r < reps; r++) {
      const xs = [rng.normal(), rng.normal(), rng.normal(), rng.normal(), rng.normal()];
      const f = fitInput(xs, { id: "x", label: "x", nonNegative: false });
      const d = f.dist!;
      const y = rng.normal();
      if (y >= quantile(d, 0.05) && y <= quantile(d, 0.95)) hits++;
    }
    expect(Math.abs(hits / reps - 0.9)).toBeLessThan(0.006);
  });
});

describe("fitInput: discrete columns (§3.2)", () => {
  it("KAT-3.2: lead_time_days → empirical discrete; P(L < 12) = 0, P(L ≥ 20) = 7/120 ± MC tolerance", () => {
    const L = sampleColumn("inventory_demand.csv", "lead_time_days");
    const f = fitInput(L, { id: "lead", label: "Lead time", column: "lead_time_days" });
    expect(f.dist).toEqual({ type: "empirical", column: "lead_time_days", discrete: true });
    const src = sortedSource(L);
    expect(cdf(f.dist!, 11.999, src)).toBe(0);
    const rng = createRng(32);
    const N = 50_000;
    let ge20 = 0;
    let below12 = 0;
    for (let i = 0; i < N; i++) {
      const x = sampleDistribution(f.dist!, rng, src);
      if (x >= 20) ge20++;
      if (x < 12) below12++;
    }
    const p = 7 / 120;
    expect(below12).toBe(0);
    expect(Math.abs(ge20 / N - p)).toBeLessThan(4 * Math.sqrt((p * (1 - p)) / N));
  });

  it("discrete with n < 30 → parametric fit, and the reason says draws are rounded", () => {
    const f = fitInput([3, 4, 4, 5, 5, 5, 6, 6, 7, 8, 4, 5], { id: "x", label: "Tickets" });
    expect(f.dist?.type).not.toBe("empirical");
    expect(f.chosenBecause).toMatch(/rounded to whole numbers/);
    expect(f.paramUncertainty).toBe(true); // n < 30 → auto is on
    expect(f.round).toBe(true); // contract §7.1: the proposer copies it to VariableInput.round
  });

  it("FitReport.round only for discrete parametric fits", () => {
    expect(fitInput([3, 4, 5, 6, 4], { id: "x", label: "Tickets" }).round).toBe(true); // small-n Student-t, discrete
    expect(fitInput([1.5, 2.25, 3.1, 4.7, 2.2, 3.3, 5.1, 2.8, 3.9, 4.4], { id: "x", label: "Hours" }).round).toBeUndefined();
    const lead = Array.from({ length: 40 }, (_, i) => 10 + (i % 7));
    const e = fitInput(lead, { id: "l", label: "Lead", column: "lead" });
    expect(e.dist?.type).toBe("empirical"); // discrete n ≥ 30 replays the values: nothing to round
    expect(e.round).toBeUndefined();
  });
});

describe("fitInput: AICc selection and GOF (§3.3)", () => {
  it("KAT-3.3e: units_demanded → lognormal; AICc lognormal < gamma < normal = 1075.6 / 1084.3 / 1119.8", () => {
    const D = sampleColumn("inventory_demand.csv", "units_demanded");
    const f = fitInput(D, { id: "demand", label: "Daily demand", column: "units_demanded" });
    expect(f.dist?.type).toBe("lognormal");
    expect(f.aicc!.lognormal).toBeCloseTo(1075.6, 1);
    expect(f.aicc!.gamma).toBeCloseTo(1084.3, 1);
    expect(f.aicc!.normal).toBeCloseTo(1119.8, 1);
    expect(f.gof.verdict).toBe("good");
    expect(f.chosenBecause).toMatch(/units_demanded.*right-skewed.*lognormal/);
    expect(f.alternatives.map((a) => a.dist.type)).toEqual(["gamma", "pert"]);
    expect(f.paramUncertainty).toBe(false); // n = 120, auto
  });

  it("KAT-3.3d: A² for x = Φ⁻¹((i − 0.5)/20) against N(0,1), known parameters = 0.0440642642105924 (mpmath reference)", () => {
    const x = Array.from({ length: 20 }, (_, i) => normQuantile((i + 0.5) / 20));
    expect(andersonDarling(x, normCdf)).toBeCloseTo(0.0440642642105924, 10);
  });

  // KAT-3.3a–c use 300 replications (build-plan rule: ≤ 300) instead of the spec's 400; thresholds unchanged.
  const selectionRate = (gen: (r: ReturnType<typeof createRng>) => number, family: string, seed: number) => {
    const rng = createRng(seed);
    let hits = 0;
    const reps = 300;
    for (let r = 0; r < reps; r++) {
      const xs = Array.from({ length: 100 }, () => gen(rng));
      if (fitInput(xs, { id: "x", label: "x", column: "x", seed: r + 1 }).dist?.type === family) hits++;
    }
    return hits / reps;
  };
  it("KAT-3.3a: lognormal(3, 0.3), n = 100 → lognormal chosen ≥ 65%", () => {
    expect(selectionRate((r) => Math.exp(3 + 0.3 * r.normal()), "lognormal", 331)).toBeGreaterThanOrEqual(0.65);
  });
  it("KAT-3.3b: gamma(2, 10), n = 100 → gamma chosen ≥ 85%", () => {
    const g: DistributionV2 = { type: "gamma", shape: 2, scale: 10 };
    expect(selectionRate((r) => sampleDistribution(g, r), "gamma", 332)).toBeGreaterThanOrEqual(0.85);
  });
  it("KAT-3.3c: normal(100, 20), n = 100 → normal chosen ≥ 70%", () => {
    expect(selectionRate((r) => 100 + 20 * r.normal(), "normal", 333)).toBeGreaterThanOrEqual(0.7);
  });

  it("normal is ruled out for a non-negative column when P(X < 0) > 2% (audit FIT-5)", () => {
    const rng = createRng(8);
    const xs = Array.from({ length: 60 }, () => Math.abs(2 + 3 * rng.normal()));
    const f = fitInput(xs, { id: "x", label: "x", column: "x", nonNegative: true });
    expect(f.dist?.type).not.toBe("normal");
    expect(f.aicc!.normal).toBeDefined(); // still reported
  });

  it("a normal on non-negative data is properly truncated at 0 (not clamped)", () => {
    const rng = createRng(9);
    const xs = Array.from({ length: 80 }, () => 100 + 10 * rng.normal());
    const f = fitInput(xs, { id: "x", label: "x", column: "x" });
    expect(f.dist).toMatchObject({ type: "normal", truncate: { lower: 0 } });
    expect(f.dist && "truncateAtZero" in f.dist).toBe(false);
  });

  it("bimodal data with n ≥ 30 → smoothed empirical, best curve listed as the alternative", () => {
    const rng = createRng(10);
    const xs = Array.from({ length: 200 }, () => (rng.next() < 0.5 ? 20 : 60) + 3 * rng.normal());
    const f = fitInput(xs, { id: "x", label: "x", column: "x" });
    expect(f.dist).toEqual({ type: "empirical", column: "x", smooth: true, truncate: { lower: 0 } });
    expect(f.chosenBecause).toMatch(/more than one peak/);
    expect(f.alternatives.length).toBeGreaterThan(0);
  });

  it("a poor fit with n < 30 keeps the best curve and warns", () => {
    const xs = [1, 1.1, 1.2, 1.15, 1.05, 9, 9.2, 9.1, 8.9, 9.05, 1.12, 9.12];
    const f = fitInput(xs, { id: "x", label: "x", column: "x" });
    expect(f.dist?.type).not.toBe("empirical");
    expect(["poor", "fair"]).toContain(f.gof.verdict);
  });

  it("the user may pin a family; the verdict is still reported", () => {
    const D = sampleColumn("inventory_demand.csv", "units_demanded");
    const f = fitInput(D, { id: "d", label: "d", column: "units_demanded", family: "normal" });
    expect(f.dist?.type).toBe("normal");
    expect(f.gof.ad).toBeGreaterThan(0);
    expect(f.chosenBecause).toMatch(/You chose/);
    const e = fitInput(D, { id: "d", label: "d", column: "units_demanded", family: "empirical-smooth" });
    expect(e.dist).toMatchObject({ type: "empirical", smooth: true });
    const g = fitInput([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], { id: "d", label: "d", family: "lognormal" });
    expect(g.dist?.type).not.toBe("lognormal"); // zeros: not allowed, falls back with a warning
    expect(g.warnings.join(" ")).toMatch(/above zero/);
  });

  it("the parametric-bootstrap GOF is seeded (deterministic)", () => {
    const rng = createRng(12);
    const g: DistributionV2 = { type: "gamma", shape: 2, scale: 10 };
    const xs = Array.from({ length: 60 }, () => sampleDistribution(g, rng));
    const a = fitInput(xs, { id: "x", label: "x", seed: 5 });
    const b = fitInput(xs, { id: "x", label: "x", seed: 5 });
    expect(a.gof).toEqual(b.gof);
  });

  it("bounds become a proper truncation / clamp the bounded families", () => {
    const rng = createRng(13);
    const xs = Array.from({ length: 50 }, () => 50 + 10 * rng.normal());
    const f = fitInput(xs, { id: "x", label: "x", bounds: { lower: 40, upper: 60 } });
    if (f.dist && "truncate" in f.dist) expect(f.dist.truncate).toEqual({ lower: 40, upper: 60 });
    else if (f.dist && "min" in f.dist) expect(f.dist.min).toBeGreaterThanOrEqual(40);
  });

  it("parameter uncertainty: auto = on below 30 values; an explicit off below 30 warns", () => {
    const xs = Array.from({ length: 12 }, (_, i) => 10 + (i % 5));
    expect(fitInput(xs, { id: "x", label: "x" }).paramUncertainty).toBe(true);
    const off = fitInput(xs, { id: "x", label: "x", paramUncertainty: "off" });
    expect(off.paramUncertainty).toBe(false);
    expect(off.warnings.join(" ")).toMatch(/uncertainty about the average/);
  });

  it("histogram of the data for the sparkline", () => {
    const D = sampleColumn("inventory_demand.csv", "units_demanded");
    const h = fitInput(D, { id: "d", label: "d" }).histogram!;
    expect(h.edges.length).toBe(h.counts.length + 1);
    expect(h.counts.reduce((a, b) => a + b, 0)).toBe(120);
  });
});

describe("createParamSampler (§3.6)", () => {
  it("KAT-3.6: normal, n = 10 (x̄ = 0, s = 1), 100k trials → variance (n−1)/(n−3)·(1 + 1/n) = 1.414 ± 0.02", () => {
    const draw = createParamSampler({ type: "normal", mean: 0, sd: 1 }, 10);
    const rng = createRng(36);
    const N = 100_000;
    let s = 0;
    let s2 = 0;
    for (let i = 0; i < N; i++) {
      const x = sampleDistribution(draw(rng).dist, rng);
      s += x;
      s2 += x * x;
    }
    const v = (s2 - (s * s) / N) / (N - 1);
    // ± 0.02 is the spec's tolerance (≈ 2.5 SE of a t₉ sample variance at 100k); observed 1.403–1.422 over 6 seeds.
    expect(Math.abs(v - (9 / 7) * 1.1)).toBeLessThan(0.02);
  });

  it("lognormal: the per-trial draws widen the predictive and keep the median", () => {
    const d: DistributionV2 = { type: "lognormal", mean: 100, sd: 30 };
    const draw = createParamSampler(d, 8);
    const rng = createRng(37);
    const xs: number[] = [];
    for (let i = 0; i < 40_000; i++) xs.push(sampleDistribution(draw(rng).dist, rng));
    xs.sort((a, b) => a - b);
    const med = xs[20_000];
    const plainMed = quantile(d, 0.5);
    expect(Math.abs(med / plainMed - 1)).toBeLessThan(0.02);
    const spread = xs[Math.floor(0.95 * 40_000)] / xs[Math.floor(0.05 * 40_000)];
    expect(spread).toBeGreaterThan(quantile(d, 0.95) / quantile(d, 0.05));
  });

  it("gamma / PERT: a seeded parametric-bootstrap bank (B = 200) centred on the distribution", () => {
    for (const d of [
      { type: "gamma", shape: 4, scale: 5 },
      { type: "pert", min: 10, mode: 20, max: 60 },
    ] as DistributionV2[]) {
      const a = createParamSampler(d, 25, { seed: 3 });
      const b = createParamSampler(d, 25, { seed: 3 });
      const r1 = createRng(1);
      const r2 = createRng(1);
      const p1 = a(r1).dist;
      expect(p1).toEqual(b(r2).dist);
      expect(p1.type).toBe(d.type);
    }
  });

  it("empirical: Bayesian-bootstrap weights (cumulative, ending at 1), mean preserved", () => {
    const data = [3, 5, 8, 9, 12, 20, 21, 35];
    const draw = createParamSampler({ type: "empirical", column: "x" }, data.length);
    const rng = createRng(38);
    let s = 0;
    const N = 50_000;
    for (let i = 0; i < N; i++) {
      const t = draw(rng);
      expect(t.cumWeights![data.length - 1]).toBe(1);
      s += data[sampleIndexByWeight(t.cumWeights!, rng)];
    }
    const mean = data.reduce((a, b) => a + b, 0) / data.length;
    const sd = Math.sqrt(data.reduce((a, b) => a + (b - mean) ** 2, 0) / data.length);
    // Error = draw noise sd/√N plus the finite bank of B = 200 weight vectors, sd/√(nB).
    expect(Math.abs(s / N - mean)).toBeLessThan(4 * Math.sqrt((sd * sd) / N + (sd * sd) / (data.length * 200)));
  });

  it("studentT and constant pass through unchanged", () => {
    const t: DistributionV2 = { type: "studentT", mean: 0, scale: 1, df: 4 };
    expect(createParamSampler(t, 5)(createRng(1)).dist).toBe(t);
  });
});
