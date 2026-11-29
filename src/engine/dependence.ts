/**
 * Dependence between inputs (robust-modeling.md §5): Spearman estimates with Fisher-z intervals, materiality, the
 * Spearman → Pearson map for the Gaussian copula, Higham's nearest correlation matrix and the Cholesky factor.
 * Pure; never imports src/data.
 */
import type { CellValue, Dataset } from "./types";

const Z975 = 1.959963984540054;

/** Pearson r of a Gaussian copula that gives Spearman ρ_s: r = 2 sin(πρ_s/6). */
export function spearmanToPearson(rho: number): number {
  return 2 * Math.sin((Math.PI * Math.max(-1, Math.min(1, rho))) / 6);
}

/** Inverse map: ρ_s = (6/π) asin(r/2). */
export function pearsonToSpearman(r: number): number {
  return (6 / Math.PI) * Math.asin(Math.max(-1, Math.min(1, r)) / 2);
}

/** Ranks 1..n with ties given their average rank. */
export function ranks(xs: ArrayLike<number>): Float64Array {
  const n = xs.length;
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => xs[a] - xs[b]);
  const r = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && xs[idx[j + 1]] === xs[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}

function pearson(x: ArrayLike<number>, y: ArrayLike<number>): number {
  const n = x.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** Spearman ρ_s = Pearson correlation of the (average) ranks. */
export function spearmanRho(x: ArrayLike<number>, y: ArrayLike<number>): number {
  return pearson(ranks(x), ranks(y));
}

/** 95% CI for a Spearman ρ_s from n pairs: Fisher z with se = 1.06/√(n − 3) (Fieller, Hartley & Pearson 1957). */
export function spearmanCI(rho: number, n: number): [number, number] {
  if (!(n > 3)) return [-1, 1];
  const r = Math.max(-0.999999, Math.min(0.999999, rho));
  const z = Math.atanh(r);
  const se = 1.06 / Math.sqrt(n - 3);
  return [Math.tanh(z - Z975 * se), Math.tanh(z + Z975 * se)];
}

function toNum(v: CellValue | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const x = Number(v.replace(/[,$€£¥\s]/g, ""));
    return Number.isFinite(x) ? x : null;
  }
  return null;
}

/** Minimum complete pairs for an estimate to be used (§2.5). */
export const MIN_PAIRS = 10;

export interface DependenceEstimate {
  ids: string[];
  /** Spearman ρ_s; 1 on the diagonal; 0 where fewer than 10 complete pairs exist (not estimated — see `pairs`). */
  spearman: number[][];
  /** 95% Fisher-z interval; [−1, 1] where not estimated. */
  ci: [number, number][][];
  /** Complete pairs used for each entry. */
  pairs: number[][];
  /** |ρ_s| ≥ 0.3 and the CI excludes 0 (§5.1). */
  material: { a: string; b: string; rho: number }[];
}

/**
 * Spearman ρ_s between columns on complete pairs (§5.1). With `opts.residuals[column]` (time series: the residuals
 * after trend and season, in time order), that series is used instead of the raw column; pairs are matched by position,
 * so pass residual arrays of equal length and alignment for every series involved.
 */
export function estimateDependence(ds: Dataset, columns: string[], opts: { residuals?: Record<string, number[]> } = {}): DependenceEstimate {
  const k = columns.length;
  const series: (number | null)[][] = columns.map((c) => {
    const r = opts.residuals?.[c];
    if (r) return r.map((v) => (Number.isFinite(v) ? v : null));
    return ds.rows.map((row) => toNum(row[c]));
  });
  const spearman: number[][] = columns.map((_, i) => columns.map((__, j) => (i === j ? 1 : 0)));
  const ci = columns.map((_, i) => columns.map((__, j) => (i === j ? ([1, 1] as [number, number]) : ([-1, 1] as [number, number]))));
  const pairs: number[][] = columns.map((_, i) => columns.map((__, j) => (i === j ? series[i].filter((v) => v !== null).length : 0)));
  const material: DependenceEstimate["material"] = [];
  for (let i = 0; i < k; i++)
    for (let j = i + 1; j < k; j++) {
      const len = Math.min(series[i].length, series[j].length);
      const x: number[] = [];
      const y: number[] = [];
      for (let t = 0; t < len; t++) {
        const a = series[i][t];
        const b = series[j][t];
        if (a !== null && b !== null) {
          x.push(a);
          y.push(b);
        }
      }
      pairs[i][j] = pairs[j][i] = x.length;
      if (x.length < MIN_PAIRS) continue;
      const rho = spearmanRho(x, y);
      const c = spearmanCI(rho, x.length);
      spearman[i][j] = spearman[j][i] = rho;
      ci[i][j] = ci[j][i] = c;
      if (Math.abs(rho) >= 0.3 && (c[0] > 0 || c[1] < 0)) material.push({ a: columns[i], b: columns[j], rho });
    }
  return { ids: columns.slice(), spearman, ci, pairs, material };
}

