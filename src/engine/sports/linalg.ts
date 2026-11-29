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

/** Dense A⁻¹ (row-major, symmetric) from the inverse Cholesky factor: A⁻¹ = L⁻ᵀL⁻¹. O(n³/3). */
export function denseInverse(linv: Float64Array, n: number): Float64Array {
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = 0;
      for (let k = i; k < n; k++) s += linv[k * n + i] * linv[k * n + j];
      out[i * n + j] = s;
      out[j * n + i] = s;
    }
  return out;
}

/** One weighted design row of a ridge fit: sparse x_g and its squared weight w_g². */
export interface DesignRow {
  x: [number, number][];
  w2: number;
}

/**
 * Bayes-risk ("sandwich") covariance of a weighted ridge fit, unscaled by σ²:
 *   S = A⁻¹(κ·XᵀW²X + Λ)A⁻¹,   A = XᵀWX + Λ.
 * With homoscedastic noise and β drawn from the ridge prior, σ²S is the exact MSE of β̂ (κ = 1). κ scales the
 * data part only; the prior part Λ is never scaled, so a team with no games keeps its full prior variance.
 * Stored implicitly (A⁻¹, Λ, the rows) so that xᵀSx = κ Σ_g w_g² (x_gᵀv)² + vᵀΛv with v = A⁻¹x.
 */
export interface SandwichCov {
  n: number;
  ainv: Float64Array;
  lam: Float64Array; // diag(Λ)
  rows: DesignRow[];
  kappa: number;
}

/** v = A⁻¹x for a sparse x. */
export function applyInverse(ainv: Float64Array, n: number, x: readonly [number, number][]): Float64Array {
  const v = new Float64Array(n);
  for (const [j, c] of x) for (let i = 0; i < n; i++) v[i] += ainv[i * n + j] * c;
  return v;
}

/** xᵀSx for the sandwich covariance; x may be sparse pairs or a dense vector. */
export function sandwichQuad(cov: SandwichCov, x: readonly [number, number][] | Float64Array): number {
  const { n, ainv, lam, rows, kappa } = cov;
  let v: Float64Array;
  if (x instanceof Float64Array) {
    v = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      const ri = i * n;
      for (let j = 0; j < n; j++) s += ainv[ri + j] * x[j];
      v[i] = s;
    }
  } else {
    if (x.length === 0) return 0;
    v = applyInverse(ainv, n, x);
  }
  let data = 0;
  for (const r of rows) {
    let z = 0;
    for (const [j, c] of r.x) z += c * v[j];
    data += r.w2 * z * z;
  }
  let prior = 0;
  for (let i = 0; i < n; i++) prior += lam[i] * v[i] * v[i];
  return kappa * data + prior;
}

/**
 * Exact effective residual degrees of freedom of a weighted ridge fit with homoscedastic noise:
 *   E[Σ w_g e_g²] = σ²·ν_eff,   ν_eff = Σw − 2·tr(A⁻¹XᵀW²X) + tr(A⁻¹XᵀW²X·A⁻¹XᵀWX).
 * Using XᵀWX = A − Λ this is Σw − tr(A⁻¹XᵀW²X) − Σ_i Λ_ii (A⁻¹XᵀW²XA⁻¹)_ii, computed row by row in
 * O(G·n·nnz). `sumW` is Σ_g w_g.
 */
export function effectiveDof(ainv: Float64Array, n: number, lam: Float64Array, rows: readonly DesignRow[], sumW: number): number {
  let t1 = 0;
  let t3 = 0;
  for (const r of rows) {
    let q = 0;
    for (const [i, ci] of r.x) for (const [j, cj] of r.x) q += ci * cj * ainv[i * n + j];
    t1 += r.w2 * q;
    let s = 0;
    for (let i = 0; i < n; i++) {
      if (lam[i] === 0) continue;
      let z = 0;
      const ri = i * n;
      for (const [j, c] of r.x) z += ainv[ri + j] * c;
      s += lam[i] * z * z;
    }
    t3 += r.w2 * s;
  }
  return sumW - t1 - t3;
}

/**
 * Expected squared shrinkage bias of a ridge fit, in units of σ² (statistician C4):
 *   E[Σ_g w_g e_g²] = σ²·(ν_eff + B),   B = Σ_i Λ_ii (A⁻¹XᵀWXA⁻¹)_ii
 * when β is drawn from the ridge prior N(p, σ²Λ⁻¹) — the same assumption the Bayes-risk sandwich makes.
 * With XᵀWX = A − Λ, (A⁻¹XᵀWXA⁻¹)_ii = (A⁻¹)_ii − Σ_j Λ_jj (A⁻¹)_ij², so B costs O(n²) from A⁻¹ and Λ.
 * Unpenalised parameters (Λ_ii = 0) contribute nothing.
 */
export function shrinkageBiasDof(ainv: Float64Array, n: number, lam: Float64Array): number {
  let t = 0;
  for (let i = 0; i < n; i++) {
    if (lam[i] === 0) continue;
    const ri = i * n;
    let q = ainv[ri + i];
    for (let j = 0; j < n; j++) if (lam[j] !== 0) q -= lam[j] * ainv[ri + j] * ainv[ri + j];
    t += lam[i] * q;
  }
  return t;
}
