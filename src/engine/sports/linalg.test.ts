import { describe, expect, it } from "vitest";
import { cholesky, denseInverse, effectiveDof, inverseDiagonal, invertLower, quadForm, sandwichQuad, shrinkageBiasDof, solveWithLinv, type DesignRow } from "./linalg";

// A = [[4,2,0],[2,5,1],[0,1,3]] (SPD)
const A = Float64Array.from([4, 2, 0, 2, 5, 1, 0, 1, 3]);
const n = 3;

function matInv3(a: Float64Array): number[][] {
  const [p, q, r, s, t, u, v, w, x] = a;
  const det = p * (t * x - u * w) - q * (s * x - u * v) + r * (s * w - t * v);
  return [
    [(t * x - u * w) / det, (r * w - q * x) / det, (q * u - r * t) / det],
    [(u * v - s * x) / det, (p * x - r * v) / det, (r * s - p * u) / det],
    [(s * w - t * v) / det, (q * v - p * w) / det, (p * t - q * s) / det],
  ];
}

describe("linalg", () => {
  const L = cholesky(A, n);
  const Li = invertLower(L, n);
  const inv = matInv3(A);

  it("cholesky reproduces A", () => {
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        let s = 0;
        for (let k = 0; k < n; k++) s += L[i * n + k] * L[j * n + k];
        expect(s).toBeCloseTo(A[i * n + j], 12);
      }
  });

  it("solve, quadratic forms and the inverse diagonal match the explicit inverse", () => {
    const x = solveWithLinv(Li, n, [1, 2, 3]);
    for (let i = 0; i < n; i++) expect(x[i]).toBeCloseTo(inv[i][0] * 1 + inv[i][1] * 2 + inv[i][2] * 3, 12);
    // e0 − e2: inv00 + inv22 − 2 inv02
    expect(quadForm(Li, n, [[0, 1], [2, -1]])).toBeCloseTo(inv[0][0] + inv[2][2] - 2 * inv[0][2], 12);
    const d = inverseDiagonal(Li, n);
    for (let i = 0; i < n; i++) expect(d[i]).toBeCloseTo(inv[i][i], 12);
    expect(quadForm(Li, n, [])).toBe(0);
  });

  it("rejects a matrix that is not positive definite", () => {
    expect(() => cholesky(Float64Array.from([1, 2, 2, 1]), 2)).toThrow(/positive definite/);
  });
});

// Dense helpers for the ridge-diagnostics checks (3×3).
const mm = (a: number[][], b: number[][]) => a.map((r) => b[0].map((_, j) => r.reduce((s, v, k) => s + v * b[k][j], 0)));
const tr = (a: number[][]) => a.reduce((s, r, i) => s + r[i], 0);

