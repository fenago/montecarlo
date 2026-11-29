import { describe, expect, it } from "vitest";
import { cholesky, inverseDiagonal, invertLower, quadForm, solveWithLinv } from "./linalg";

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
