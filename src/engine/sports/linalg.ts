/**
 * Small dense linear algebra for symmetric positive-definite normal equations (n ≈ 140).
 * Cholesky A = L Lᵀ, then the explicit inverse factor L⁻¹ so that any quadratic form
 * xᵀA⁻¹x = ‖L⁻¹x‖² costs O(n·nnz(x)). Row-major Float64Array storage.
 */

/** In-place-free Cholesky. Throws if A is not (numerically) positive definite. */
export function cholesky(a: Float64Array, n: number): Float64Array {
  const l = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    const ri = i * n;
    for (let j = 0; j <= i; j++) {
      const rj = j * n;
      let s = a[ri + j];
      for (let k = 0; k < j; k++) s -= l[ri + k] * l[rj + k];
      if (i === j) {
        if (!(s > 0)) throw new Error(`cholesky: matrix not positive definite at ${i}`);
        l[ri + i] = Math.sqrt(s);
      } else l[ri + j] = s / l[rj + j];
    }
  }
  return l;
}

/** Inverse of a lower-triangular matrix (also lower-triangular). */
export function invertLower(l: Float64Array, n: number): Float64Array {
  const m = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    m[j * n + j] = 1 / l[j * n + j];
    for (let i = j + 1; i < n; i++) {
      let s = 0;
      const ri = i * n;
      for (let k = j; k < i; k++) s += l[ri + k] * m[k * n + j];
      m[ri + j] = -s / l[ri + i];
    }
  }
  return m;
}

/** Solve A x = b given A's inverse Cholesky factor: x = L⁻ᵀ (L⁻¹ b). */
export function solveWithLinv(linv: Float64Array, n: number, b: ArrayLike<number>): Float64Array {
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const ri = i * n;
    for (let k = 0; k <= i; k++) s += linv[ri + k] * b[k];
    z[i] = s;
  }
  const x = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let i = j; i < n; i++) s += linv[i * n + j] * z[i];
    x[j] = s;
  }
  return x;
}

/** xᵀ A⁻¹ x for a sparse x given as index → coefficient pairs. */
export function quadForm(linv: Float64Array, n: number, x: [number, number][]): number {
  if (x.length === 0) return 0;
  let lo = n;
  for (const [i] of x) lo = Math.min(lo, i);
  let s = 0;
  for (let r = lo; r < n; r++) {
    const rr = r * n;
    let z = 0;
    for (const [i, c] of x) if (i <= r) z += linv[rr + i] * c;
    s += z * z;
  }
  return s;
}

/** (A⁻¹)_ii for every i: squared column norms of L⁻¹. */
export function inverseDiagonal(linv: Float64Array, n: number): Float64Array {
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ri = i * n;
    for (let k = 0; k <= i; k++) d[k] += linv[ri + k] * linv[ri + k];
  }
  return d;
}
