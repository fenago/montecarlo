import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CellValue, Dataset, DistributionV2 } from "./types";
import { createRng } from "./rng";
import { normCdf, quantile } from "./distributions";
import { analyzeSeries } from "./timeseries";
import {
  cholesky,
  estimateDependence,
  nearestCorrelation,
  pearsonToSpearman,
  ranks,
  spearmanCI,
  spearmanRho,
  spearmanToPearson,
  symmetricEigen,
} from "./dependence";

function sampleDataset(file: string): Dataset {
  const [head, ...lines] = readFileSync(new URL(`../../public/samples/${file}`, import.meta.url), "utf8").trim().split(/\r?\n/);
  const columns = head.split(",");
  const rows = lines.map((l) => {
    const cells = l.split(",");
    return Object.fromEntries(columns.map((c, i) => [c, /^-?\d+(\.\d+)?$/.test(cells[i]) ? Number(cells[i]) : cells[i]])) as Record<string, CellValue>;
  });
  return { name: file, columns, rows, warnings: [] };
}

describe("rank correlation and its interval (§5.1)", () => {
  it("average ranks for ties; Spearman matches scipy", () => {
    expect(Array.from(ranks([10, 20, 20, 30]))).toEqual([1, 2.5, 2.5, 4]);
    expect(spearmanRho([1, 2, 2, 3, 5, 4], [2, 1, 4, 3, 6, 5])).toBeCloseTo(0.8116794499134278, 12);
  });

  it("Fisher-z CI with se = 1.06/√(n − 3) matches known values", () => {
    const cases: [number, number, number, number][] = [
      [0.5, 30, 0.14837572391563353, 0.7393903373304731],
      [0.3, 50, 0.006475975932855538, 0.5459288435452273],
      [-0.4, 12, -0.8062324299376916, 0.26257461740934257],
    ];
    for (const [r, n, lo, hi] of cases) {
      const [a, b] = spearmanCI(r, n);
      expect(a).toBeCloseTo(lo, 10);
      expect(b).toBeCloseTo(hi, 10);
    }
  });

  it("spearmanToPearson: r = 2 sin(πρ/6), and back", () => {
    expect(spearmanToPearson(0.6)).toBeCloseTo(2 * Math.sin(0.1 * Math.PI), 12);
    expect(spearmanToPearson(1)).toBeCloseTo(1, 12);
    expect(spearmanToPearson(0)).toBe(0);
    for (const r of [-0.9, -0.3, 0.2, 0.75]) expect(pearsonToSpearman(spearmanToPearson(r))).toBeCloseTo(r, 12);
  });
});

describe("estimateDependence", () => {
  it("material pairs need |ρ| ≥ 0.3 and a CI that excludes 0; fewer than 10 pairs are not estimated", () => {
    const rng = createRng(51);
    const rows = Array.from({ length: 60 }, () => {
      const z = rng.normal();
      return { a: z, b: 0.8 * z + 0.6 * rng.normal(), c: rng.normal(), d: null as number | null };
    });
    rows.slice(0, 5).forEach((r, i) => (r.d = i));
    const ds: Dataset = { name: "x", columns: ["a", "b", "c", "d"], rows, warnings: [] };
    const e = estimateDependence(ds, ["a", "b", "c", "d"]);
    expect(e.spearman[0][1]).toBeGreaterThan(0.6);
    expect(e.material).toEqual([{ a: "a", b: "b", rho: e.spearman[0][1] }]);
    expect(e.pairs[0][3]).toBe(5);
    expect(e.spearman[0][3]).toBe(0);
    expect(e.ci[0][3]).toEqual([-1, 1]);
    expect(e.spearman[2][2]).toBe(1);
  });

  it("time series: raw levels share the trend and overstate ρ; residuals give the detrended ρ (§5.1)", () => {
    const ds = sampleDataset("monthly_financials.csv");
    const raw = estimateDependence(ds, ["revenue", "expenses"]);
    const rev = analyzeSeries(ds, "month", "revenue");
    const exp = analyzeSeries(ds, "month", "expenses");
    const res = estimateDependence(ds, ["revenue", "expenses"], { residuals: { revenue: rev.residuals, expenses: exp.residuals } });
    expect(raw.spearman[0][1]).toBeGreaterThan(0.9);
    expect(res.spearman[0][1]).toBeLessThan(raw.spearman[0][1]);
    expect(res.pairs[0][1]).toBe(36);
  });
});