// ---------------------------------------------------------------------------------------------------------------------
// Linear algebra (small symmetric matrices)
// ---------------------------------------------------------------------------------------------------------------------

/** Symmetric eigendecomposition by cyclic Jacobi rotations: A = V diag(values) Vᵀ (V's columns are eigenvectors). */
export function symmetricEigen(A: number[][]): { values: number[]; vectors: number[][] } {
  const n = A.length;
  const a = A.map((r) => r.slice());
  const v: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
    if (off < 1e-30) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  return { values: a.map((r, i) => r[i]), vectors: v };
}

/** V diag(f(λ)) Vᵀ. */
function rebuild(values: number[], vectors: number[][]): number[][] {
  const n = values.length;
  const out = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = i; j < n; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += vectors[i][k] * values[k] * vectors[j][k];
      out[i][j] = out[j][i] = s;
    }
  return out;
}

function projectPsd(A: number[][], floor = 0): number[][] {
  const { values, vectors } = symmetricEigen(A);
  return rebuild(
    values.map((l) => Math.max(floor, l)),
    vectors,
  );
}

/**
 * Lower-triangular L with L Lᵀ = R. Throws if R is not (numerically) positive definite; run nearestCorrelation first
 * on anything estimated or user-entered.
 */
export function cholesky(R: number[][]): number[][] {
  const n = R.length;
  const L = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = R[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(s > 1e-14)) throw new Error("The correlation matrix is not positive definite.");
        L[i][i] = Math.sqrt(s);
      } else L[i][j] = s / L[j][j];
    }
  return L;
}

function isPositiveDefinite(R: number[][]): boolean {
  try {
    cholesky(R);
    return true;
  } catch {
    return false;
  }
}

/**
 * Nearest correlation matrix (Higham 2002): alternating projections Y ← P_U(P_S(Y − ΔS)) with Dykstra's correction ΔS,
 * P_S = clip eigenvalues at 0, P_U = unit diagonal. Stops when the Frobenius change is < 1e−8 or after `maxIter`
 * (100, §5.2.1) iterations; then floors the eigenvalues at 1e−8 and rescales to a unit diagonal so the result has a
 * Cholesky factor. The input is symmetrised first. `maxChange` = the largest |entry| change from the (symmetrised,
 * unit-diagonal) input; report it when > 0.05 (critic C-21).
 */
export function nearestCorrelation(R: number[][], opts: { maxIter?: number; tol?: number } = {}): { matrix: number[][]; maxChange: number; iterations: number } {
  const n = R.length;
  const maxIter = opts.maxIter ?? 100;
  const tol = opts.tol ?? 1e-8;
  const A = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 1 : Math.max(-1, Math.min(1, 0.5 * ((R[i]?.[j] ?? 0) + (R[j]?.[i] ?? 0)))))),
  );
  if (isPositiveDefinite(A)) return { matrix: A, maxChange: 0, iterations: 0 };
  let Y = A.map((r) => r.slice());
  let dS = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  let it = 0;
  for (; it < maxIter; it++) {
    const Rk = Y.map((row, i) => row.map((v, j) => v - dS[i][j]));
    const X = projectPsd(Rk);
    dS = X.map((row, i) => row.map((v, j) => v - Rk[i][j]));
    const Yn = X.map((row, i) => row.map((v, j) => (i === j ? 1 : v)));
    let diff = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) diff += (Yn[i][j] - Y[i][j]) ** 2;
    Y = Yn;
    if (Math.sqrt(diff) < tol) {
      it++;
      break;
    }
  }
  // Floor eigenvalues for a usable Cholesky, then rescale to a unit diagonal.
  let M = projectPsd(Y, 1e-8);
  const d = M.map((r, i) => Math.sqrt(r[i]));
  M = M.map((row, i) => row.map((v, j) => (i === j ? 1 : v / (d[i] * d[j]))));
  let maxChange = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) maxChange = Math.max(maxChange, Math.abs(M[i][j] - A[i][j]));
  return { matrix: M, maxChange, iterations: it };
}
