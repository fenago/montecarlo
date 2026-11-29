import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CellValue, Dataset } from "./types";
import { createRng } from "./rng";
import {
  analyzeSeries,
  detectGranularity,
  flowOrStock,
  fPValue,
  parseHorizon,
  periodsPerYear,
  projectSeries,
  simulateResiduals,
} from "./timeseries";

function monthly(y: number[], start = 2023): Dataset {
  const rows = y.map((v, i) => ({ month: `${start + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, y: v }));
  return { name: "s", columns: ["month", "y"], rows, warnings: [] };
}

function sampleDataset(file: string): Dataset {
  const [head, ...lines] = readFileSync(new URL(`../../public/samples/${file}`, import.meta.url), "utf8").trim().split(/\r?\n/);
  const columns = head.split(",");
  const rows = lines.map((l) => {
    const cells = l.split(",");
    return Object.fromEntries(columns.map((c, i) => [c, /^-?\d+(\.\d+)?$/.test(cells[i]) ? Number(cells[i]) : cells[i]])) as Record<string, CellValue>;
  });
  return { name: file, columns, rows, warnings: [] };
}

describe("detectGranularity (§4.1)", () => {
  it("reads the grain from the median spacing", () => {
    expect(detectGranularity(["2026-06-01", "2026-06-02", "2026-06-03"])).toEqual({ granularity: "day", regular: true, missingPeriods: 0, calendar: true });
    expect(detectGranularity(["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"]).granularity).toBe("week");
    expect(detectGranularity(["2023-01", "2023-02", "2023-03", "2023-04"])).toEqual({ granularity: "month", regular: true, missingPeriods: 0, calendar: true });
    expect(detectGranularity(["2023-01-31", "2023-02-28", "2023-03-31"]).granularity).toBe("month");
    expect(detectGranularity(["2023-Q1", "2023-Q2", "Q3 2023", "2023-Q4"]).granularity).toBe("quarter");
    expect(detectGranularity([2020, 2021, 2022, 2023]).granularity).toBe("year");
    expect(detectGranularity(["2026-01-01", "2026-01-04", "2026-01-15", "2026-02-20"]).granularity).toBe("irregular");
  });

  it("counts missing periods and flags irregularity", () => {
    expect(detectGranularity(["2023-01", "2023-02", "2023-04", "2023-05", "2023-07"])).toEqual({ granularity: "month", regular: false, missingPeriods: 2, calendar: true });
    expect(detectGranularity(["2023-01", "2023-02", "2023-02", "2023-03"]).regular).toBe(false); // duplicate period
    expect(detectGranularity(sampleDataset("monthly_financials.csv").rows.map((r) => r.month))).toEqual({ granularity: "month", regular: true, missingPeriods: 0, calendar: true });
    expect(detectGranularity(sampleDataset("inventory_demand.csv").rows.map((r) => r.date))).toEqual({ granularity: "day", regular: true, missingPeriods: 0, calendar: true });
  });

  it("a plain period index has no calendar grain (irregular, but evenly spaced)", () => {
    expect(detectGranularity([1, 2, 3, 4, 5])).toEqual({ granularity: "irregular", regular: true, missingPeriods: 0, calendar: false });
    expect(detectGranularity([1, 2, 4, 5]).calendar).toBe(false);
    expect(detectGranularity(["2026-01-01", "2026-01-04", "2026-01-15", "2026-02-20"]).calendar).toBe(true); // dates, just uneven
  });
});

describe("parseHorizon (§4.2)", () => {
  it("KAT-4.2: next quarter on monthly = 3, revenue next month = 1, next 2 weeks on daily = 14", () => {
    expect(parseHorizon("next quarter", "month").periods).toBe(3);
    expect(parseHorizon("revenue next month", "month")).toEqual({ periods: 1, source: "question", phrase: "next month" });
    expect(parseHorizon("next 2 weeks", "day").periods).toBe(14);
  });

  it("the §4.2 examples and other phrasings", () => {
    expect(parseHorizon("profit next year", "week").periods).toBe(52);
    expect(parseHorizon("demand next quarter", "day").periods).toBe(91);
    expect(parseHorizon("over the next 18 months", "month").periods).toBe(18);
    expect(parseHorizon("in the coming two quarters", "month").periods).toBe(6);
    expect(parseHorizon("total for the next 6 weeks", "week").periods).toBe(6);
    expect(parseHorizon("a 12-month view", "month").periods).toBe(12);
    expect(parseHorizon("within a year", "quarter").periods).toBe(4);
    expect(parseHorizon("next 45 days", "month").periods).toBe(2);
    expect(parseHorizon("next 10 days", "week").periods).toBe(2);
    expect(parseHorizon("next week", "month").periods).toBe(1);
    expect(parseHorizon("over half a year", "month").periods).toBe(6);
    expect(parseHorizon("monthly revenue per month", "month").source).toBe("default"); // no horizon words
  });

  it("no horizon → one cycle, marked as a default", () => {
    expect(parseHorizon("what will revenue be?", "month")).toEqual({ periods: 12, source: "default" });
    expect(parseHorizon("what will revenue be?", "quarter").periods).toBe(4);
    expect(parseHorizon("what will revenue be?", "week").periods).toBe(52);
    expect(parseHorizon("what will revenue be?", "day").periods).toBe(7);
    expect(parseHorizon("what will revenue be?", "year").periods).toBe(1);
  });
});

describe("periodsPerYear / flowOrStock", () => {
  it("periodsPerYear", () => {
    expect(periodsPerYear("month")).toBe(12);
    expect(periodsPerYear("quarter")).toBe(4);
    expect(periodsPerYear("year")).toBe(1);
    expect(periodsPerYear("week")).toBeCloseTo(52.18, 2);
    expect(periodsPerYear("day")).toBe(365.25);
    expect(periodsPerYear("irregular")).toBeNaN();
  });

  it("stock words as whole tokens → last; everything else → sum (§4.9)", () => {
    expect(flowOrStock("cash_balance", "")).toBe("stock");
    expect(flowOrStock("Headcount", "")).toBe("stock");
    expect(flowOrStock("inventoryLevel", "")).toBe("stock");
    expect(flowOrStock("MRR", "")).toBe("stock");
    expect(flowOrStock("revenue", "total revenue next year")).toBe("flow");
    expect(flowOrStock("arrivals", "")).toBe("flow"); // not "arr"
    expect(flowOrStock("stockouts", "")).toBe("flow");
    expect(flowOrStock("users", "how many users at the end of next year")).toBe("stock");
    // contract.md §7.8: "by the end of" is a flow (the horizon), only a stock column word makes it a stock
    expect(flowOrStock("revenue", "revenue by the end of March")).toBe("flow");
    expect(flowOrStock("cash_balance", "cash balance by the end of March")).toBe("stock");
  });
});

describe("analyzeSeries: trend (§4.3)", () => {
  const reps = 200;
  it("KAT-4.3a: y = 100 + 2t + N(0, 5²), n = 36 → linear ≥ 95%, b̂ = 2 ± 0.25 in ≥ 95%", () => {
    const rng = createRng(431);
    let lin = 0;
    let close = 0;
    for (let r = 0; r < reps; r++) {
      const f = analyzeSeries(monthly(Array.from({ length: 36 }, (_, t) => 100 + 2 * t + 5 * rng.normal())), "month", "y");
      if (f.trend === "linear") lin++;
      if (Math.abs(f.coefficients[1] - 2) <= 0.25) close++;
    }
    expect(lin / reps).toBeGreaterThanOrEqual(0.95);
    expect(close / reps).toBeGreaterThanOrEqual(0.95);
  });

  it("KAT-4.3b: pure noise N(100, 5²) → none ≥ 80%", () => {
    const rng = createRng(432);
    let none = 0;
    for (let r = 0; r < reps; r++) if (analyzeSeries(monthly(Array.from({ length: 36 }, () => 100 + 5 * rng.normal())), "month", "y").trend === "none") none++;
    expect(none / reps).toBeGreaterThanOrEqual(0.8);
  });

  it("KAT-4.3c: 100·1.03^t·e^N(0, 0.02²) → loglinear ≥ 80%, growth ≈ 3%", () => {
    const rng = createRng(433);
    let log = 0;
    for (let r = 0; r < reps; r++) {
      const f = analyzeSeries(monthly(Array.from({ length: 36 }, (_, t) => 100 * 1.03 ** t * Math.exp(0.02 * rng.normal()))), "month", "y");
      if (f.trend === "loglinear") {
        log++;
        expect(Math.abs(f.slopePerPeriod - 0.03)).toBeLessThan(0.005);
      }
    }
    expect(log / reps).toBeGreaterThanOrEqual(0.8);
  });

  it("n < 8 forces no trend and warns; a user choice overrides auto", () => {
    const f = analyzeSeries(monthly([1, 2, 3, 4, 5, 6]), "month", "y");
    expect(f.trend).toBe("none");
    expect(f.warnings.join(" ")).toMatch(/at least 8/);
    expect(analyzeSeries(monthly([1, 2, 3, 4, 5, 6]), "month", "y", { trend: "linear" }).trend).toBe("linear");
    expect(analyzeSeries(monthly([0, 2, 3, 4, 5, 6, 7, 8, 9]), "month", "y", { trend: "loglinear" }).trend).toBe("linear"); // a zero → no log
  });

  it("monthly_financials revenue has a clear upward trend, stated in plain words", () => {
    const f = analyzeSeries(sampleDataset("monthly_financials.csv"), "month", "revenue");
    expect(f.trend).not.toBe("none");
    expect(f.n).toBe(36);
    expect(f.reason).toMatch(/(Grows|Rises) about .* a month \(clear in your 36 months\)/);
  });
});

describe("analyzeSeries: seasonality (§4.4)", () => {
  it("KAT-4.4a: 100 + 10 sin(2πt/12) + N(0, 2²), n = 36 → detected, factor[3] = +10 ± 1.5", () => {
    // One replication's factor has noise sd ≈ 1.27 on its own (measured over 1,000 replications: 79% inside ± 1.5), so
    // ±1.5 is checked over 200 replications: always detected, the average factor within 10 ± 0.5 (shrinkage costs
    // ≈ 1/F ≈ 3%), and ≥ 70% of replications individually within ± 1.5.
    const rng = createRng(441);
    let sum = 0;
    let within = 0;
    const reps = 200;
    for (let r = 0; r < reps; r++) {
      const f = analyzeSeries(monthly(Array.from({ length: 36 }, (_, t) => 100 + 10 * Math.sin((2 * Math.PI * t) / 12) + 2 * rng.normal())), "month", "y");
      expect(f.seasonality).toBe(true);
      expect(f.seasonalP!).toBeLessThan(0.001);
      expect(f.seasonalFactors!.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 8);
      expect(f.seasonStart).toBe(0); // January
      sum += f.seasonalFactors![3];
      if (Math.abs(f.seasonalFactors![3] - 10) < 1.5) within++;
    }
    expect(Math.abs(sum / reps - 10)).toBeLessThan(0.5);
    expect(within / reps).toBeGreaterThanOrEqual(0.7);
  });

  it("KAT-4.4b: monthly_financials log revenue after a trend → F(11, 22) = 1.61, not kept (p ≈ 0.16)", () => {
    const f = analyzeSeries(sampleDataset("monthly_financials.csv"), "month", "revenue", { trend: "loglinear" });
    expect(f.seasonalF!).toBeCloseTo(1.61, 2);
    expect(f.seasonalP!).toBeGreaterThan(0.12);
    expect(f.seasonalP!).toBeLessThan(0.2);
    expect(f.seasonality).toBe(false);
    expect(f.reason).toMatch(/month-of-year pattern is too weak to use\.$/);
    expect(f.reason).not.toMatch(/p ≈|p </); // the p-value stays in seasonalP, not in the words (data-context.md §9)
  });

  it("fewer than 2 cycles: not tested; asking for it warns", () => {
    const f = analyzeSeries(monthly(Array.from({ length: 20 }, (_, t) => 100 + t)), "month", "y", { seasonality: "on" });
    expect(f.seasonality).toBe(false);
    expect(f.warnings.join(" ")).toMatch(/needs 2 full years \(24 months\)/);
  });

  it("F-test p-value matches a reference (F(11, 22) = 1.61 → 0.1643, scipy)", () => {
    expect(fPValue(1.61, 11, 22)).toBeCloseTo(0.1643, 3);
  });
});

describe("analyzeSeries: residuals (§4.5)", () => {
  function ar1Series(phi: number, n: number, seed: number): number[] {
    const rng = createRng(seed);
    let e = rng.normal() / Math.sqrt(1 - phi * phi);
    return Array.from({ length: n }, () => {
      const v = 100 + e;
      e = phi * e + rng.normal();
      return v;
    });
  }

  it("detects AR(1) when |r₁| > 2/√n and builds centred innovations", () => {
    const f = analyzeSeries(monthly(ar1Series(0.6, 120, 451), 2010), "month", "y", { trend: "none", seasonality: "off" });
    expect(f.ar1).toBeDefined();
    expect(Math.abs(f.ar1! - 0.6)).toBeLessThan(0.15);
    expect(f.innovations.length).toBe(119);
    expect(Math.abs(f.innovations.reduce((a, b) => a + b, 0))).toBeLessThan(1e-9);
    expect(f.scale).toBeCloseTo(Math.sqrt(120 / 118), 12); // p = 1 (level) + 1 (φ)
  });

  it("KAT-4.5: the AR(1) residual simulator's 12-period sum has the AR(1) variance (within 5%, 50k trials)", () => {
    const f = analyzeSeries(monthly(ar1Series(0.6, 120, 452), 2010), "month", "y", { trend: "none", seasonality: "off" });
    const phi = f.ar1!;
    const su2 = (f.innovations.reduce((a, u) => a + u * u, 0) / f.innovations.length) * f.scale ** 2;
    const h = 12;
    // The chain starts from the observed e_n (§4.5), so the right known answer is the conditional variance
    // σ_u² Σ_j (Σ_{k=0}^{h−j} φ^k)² and mean e_n Σ_j φ^j. (The spec's Σ φ^|i−j|/(1−φ²) is the stationary-start variance.)
    let v = 0;
    for (let j = 1; j <= h; j++) {
      let c = 0;
      for (let k = 0; k <= h - j; k++) c += phi ** k;
      v += c * c;
    }
    v *= su2;
    let mean = 0;
    for (let j = 1; j <= h; j++) mean += phi ** j;
    mean *= f.lastResidual;
    const rng = createRng(453);
    const N = 50_000;
    let s = 0;
    let s2 = 0;
    const buf = new Float64Array(h);
    for (let i = 0; i < N; i++) {
      simulateResiduals(f, h, rng, { out: buf });
      let tot = 0;
      for (let j = 0; j < h; j++) tot += buf[j];
      s += tot;
      s2 += tot * tot;
    }
    const m = s / N;
    const varSim = (s2 - (s * s) / N) / (N - 1);
    expect(Math.abs(varSim / v - 1)).toBeLessThan(0.05);
    expect(Math.abs(m - mean)).toBeLessThan(4 * Math.sqrt(v / N));
    // Stationary start for comparison: the spec's formula, which the conditional variance must not exceed.
    let stat = 0;
    for (let i = 0; i < h; i++) for (let j = 0; j < h; j++) stat += phi ** Math.abs(i - j);
    expect(v).toBeLessThan((su2 * stat) / (1 - phi * phi));
  });

  it("iid bootstrap when there is no autocorrelation; normal residual option", () => {
    const rng = createRng(454);
    const f = analyzeSeries(monthly(Array.from({ length: 36 }, () => 100 + 5 * rng.normal())), "month", "y", { trend: "none", seasonality: "off" });
    expect(f.ar1).toBeUndefined();
    const g = { ...f, residualMethod: "normal" as const };
    const r = createRng(1);
    let s2 = 0;
    const N = 20_000;
    for (let i = 0; i < N; i++) s2 += simulateResiduals(g, 1, r)[0] ** 2;
    const target = (f.innovations.reduce((a, u) => a + u * u, 0) / f.innovations.length) * f.scale ** 2;
    expect(Math.abs(s2 / N / target - 1)).toBeLessThan(0.05);
  });

  it("shared residual index τ draws the same past period for every series (§4.7)", () => {
    const rng = createRng(455);
    const a = analyzeSeries(monthly(Array.from({ length: 36 }, () => 100 + 5 * rng.normal())), "month", "y", { trend: "none", seasonality: "off" });
    const tau = [3, 3, 17];
    const e = simulateResiduals(a, 3, createRng(1), { tau });
    expect(e[0]).toBeCloseTo(a.innovations[3] * a.scale, 12);
    expect(e[2]).toBeCloseTo(a.innovations[17] * a.scale, 12);
  });
});

describe("projectSeries (§4.6 helper)", () => {
  it("y = 100 + 2t + N(0, 5²), n = 36: mean of the 12-period sum ≈ Σ_{t=36}^{47}(100 + 2t) = 2,196 (single fit, 20k paths)", () => {
    const rng = createRng(461);
    const f = analyzeSeries(monthly(Array.from({ length: 36 }, (_, t) => 100 + 2 * t + 5 * rng.normal())), "month", "y", { trend: "linear" });
    const r = createRng(462);
    let s = 0;
    const N = 20_000;
    for (let i = 0; i < N; i++) s += projectSeries(f, 12, r).path.reduce((a, b) => a + b, 0);
    // A single fit: the expected sum is the fitted line's, which differs from 2,196 by the estimation error.
    const fitted = Array.from({ length: 12 }, (_, j) => f.coefficients[0] + f.coefficients[1] * (36 + j)).reduce((a, b) => a + b, 0);
    expect(Math.abs(s / N - fitted)).toBeLessThan(3);
    expect(Math.abs(fitted - 2196)).toBeLessThan(40);
  });

  it("non-negative series never go below zero", () => {
    const f = analyzeSeries(monthly([5, 0, 3, 8, 1, 0, 9, 2, 4, 0, 6, 1, 7, 0, 3, 2, 8, 1]), "month", "y");
    const r = createRng(463);
    for (let i = 0; i < 2000; i++) for (const v of projectSeries(f, 6, r).path) expect(v).toBeGreaterThanOrEqual(0);
  });
});