describe("nearestCorrelation (Higham 2002, §5.2.1)", () => {
  it("KAT-5.2a: nearest([[1,1,0],[1,1,1],[0,1,1]]) = [[1,.7607,.1573],[.7607,1,.7607],[.1573,.7607,1]] ± 1e−4", () => {
    const { matrix, maxChange, iterations } = nearestCorrelation([
      [1, 1, 0],
      [1, 1, 1],
      [0, 1, 1],
    ]);
    const want = [
      [1, 0.7607, 0.1573],
      [0.7607, 1, 0.7607],
      [0.1573, 0.7607, 1],
    ];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(Math.abs(matrix[i][j] - want[i][j])).toBeLessThan(1e-4);
    expect(maxChange).toBeGreaterThan(0.05); // reported (C-21)
    expect(iterations).toBeLessThanOrEqual(100);
    expect(() => cholesky(matrix)).not.toThrow();
  });

  it("a valid correlation matrix is returned unchanged", () => {
    const R = [
      [1, 0.3, -0.2],
      [0.3, 1, 0.5],
      [-0.2, 0.5, 1],
    ];
    expect(nearestCorrelation(R)).toEqual({ matrix: R, maxChange: 0, iterations: 0 });
  });

  it("repairs an inconsistent user matrix to a PSD unit-diagonal one", () => {
    const { matrix } = nearestCorrelation([
      [1, 0.9, 0.9, -0.9],
      [0.9, 1, 0.9, 0.9],
      [0.9, 0.9, 1, 0.9],
      [-0.9, 0.9, 0.9, 1],
    ]);
    const { values } = symmetricEigen(matrix);
    expect(Math.min(...values)).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) expect(matrix[i][i]).toBeCloseTo(1, 12);
  });
});

describe("cholesky + copula building blocks", () => {
  it("L Lᵀ = R", () => {
    const R = [
      [1, 0.5, 0.2],
      [0.5, 1, 0.4],
      [0.2, 0.4, 1],
    ];
    const L = cholesky(R);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        let s = 0;
        for (let k = 0; k < 3; k++) s += L[i][k] * L[j][k];
        expect(s).toBeCloseTo(R[i][j], 12);
      }
    expect(L[0][1]).toBe(0);
    expect(() => cholesky([[1, 1], [1, 1]])).toThrow(/positive definite/);
  });

  it("Gaussian copula from these pieces: target ρ_s 0.6 → sample Spearman 0.600 ± 0.01 with N(0,1) and lognormal(10, 5) marginals (50k)", () => {
    const L = cholesky([
      [1, spearmanToPearson(0.6)],
      [spearmanToPearson(0.6), 1],
    ]);
    const a: DistributionV2 = { type: "normal", mean: 0, sd: 1 };
    const b: DistributionV2 = { type: "lognormal", mean: 10, sd: 5 };
    const rng = createRng(52);
    const N = 50_000;
    const x = new Float64Array(N);
    const y = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const e1 = rng.normal();
      const e2 = rng.normal();
      const z1 = L[0][0] * e1;
      const z2 = L[1][0] * e1 + L[1][1] * e2;
      x[i] = quantile(a, normCdf(z1));
      y[i] = quantile(b, normCdf(z2));
    }
    expect(Math.abs(spearmanRho(x, y) - 0.6)).toBeLessThan(0.01);
    const mean = (v: Float64Array) => v.reduce((s, t) => s + t, 0) / v.length;
    const sd = (v: Float64Array) => {
      const m = mean(v);
      return Math.sqrt(v.reduce((s, t) => s + (t - m) ** 2, 0) / (v.length - 1));
    };
    expect(Math.abs(mean(x))).toBeLessThan(4 / Math.sqrt(N));
    expect(Math.abs(mean(y) - 10)).toBeLessThan((4 * 5) / Math.sqrt(N));
    expect(Math.abs(sd(y) / 5 - 1)).toBeLessThan(0.03);
  });
});