describe("weighted-ridge diagnostics", () => {
  // three parameters, five weighted rows, Λ = diag(1, 0.5, 2)
  const rows: { x: [number, number][]; w: number }[] = [
    { x: [[0, 1], [1, -1]], w: 1 },
    { x: [[1, 1], [2, -1], [0, 1]], w: 0.5 },
    { x: [[0, 1], [2, -1]], w: 0.8 },
    { x: [[2, 1], [1, -1]], w: 0.25 },
    { x: [[0, 1], [1, 1], [2, 1]], w: 0.6 },
  ];
  const lam = Float64Array.from([1, 0.5, 2]);
  const dense = (x: [number, number][]) => {
    const v = [0, 0, 0];
    for (const [i, c] of x) v[i] += c;
    return v;
  };
  const outer = (pw: number) => {
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const r of rows) {
      const v = dense(r.x);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += r.w ** pw * v[i] * v[j];
    }
    return M;
  };
  const XtWX = outer(1);
  const XtW2X = outer(2);
  const Amat = XtWX.map((r, i) => r.map((v, j) => v + (i === j ? lam[i] : 0)));
  const Aflat = Float64Array.from(Amat.flat());
  const Ainv = denseInverse(invertLower(cholesky(Aflat, 3), 3), 3);
  const Ai = matInv3(Aflat);
  const design: DesignRow[] = rows.map((r) => ({ x: r.x, w2: r.w * r.w }));
  const sumW = rows.reduce((s, r) => s + r.w, 0);

  it("denseInverse equals A⁻¹", () => {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(Ainv[i * 3 + j]).toBeCloseTo(Ai[i][j], 12);
  });

  it("effectiveDof equals Σw − 2·tr(A⁻¹XᵀW²X) + tr(A⁻¹XᵀW²X·A⁻¹XᵀWX)", () => {
    const P = mm(Ai, XtW2X);
    const want = sumW - 2 * tr(P) + tr(mm(P, mm(Ai, XtWX)));
    expect(effectiveDof(Ainv, 3, lam, design, sumW)).toBeCloseTo(want, 12);
  });

  it("shrinkageBiasDof equals Σ_i Λ_ii (A⁻¹XᵀWXA⁻¹)_ii, and ν_eff + B = E[Σw e²]/σ² under the ridge prior", () => {
    const M = mm(mm(Ai, XtWX), Ai);
    const want = lam.reduce((s, l, i) => s + l * M[i][i], 0);
    expect(shrinkageBiasDof(Ainv, 3, lam)).toBeCloseTo(want, 12);
    // Unpenalised parameters contribute nothing.
    const lam0 = Float64Array.from([1, 0, 2]);
    const A0 = XtWX.map((r, i) => r.map((v, j) => v + (i === j ? lam0[i] : 0)));
    const A0i = matInv3(Float64Array.from(A0.flat()));
    const M0 = mm(mm(A0i, XtWX), A0i);
    const A0inv = denseInverse(invertLower(cholesky(Float64Array.from(A0.flat()), 3), 3), 3);
    expect(shrinkageBiasDof(A0inv, 3, lam0)).toBeCloseTo(lam0[0] * M0[0][0] + lam0[2] * M0[2][2], 12);
    // Exact expectation: e = (I − XA⁻¹XᵀW)ε + XA⁻¹Λ(β − p), ε ~ N(0, σ²I), β − p ~ N(0, σ²Λ⁻¹) ⇒
    // E[Σ w e²]/σ² = tr(W(I − H)(I − H)ᵀ) + tr(W·XA⁻¹ΛA⁻¹Xᵀ), with H = XA⁻¹XᵀW.
    const X = rows.map((r) => dense(r.x));
    const w = rows.map((r) => r.w);
    const G = rows.length;
    const H = X.map((xi) => X.map((xj, j) => xi.reduce((s, a, p) => s + a * Ai[p].reduce((t, b, q) => t + b * xj[q], 0), 0) * w[j]));
    let noise = 0;
    for (let g = 0; g < G; g++) for (let j = 0; j < G; j++) noise += w[g] * ((g === j ? 1 : 0) - H[g][j]) ** 2;
    const AlA = mm(mm(Ai, [[lam[0], 0, 0], [0, lam[1], 0], [0, 0, lam[2]]]), Ai);
    let bias = 0;
    for (let g = 0; g < G; g++) bias += w[g] * X[g].reduce((s, a, p) => s + a * AlA[p].reduce((t, b, q) => t + b * X[g][q], 0), 0);
    expect(effectiveDof(Ainv, 3, lam, design, sumW)).toBeCloseTo(noise, 10);
    expect(shrinkageBiasDof(Ainv, 3, lam)).toBeCloseTo(bias, 10);
  });

  it("effectiveDof is n − p for unweighted least squares with a vanishing ridge", () => {
    const tiny = Float64Array.from([1e-9, 1e-9, 1e-9]);
    const unweighted = rows.map((r) => ({ x: r.x, w2: 1 }));
    const M = rows.reduce(
      (acc, r) => {
        const v = dense(r.x);
        return acc.map((row, i) => row.map((x, j) => x + v[i] * v[j]));
      },
      [[1e-9, 0, 0], [0, 1e-9, 0], [0, 0, 1e-9]],
    );
    const inv = denseInverse(invertLower(cholesky(Float64Array.from(M.flat()), 3), 3), 3);
    expect(effectiveDof(inv, 3, tiny, unweighted, rows.length)).toBeCloseTo(rows.length - 3, 6);
  });

  it("sandwichQuad equals xᵀA⁻¹(κXᵀW²X + Λ)A⁻¹x for sparse and dense x", () => {
    const kappa = 0.6;
    const C = XtW2X.map((r, i) => r.map((v, j) => kappa * v + (i === j ? lam[i] : 0)));
    const S = mm(mm(Ai, C), Ai);
    const cov = { n: 3, ainv: Ainv, lam, rows: design, kappa };
    const x: [number, number][] = [[0, 1], [2, -1]];
    const want = S[0][0] + S[2][2] - 2 * S[0][2];
    expect(sandwichQuad(cov, x)).toBeCloseTo(want, 12);
    expect(sandwichQuad(cov, Float64Array.from([1, 0, -1]))).toBeCloseTo(want, 12);
    // no data: the full prior variance Λ⁻¹
    const prior = { n: 3, ainv: Float64Array.from([1, 0, 0, 0, 2, 0, 0, 0, 0.5]), lam, rows: [], kappa };
    expect(sandwichQuad(prior, [[1, 1]])).toBeCloseTo(2, 12);
  });
});
