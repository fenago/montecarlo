import type { DistributionV2, Truncate } from "./types";
import type { Rng } from "./rng";

/**
 * Samplers, CDFs and quantile functions for every DistributionV2 family (robust-modeling.md §3.1, §3.4, §5.2).
 *
 * Conventions (shared with the UI / proposer):
 *  - Parameters are sanitised, never rejected: min > max is swapped, mode is clamped into [min, max],
 *    sd <= 0 or min == max degenerates to a constant.
 *  - lognormal is parameterised by its arithmetic mean/sd; mean <= 0 falls back to a normal.
 *  - `truncate` is a proper (re-normalised) truncation for normal, lognormal, gamma and studentT, done by inverse CDF.
 *    For empirical draws: unsmoothed → resample only the values inside the bounds; smoothed → reflect at the bounds.
 *  - v2-shim: the deprecated v1 `normal.truncateAtZero` keeps its v1 meaning (a clamp max(0, x), a point mass at 0)
 *    until simulate calls migrateSpec in wave 2; migrateSpec turns it into `truncate: { lower: 0 }`. When both are
 *    present `truncate` wins.
 *  - Empirical families read the column through an `EmpiricalSource` that returns the column's values sorted ascending.
 */

/** Column → its numeric values, sorted ascending. Return the same array object on every call (stats are cached on it). */
export type EmpiricalSource = (column: string) => ArrayLike<number>;

const SQRT2PI = Math.sqrt(2 * Math.PI);
const LN_SQRT2PI = 0.5 * Math.log(2 * Math.PI);

/** Uniform on the open interval (0, 1): never exactly 0, so inverse-CDF draws never sit on a truncation bound. */
export function openUniform(rng: Rng): number {
  return rng.next() + 1 / 8589934592; // rng.next() is k / 2^32; adding 2^-33 maps it to (0, 1)
}

// ---------------------------------------------------------------------------------------------------------------------
// Special functions
// ---------------------------------------------------------------------------------------------------------------------

export function normPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / SQRT2PI;
}

/**
 * Standard normal CDF. |z| < 3: Hart (1968) rational approximation as given by West (2005), "Better approximations
 * to cumulative normal functions" (absolute error ~1e-15, so relative < 1e-11 there). |z| ≥ 3: Laplace's continued
 * fraction Φ(−x) = φ(x) / (x + 1/(x + 2/(x + 3/(x + …)))) evaluated backwards over 120 terms (full double precision,
 * checked against mpmath). Relative precision holds in the lower tail; use Φ(−z) for upper-tail probabilities.
 */
export function normCdf(z: number): number {
  if (Number.isNaN(z)) return NaN;
  const x = Math.abs(z);
  let c: number;
  if (x > 38.5) c = 0;
  else if (x >= 3) {
    let t = x;
    for (let k = 120; k >= 1; k--) t = x + k / t;
    c = normPdf(x) / t;
  } else {
    const e = Math.exp(-0.5 * x * x);
    let b = 3.52624965998911e-2 * x + 0.700383064443688;
    b = b * x + 6.37396220353165;
    b = b * x + 33.912866078383;
    b = b * x + 112.079291497871;
    b = b * x + 221.213596169931;
    b = b * x + 220.206867912376;
    c = e * b;
    b = 8.83883476483184e-2 * x + 1.75566716318264;
    b = b * x + 16.064177579207;
    b = b * x + 86.7807322029461;
    b = b * x + 296.564248779674;
    b = b * x + 637.333633378831;
    b = b * x + 793.826512519948;
    b = b * x + 440.413735824752;
    c /= b;
  }
  return z > 0 ? 1 - c : c;
}

/**
 * Inverse standard normal CDF: Acklam (2003) rational approximation (relative error < 1.15e-9) followed by one Halley
 * refinement step against normCdf, giving close to full double precision. p ≤ 0 → −∞, p ≥ 1 → +∞.
 */
export function normQuantile(p: number): number {
  if (Number.isNaN(p)) return NaN;
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  let x: number;
  if (p < plow) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= 1 - plow) {
    const q = p - 0.5;
    const r = q * q;
    x = ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  // Halley step. In the upper half work with the survival function so the residual keeps its precision.
  const e = x <= 0 ? normCdf(x) - p : (1 - p) - normCdf(-x);
  const pdf = normPdf(x);
  if (pdf > 0 && Number.isFinite(e)) {
    const u = e / pdf;
    x = x - u / (1 + (x * u) / 2);
  }
  return x;
}

/** ln Γ(x) for x > 0 (Lanczos, g = 7, n = 9; ~1e-15 relative). */
export function lnGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  const g = 7;
  const coef = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  const xx = x - 1;
  let a = coef[0];
  const t = xx + g + 0.5;
  for (let i = 1; i < 9; i++) a += coef[i] / (xx + i);
  return LN_SQRT2PI + (xx + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Digamma ψ(x), x > 0 (recurrence to x ≥ 6, then the asymptotic series). */
export function digamma(x: number): number {
  let r = 0;
  while (x < 6) {
    r -= 1 / x;
    x += 1;
  }
  const f = 1 / (x * x);
  return r + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132))));
}

/** Trigamma ψ′(x), x > 0. */
export function trigamma(x: number): number {
  let r = 0;
  while (x < 6) {
    r += 1 / (x * x);
    x += 1;
  }
  const f = 1 / (x * x);
  return r + 1 / x + f / 2 + (f / x) * (1 / 6 - f * (1 / 30 - f * (1 / 42 - f / 30)));
}

/** Regularised lower incomplete gamma P(a, x) and upper Q(a, x) = 1 − P (Numerical Recipes §6.2). */
export function gammaP(a: number, x: number): number {
  if (!(x > 0)) return 0;
  if (x === Infinity) return 1;
  return x < a + 1 ? gammaSeries(a, x) : 1 - gammaCf(a, x);
}
export function gammaQ(a: number, x: number): number {
  if (!(x > 0)) return 1;
  if (x === Infinity) return 0;
  return x < a + 1 ? 1 - gammaSeries(a, x) : gammaCf(a, x);
}
function gammaSeries(a: number, x: number): number {
  let ap = a;
  let sum = 1 / a;
  let del = sum;
  for (let n = 0; n < 1000; n++) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * 1e-16) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - lnGamma(a));
}
function gammaCf(a: number, x: number): number {
  const FPMIN = 1e-300;
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return Math.exp(-x + a * Math.log(x) - lnGamma(a)) * h;
}

/** Regularised incomplete beta I_x(a, b) (Numerical Recipes §6.4, continued fraction). */
export function betaI(a: number, b: number, x: number): number {
  if (!(x > 0)) return 0;
  if (x >= 1) return 1;
  const lbt = lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log1p(-x);
  const bt = Math.exp(lbt);
  if (x < (a + 1) / (a + b + 2)) return (bt * betaCf(a, b, x)) / a;
  return 1 - (bt * betaCf(b, a, 1 - x)) / b;
}
function betaCf(a: number, b: number, x: number): number {
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m < 1000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return h;
}

/**
 * Safeguarded Newton for F(x) = u on a bracket [lo, hi] (F increasing). Falls back to bisection whenever the Newton
 * step leaves the bracket. Infinite brackets are expanded from x0 first.
 */
function invertCdf(F: (x: number) => number, f: (x: number) => number, u: number, lo: number, hi: number, x0: number): number {
  if (!Number.isFinite(hi)) {
    let step = Math.max(1, Math.abs(x0));
    hi = x0 + step;
    for (let i = 0; i < 200 && F(hi) < u; i++) {
      lo = Math.max(lo, hi);
      step *= 2;
      hi = x0 + step;
    }
  }
  if (!Number.isFinite(lo)) {
    let step = Math.max(1, Math.abs(x0));
    lo = x0 - step;
    for (let i = 0; i < 200 && F(lo) > u; i++) {
      hi = Math.min(hi, lo);
      step *= 2;
      lo = x0 - step;
    }
  }
  let x = Math.min(hi, Math.max(lo, x0));
  for (let i = 0; i < 200; i++) {
    const fx = F(x) - u;
    if (fx === 0) return x;
    if (fx < 0) lo = x;
    else hi = x;
    const dens = f(x);
    let nx = dens > 0 ? x - fx / dens : NaN;
    if (!(nx > lo && nx < hi)) nx = 0.5 * (lo + hi);
    if (Math.abs(nx - x) <= 1e-15 * Math.max(1, Math.abs(x)) || hi - lo <= 1e-15 * Math.max(1, Math.abs(x))) return nx;
    x = nx;
  }
  return x;
}

/** Quantile of Gamma(shape k, scale 1). Wilson–Hilferty start, safeguarded Newton on P(k, x). */
export function gammaQuantile(k: number, u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return Infinity;
  const z = normQuantile(u);
  let x0 = k * Math.pow(1 - 1 / (9 * k) + z / (3 * Math.sqrt(k)), 3);
  if (!(x0 > 0)) x0 = Math.pow(u * Math.exp(lnGamma(k + 1)), 1 / k); // small-x approximation P ≈ x^k / Γ(k+1)
  const lg = lnGamma(k);
  const pdf = (x: number) => (x > 0 ? Math.exp((k - 1) * Math.log(x) - x - lg) : 0);
  // Upper half: invert Q for precision.
  if (u > 0.5) return invertCdf((x) => 1 - gammaQ(k, x), pdf, u, 0, Infinity, x0);
  return invertCdf((x) => gammaP(k, x), pdf, u, 0, Infinity, x0);
}

/** Quantile of Beta(a, b), started at the mean, safeguarded Newton on I_x(a, b). */
export function betaQuantile(a: number, b: number, u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const lb = lnGamma(a + b) - lnGamma(a) - lnGamma(b);
  const pdf = (x: number) => (x > 0 && x < 1 ? Math.exp(lb + (a - 1) * Math.log(x) + (b - 1) * Math.log1p(-x)) : 0);
  return invertCdf((x) => betaI(a, b, x), pdf, u, 0, 1, a / (a + b));
}

/** Student-t CDF with df degrees of freedom. */
export function studentTCdf(t: number, df: number): number {
  if (!Number.isFinite(t)) return t > 0 ? 1 : 0;
  const x = df / (df + t * t);
  const tail = 0.5 * betaI(df / 2, 0.5, x); // P(T > |t|)
  return t > 0 ? 1 - tail : tail;
}

export function studentTPdf(t: number, df: number): number {
  return Math.exp(lnGamma((df + 1) / 2) - lnGamma(df / 2) - 0.5 * Math.log(df * Math.PI) - ((df + 1) / 2) * Math.log1p((t * t) / df));
}

/** Student-t quantile via the incomplete-beta inverse, with the branch that keeps precision near the median. */
export function studentTQuantile(u: number, df: number): number {
  if (u <= 0) return -Infinity;
  if (u >= 1) return Infinity;
  if (u === 0.5) return 0;
  const upper = u > 0.5;
  const p = upper ? 2 * (1 - u) : 2 * u; // P(|T| > t)
  let t: number;
  if (p > 0.5) {
    // y = 1 − x = t²/(df + t²) solves I_y(1/2, df/2) = 1 − p (small y, precise)
    const y = betaQuantile(0.5, df / 2, 1 - p);
    t = Math.sqrt((df * y) / (1 - y));
  } else {
    const x = betaQuantile(df / 2, 0.5, p);
    t = Math.sqrt((df * (1 - x)) / x);
  }
  // Polish with Newton on the CDF (cheap, and removes the conditioning loss of the beta inverse).
  for (let i = 0; i < 2; i++) {
    const tt = upper ? t : -t;
    const pdf = studentTPdf(tt, df);
    if (!(pdf > 0)) break;
    const err = upper ? 1 - studentTCdf(-tt, df) - u : studentTCdf(tt, df) - u;
    t -= (upper ? err : -err) / pdf;
  }
  return upper ? t : -t;
}

// ---------------------------------------------------------------------------------------------------------------------
// Basic samplers
// ---------------------------------------------------------------------------------------------------------------------

/** Gamma(shape, 1) via Marsaglia–Tsang (2000); shape < 1 uses the u^(1/shape) boost. */
export function sampleGamma(shape: number, rng: Rng): number {
  if (shape < 1) {
    const u = 1 - rng.next();
    return sampleGamma(shape + 1, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = rng.normal();
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = 1 - rng.next();
    const x2 = x * x;
    if (u < 1 - 0.0331 * x2 * x2) return d * v;
    if (Math.log(u) < 0.5 * x2 + d * (1 - v + Math.log(v))) return d * v;
  }
}

/** Beta(a, b) = X / (X + Y) with X ~ Gamma(a), Y ~ Gamma(b). */
export function sampleBeta(a: number, b: number, rng: Rng): number {
  const x = sampleGamma(a, rng);
  const y = sampleGamma(b, rng);
  return x / (x + y);
}

/** χ²(df) = 2·Gamma(df/2). */
export function sampleChiSquare(df: number, rng: Rng): number {
  return 2 * sampleGamma(df / 2, rng);
}

/** Standard Student-t: Z / √(χ²_df / df). */
export function sampleStudentT(df: number, rng: Rng): number {
  return rng.normal() / Math.sqrt(sampleChiSquare(df, rng) / df);
}

function orderThree(min: number, mode: number, max: number): [number, number, number] {
  let a = min;
  let b = max;
  if (a > b) [a, b] = [b, a];
  const m = Math.min(b, Math.max(a, mode));
  return [a, m, b];
}

/** Triangular(min, mode, max) by inverse CDF. */
export function sampleTriangular(min: number, mode: number, max: number, rng: Rng): number {
  const [a, m, b] = orderThree(min, mode, max);
  if (b === a) return a;
  return triangularQuantile(a, m, b, rng.next());
}

function triangularQuantile(a: number, m: number, b: number, u: number): number {
  const fc = (m - a) / (b - a);
  return u < fc ? a + Math.sqrt(u * (b - a) * (m - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - m));
}

/** PERT shape parameters with λ = 4: α = 1 + 4(m−a)/(b−a), β = 1 + 4(b−m)/(b−a). */
export function pertShape(a: number, m: number, b: number): { alpha: number; beta: number } {
  return { alpha: 1 + (4 * (m - a)) / (b - a), beta: 1 + (4 * (b - m)) / (b - a) };
}

/** PERT(min, mode, max) with λ = 4: x = a + Beta(α, β)(b − a). */
export function samplePert(min: number, mode: number, max: number, rng: Rng): number {
  const [a, m, b] = orderThree(min, mode, max);
  if (b === a) return a;
  const { alpha, beta } = pertShape(a, m, b);
  return a + sampleBeta(alpha, beta, rng) * (b - a);
}

/** μ, σ of the underlying normal for a lognormal with arithmetic mean m > 0 and sd s. */
export function lognormalParams(mean: number, sd: number): { mu: number; sigma: number } {
  const sigma2 = Math.log(1 + (sd * sd) / (mean * mean));
  return { mu: Math.log(mean) - sigma2 / 2, sigma: Math.sqrt(sigma2) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Truncated normal (§3.4)
// ---------------------------------------------------------------------------------------------------------------------

/** Standardised bounds [a, b] of a truncation; missing bounds are ±∞. */
function stdBounds(mean: number, sd: number, t?: Truncate): [number, number] {
  const a = t?.lower !== undefined && Number.isFinite(t.lower) ? (t.lower - mean) / sd : -Infinity;
  const b = t?.upper !== undefined && Number.isFinite(t.upper) ? (t.upper - mean) / sd : Infinity;
  return a <= b ? [a, b] : [b, a];
}

/** Quantile of the standard normal truncated to [a, b]. Uses survival functions in the right tail for precision. */
function truncStdNormQuantile(a: number, b: number, u: number): number {
  if (a === -Infinity && b === Infinity) return normQuantile(u);
  let z: number;
  if (a > 0) {
    const sa = normCdf(-a);
    const sb = normCdf(-b);
    if (sa < 1e-300) return a - Math.log1p(-u) / a; // far tail: exponential approximation
    z = -normQuantile(sa - u * (sa - sb));
  } else {
    const pa = normCdf(a);
    const pb = normCdf(b);
    if (pb < 1e-300) return b + Math.log(u) / -b; // far left tail (b ≪ 0): mirror of the above
    z = normQuantile(pa + u * (pb - pa));
  }
  return Math.min(b, Math.max(a, z));
}

function truncStdNormCdf(a: number, b: number, z: number): number {
  if (z <= a) return 0;
  if (z >= b) return 1;
  if (a > 0) {
    const sa = normCdf(-a);
    return (sa - normCdf(-z)) / (sa - normCdf(-b));
  }
  const pa = normCdf(a);
  return (normCdf(z) - pa) / (normCdf(b) - pa);
}

/** E[Z | a ≤ Z ≤ b] for a standard normal. */
function truncStdNormMean(a: number, b: number): number {
  const mass = a > 0 ? normCdf(-a) - normCdf(-b) : normCdf(b) - normCdf(a);
  const pa = Number.isFinite(a) ? normPdf(a) : 0;
  const pb = Number.isFinite(b) ? normPdf(b) : 0;
  if (!(mass > 0)) return Number.isFinite(a) ? a : b;
  return (pa - pb) / mass;
}

/**
 * Proper truncated normal by inverse CDF: u ~ U(Φ(α), Φ(β)) on the open interval, x = μ + σΦ⁻¹(u). Never returns a
 * bound exactly unless the window has (numerically) no mass. sd ≤ 0 → the mean clamped into the bounds.
 */
export function sampleTruncatedNormal(mean: number, sd: number, t: Truncate, rng: Rng): number {
  if (!(sd > 0)) return clampTo(mean, t);
  const [a, b] = stdBounds(mean, sd, t);
  return mean + sd * truncStdNormQuantile(a, b, openUniform(rng));
}

function clampTo(x: number, t?: Truncate): number {
  if (t?.lower !== undefined && x < t.lower) x = t.lower;
  if (t?.upper !== undefined && x > t.upper) x = t.upper;
  return x;
}

function hasBounds(t?: Truncate): t is Truncate {
  return !!t && ((t.lower !== undefined && Number.isFinite(t.lower)) || (t.upper !== undefined && Number.isFinite(t.upper)));
}

/** Truncation on the log scale for positive families: bounds ≤ 0 mean "no lower bound". */
function logBounds(t?: Truncate): Truncate | undefined {
  if (!hasBounds(t)) return undefined;
  const out: Truncate = {};
  if (t.lower !== undefined && t.lower > 0) out.lower = Math.log(t.lower);
  if (t.upper !== undefined) out.upper = t.upper > 0 ? Math.log(t.upper) : -Infinity;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Empirical helpers (plain, discrete, smoothed)
// ---------------------------------------------------------------------------------------------------------------------

/** Kernel parameters of the shrunk Silverman KDE: x* = x̄ + (x_J − x̄ + hZ)/c, c = √(1 + h²/s²). */
interface KdeStats {
  n: number;
  mean: number;
  sd: number;
  h: number;
  c: number;
}

const kdeCache = new WeakMap<object, KdeStats>();

/** Silverman bandwidth h = 0.9·min(s, IQR/1.34)·n^(−1/5) (falls back to s when the IQR is 0). */
export function silvermanBandwidth(sorted: ArrayLike<number>): number {
  const n = sorted.length;
  if (n < 2) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += sorted[i];
  mean /= n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (sorted[i] - mean) ** 2;
  const s = Math.sqrt(ss / (n - 1));
  const iqr = sortedQuantile(sorted, 0.75) - sortedQuantile(sorted, 0.25);
  const spread = iqr > 0 ? Math.min(s, iqr / 1.34) : s;
  return 0.9 * spread * Math.pow(n, -0.2);
}

/** Linear-interpolation (type 7) quantile of sorted values. */
export function sortedQuantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const pos = (n - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function kdeStats(sorted: ArrayLike<number>): KdeStats {
  const key = sorted as unknown as object;
  const hit = typeof key === "object" && key !== null ? kdeCache.get(key) : undefined;
  if (hit && hit.n === sorted.length) return hit;
  const n = sorted.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += sorted[i];
  mean /= n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (sorted[i] - mean) ** 2;
  const sd = n > 1 ? Math.sqrt(ss / (n - 1)) : 0;
  const h = silvermanBandwidth(sorted);
  const c = sd > 0 ? Math.sqrt(1 + (h * h) / (sd * sd)) : 1;
  const st = { n, mean, sd, h, c };
  if (typeof key === "object" && key !== null) kdeCache.set(key, st);
  return st;
}

/** First index i with sorted[i] >= x (lower bound). */
function lowerBound(sorted: ArrayLike<number>, x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
/** First index i with sorted[i] > x (upper bound). */
function upperBound(sorted: ArrayLike<number>, x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Index range [i0, i1) of the values inside the truncation bounds (the whole column if none is inside). */
function empiricalRange(sorted: ArrayLike<number>, t?: Truncate): [number, number] {
  if (!hasBounds(t)) return [0, sorted.length];
  const i0 = t.lower !== undefined && Number.isFinite(t.lower) ? lowerBound(sorted, t.lower) : 0;
  const i1 = t.upper !== undefined && Number.isFinite(t.upper) ? upperBound(sorted, t.upper) : sorted.length;
  return i1 > i0 ? [i0, i1] : [0, sorted.length];
}

/** Fold x into [lo, hi] by reflection (repeated, so it always lands inside). */
function reflect(x: number, t?: Truncate): number {
  if (!hasBounds(t)) return x;
  const lo = t.lower !== undefined && Number.isFinite(t.lower) ? t.lower : -Infinity;
  const hi = t.upper !== undefined && Number.isFinite(t.upper) ? t.upper : Infinity;
  if (lo === hi) return lo;
  for (let i = 0; i < 64; i++) {
    if (x < lo) x = 2 * lo - x;
    else if (x > hi) x = 2 * hi - x;
    else return x;
  }
  return Math.min(hi, Math.max(lo, x));
}

function smoothCdf(sorted: ArrayLike<number>, x: number, t?: Truncate): number {
  const k = kdeStats(sorted);
  const tau = k.h / k.c;
  const n = sorted.length;
  const lo = t?.lower !== undefined && Number.isFinite(t.lower) ? t.lower : -Infinity;
  const hi = t?.upper !== undefined && Number.isFinite(t.upper) ? t.upper : Infinity;
  if (x < lo) return 0;
  if (x >= hi) return 1;
  if (!(tau > 0)) {
    return upperBound(sorted, x) / n;
  }
  // Reflection (one fold per side): F_r(x) = F(x) − F(2lo − x) + 1 − F(2hi − x)
  let s = 0;
  for (let i = 0; i < n; i++) {
    const mu = k.mean + (sorted[i] - k.mean) / k.c;
    s += normCdf((x - mu) / tau);
    if (lo > -Infinity) s -= normCdf((2 * lo - x - mu) / tau);
    if (hi < Infinity) s += normCdf((mu - (2 * hi - x)) / tau);
  }
  return Math.min(1, Math.max(0, s / n));
}

function smoothPdf(sorted: ArrayLike<number>, x: number, t?: Truncate): number {
  const k = kdeStats(sorted);
  const tau = k.h / k.c;
  const n = sorted.length;
  const lo = t?.lower !== undefined && Number.isFinite(t.lower) ? t.lower : -Infinity;
  const hi = t?.upper !== undefined && Number.isFinite(t.upper) ? t.upper : Infinity;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const mu = k.mean + (sorted[i] - k.mean) / k.c;
    s += normPdf((x - mu) / tau);
    if (lo > -Infinity) s += normPdf((2 * lo - x - mu) / tau);
    if (hi < Infinity) s += normPdf((2 * hi - x - mu) / tau);
  }
  return s / (n * tau);
}

function smoothQuantile(sorted: ArrayLike<number>, u: number, t?: Truncate): number {
  const k = kdeStats(sorted);
  const tau = k.h / k.c;
  const n = sorted.length;
  if (!(tau > 0)) return sorted[Math.min(n - 1, Math.max(0, Math.ceil(u * n - 1e-9) - 1))];
  const lo0 = k.mean + (sorted[0] - k.mean) / k.c - 12 * tau;
  const hi0 = k.mean + (sorted[n - 1] - k.mean) / k.c + 12 * tau;
  const lo = Math.max(lo0, t?.lower ?? -Infinity);
  const hi = Math.min(hi0, t?.upper ?? Infinity);
  if (u <= 0) return lo;
  if (u >= 1) return hi;
  return invertCdf((x) => smoothCdf(sorted, x, t), (x) => smoothPdf(sorted, x, t), u, lo, hi, sortedQuantile(sorted, u));
}

function needColumn(empirical: EmpiricalSource | undefined, column: string): ArrayLike<number> {
  if (!empirical) throw new Error(`There's no data to replay for the column '${column}'.`);
  const vals = empirical(column);
  if (!vals || vals.length === 0) throw new Error(`The column '${column}' has no numbers to replay.`);
  return vals;
}

// ---------------------------------------------------------------------------------------------------------------------
// The three entry points: sampleDistribution, cdf, quantile
// ---------------------------------------------------------------------------------------------------------------------

function assertNever(x: never): never {
  throw new Error(`Unknown distribution type '${(x as { type?: string }).type}'.`);
}

/** One draw from d. Empirical families read the column through `empirical` (sorted values). */
export function sampleDistribution(d: DistributionV2, rng: Rng, empirical?: EmpiricalSource): number {
  switch (d.type) {
    case "constant":
      return d.value;
    case "normal": {
      if (hasBounds(d.truncate)) return sampleTruncatedNormal(d.mean, d.sd, d.truncate, rng);
      const x = d.sd > 0 ? d.mean + d.sd * rng.normal() : d.mean;
      return d.truncateAtZero && x < 0 ? 0 : x; // v2-shim: v1 clamp semantics
    }
    case "lognormal": {
      if (!(d.mean > 0)) {
        // fallback: normal with the same mean/sd (v1 convention)
        if (hasBounds(d.truncate)) return sampleTruncatedNormal(d.mean, d.sd, d.truncate, rng);
        return d.sd > 0 ? d.mean + d.sd * rng.normal() : d.mean;
      }
      if (!(d.sd > 0)) return clampTo(d.mean, d.truncate);
      const { mu, sigma } = lognormalParams(d.mean, d.sd);
      const lb = logBounds(d.truncate);
      if (lb) return Math.exp(sampleTruncatedNormal(mu, sigma, lb, rng));
      return Math.exp(mu + sigma * rng.normal());
    }
    case "gamma": {
      if (!(d.shape > 0) || !(d.scale > 0)) return clampTo(Math.max(0, d.shape * d.scale), d.truncate);
      if (hasBounds(d.truncate)) return quantile(d, openUniform(rng));
      return d.scale * sampleGamma(d.shape, rng);
    }
    case "studentT": {
      if (!(d.scale > 0) || !(d.df > 0)) return quantile(d, 0.5);
      if (hasBounds(d.truncate)) return quantile(d, openUniform(rng));
      const y = d.mean + d.scale * sampleStudentT(d.df, rng);
      return d.logScale ? Math.exp(y) : y;
    }
    case "triangular":
      return sampleTriangular(d.min, d.mode, d.max, rng);
    case "pert":
      return samplePert(d.min, d.mode, d.max, rng);
    case "uniform": {
      const a = Math.min(d.min, d.max);
      const b = Math.max(d.min, d.max);
      return a + (b - a) * rng.next();
    }
    case "empirical": {
      const vals = needColumn(empirical, d.column);
      if (d.smooth && !d.discrete) {
        const k = kdeStats(vals);
        const j = vals[Math.floor(rng.next() * vals.length)];
        const x = k.mean + (j - k.mean + k.h * rng.normal()) / k.c;
        return reflect(x, d.truncate);
      }
      const [i0, i1] = empiricalRange(vals, d.truncate);
      return vals[i0 + Math.floor(rng.next() * (i1 - i0))];
    }
    default:
      return assertNever(d);
  }
}

/** Untruncated CDF of a parametric family (helper for the generic truncation). */
function baseCdf(d: DistributionV2, x: number): number {
  switch (d.type) {
    case "gamma":
      return gammaP(d.shape, x / d.scale);
    case "studentT": {
      const y = d.logScale ? (x > 0 ? Math.log(x) : -Infinity) : x;
      return studentTCdf((y - d.mean) / d.scale, d.df);
    }
    default:
      throw new Error("baseCdf: unsupported");
  }
}
function baseQuantile(d: DistributionV2, u: number): number {
  switch (d.type) {
    case "gamma":
      return d.scale * gammaQuantile(d.shape, u);
    case "studentT": {
      const y = d.mean + d.scale * studentTQuantile(u, d.df);
      return d.logScale ? Math.exp(y) : y;
    }
    default:
      throw new Error("baseQuantile: unsupported");
  }
}

/** Generic proper truncation for gamma / studentT: F_t(x) = (F(x) − F(lo)) / (F(hi) − F(lo)). */
function truncMass(d: DistributionV2, t?: Truncate): [number, number] {
  const lo = t?.lower !== undefined && Number.isFinite(t.lower) ? baseCdf(d, t.lower) : 0;
  const hi = t?.upper !== undefined && Number.isFinite(t.upper) ? baseCdf(d, t.upper) : 1;
  return [lo, hi];
}

/** P(X ≤ x). */
export function cdf(d: DistributionV2, x: number, empirical?: EmpiricalSource): number {
  if (Number.isNaN(x)) return NaN;
  switch (d.type) {
    case "constant":
      return x >= d.value ? 1 : 0;
    case "normal": {
      if (!(d.sd > 0)) return x >= clampTo(d.mean, d.truncate) ? 1 : 0;
      if (hasBounds(d.truncate)) {
        const [a, b] = stdBounds(d.mean, d.sd, d.truncate);
        return truncStdNormCdf(a, b, (x - d.mean) / d.sd);
      }
      if (d.truncateAtZero && x < 0) return 0; // v2-shim: clamp has an atom at 0
      return normCdf((x - d.mean) / d.sd);
    }
    case "lognormal": {
      if (!(d.mean > 0)) return cdf({ type: "normal", mean: d.mean, sd: d.sd, truncate: d.truncate }, x);
      if (!(d.sd > 0)) return x >= clampTo(d.mean, d.truncate) ? 1 : 0;
      if (!(x > 0)) return 0;
      const { mu, sigma } = lognormalParams(d.mean, d.sd);
      const lb = logBounds(d.truncate);
      const z = (Math.log(x) - mu) / sigma;
      if (lb) {
        const [a, b] = stdBounds(mu, sigma, lb);
        return truncStdNormCdf(a, b, z);
      }
      return normCdf(z);
    }
    case "gamma":
    case "studentT": {
      if (d.type === "gamma" && (!(d.shape > 0) || !(d.scale > 0))) return x >= quantile(d, 0.5) ? 1 : 0;
      if (d.type === "studentT" && (!(d.scale > 0) || !(d.df > 0))) return x >= quantile(d, 0.5) ? 1 : 0;
      if (hasBounds(d.truncate)) {
        if (d.truncate.lower !== undefined && x < d.truncate.lower) return 0;
        if (d.truncate.upper !== undefined && x >= d.truncate.upper) return 1;
        const [lo, hi] = truncMass(d, d.truncate);
        return hi > lo ? Math.min(1, Math.max(0, (baseCdf(d, x) - lo) / (hi - lo))) : x >= quantile(d, 0.5) ? 1 : 0;
      }
      return baseCdf(d, x);
    }
    case "triangular": {
      const [a, m, b] = orderThree(d.min, d.mode, d.max);
      if (x < a) return 0;
      if (x >= b) return 1;
      if (b === a) return 1;
      if (x <= m) return m > a ? ((x - a) * (x - a)) / ((b - a) * (m - a)) : 0;
      return 1 - ((b - x) * (b - x)) / ((b - a) * (b - m));
    }
    case "pert": {
      const [a, m, b] = orderThree(d.min, d.mode, d.max);
      if (x < a) return 0;
      if (x >= b) return 1;
      if (b === a) return 1;
      const { alpha, beta } = pertShape(a, m, b);
      return betaI(alpha, beta, (x - a) / (b - a));
    }
    case "uniform": {
      const a = Math.min(d.min, d.max);
      const b = Math.max(d.min, d.max);
      if (x < a) return 0;
      if (x >= b) return 1;
      return (x - a) / (b - a);
    }
    case "empirical": {
      const vals = needColumn(empirical, d.column);
      if (d.smooth && !d.discrete) return smoothCdf(vals, x, d.truncate);
      const [i0, i1] = empiricalRange(vals, d.truncate);
      const k = Math.min(i1, Math.max(i0, upperBound(vals, x)));
      return (k - i0) / (i1 - i0);
    }
    default:
      return assertNever(d);
  }
}

/**
 * Inverse CDF: the smallest x with cdf(x) ≥ u (u clamped to [0, 1]). Used by the Gaussian copula (§5.2) and the
 * factor model (§5.3). Empirical (plain/discrete) is the type-1 inverse ECDF.
 */
export function quantile(d: DistributionV2, u: number, empirical?: EmpiricalSource): number {
  if (Number.isNaN(u)) return NaN;
  u = Math.min(1, Math.max(0, u));
  switch (d.type) {
    case "constant":
      return d.value;
    case "normal": {
      if (!(d.sd > 0)) return clampTo(d.mean, d.truncate);
      if (hasBounds(d.truncate)) {
        const [a, b] = stdBounds(d.mean, d.sd, d.truncate);
        return d.mean + d.sd * truncStdNormQuantile(a, b, u);
      }
      const x = d.mean + d.sd * normQuantile(u);
      return d.truncateAtZero && x < 0 ? 0 : x; // v2-shim
    }
    case "lognormal": {
      if (!(d.mean > 0)) return quantile({ type: "normal", mean: d.mean, sd: d.sd, truncate: d.truncate }, u);
      if (!(d.sd > 0)) return clampTo(d.mean, d.truncate);
      const { mu, sigma } = lognormalParams(d.mean, d.sd);
      const lb = logBounds(d.truncate);
      if (lb) {
        const [a, b] = stdBounds(mu, sigma, lb);
        return Math.exp(mu + sigma * truncStdNormQuantile(a, b, u));
      }
      return Math.exp(mu + sigma * normQuantile(u));
    }
    case "gamma":
    case "studentT": {
      if (d.type === "gamma" && (!(d.shape > 0) || !(d.scale > 0))) return clampTo(Math.max(0, d.shape * d.scale), d.truncate);
      if (d.type === "studentT" && (!(d.scale > 0) || !(d.df > 0))) return clampTo(d.logScale ? Math.exp(d.mean) : d.mean, d.truncate);
      if (hasBounds(d.truncate)) {
        const [lo, hi] = truncMass(d, d.truncate);
        const x = baseQuantile(d, lo + u * (hi - lo));
        return clampTo(x, d.truncate);
      }
      return baseQuantile(d, u);
    }
    case "triangular": {
      const [a, m, b] = orderThree(d.min, d.mode, d.max);
      if (b === a) return a;
      return triangularQuantile(a, m, b, u);
    }
    case "pert": {
      const [a, m, b] = orderThree(d.min, d.mode, d.max);
      if (b === a) return a;
      const { alpha, beta } = pertShape(a, m, b);
      return a + (b - a) * betaQuantile(alpha, beta, u);
    }
    case "uniform": {
      const a = Math.min(d.min, d.max);
      const b = Math.max(d.min, d.max);
      return a + (b - a) * u;
    }
    case "empirical": {
      const vals = needColumn(empirical, d.column);
      if (d.smooth && !d.discrete) return smoothQuantile(vals, u, d.truncate);
      const [i0, i1] = empiricalRange(vals, d.truncate);
      const m = i1 - i0;
      const k = Math.min(m - 1, Math.max(0, Math.ceil(u * m - 1e-9) - 1));
      return vals[i0 + k];
    }
    default:
      return assertNever(d);
  }
}

/**
 * A fast quantile function for repeated use (copula / factor draws). Closed-form families return the exact quantile;
 * families that need an iterative inverse (gamma, studentT, PERT, smoothed empirical) are tabulated on a 4,097-point
 * grid in the normal score z = Φ⁻¹(u) over [−5, 5] with linear interpolation (§5.2 allows a table; a z-grid keeps the
 * tails accurate). Beyond |z| > 5 (u < 2.9e-7) the exact inverse is used.
 */
export function quantileFunction(d: DistributionV2, empirical?: EmpiricalSource, points = 4097): (u: number) => number {
  const iterative =
    d.type === "gamma" || d.type === "studentT" || d.type === "pert" || (d.type === "empirical" && !!d.smooth && !d.discrete);
  if (!iterative) return (u) => quantile(d, u, empirical);
  const Z = 5;
  const m = points - 1;
  const step = (2 * Z) / m;
  const table = new Float64Array(points);
  for (let i = 0; i < points; i++) {
    const z = -Z + i * step;
    table[i] = quantile(d, z < 0 ? normCdf(z) : 1 - normCdf(-z), empirical);
  }
  return (u) => {
    const z = normQuantile(u);
    if (!(z > -Z && z < Z)) return quantile(d, u, empirical);
    const pos = (z + Z) / step;
    const i = Math.min(m - 1, Math.floor(pos));
    return table[i] + (table[i + 1] - table[i]) * (pos - i);
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Moments
// ---------------------------------------------------------------------------------------------------------------------

/** Mean by quadrature of the quantile function (midpoint rule on u; for bounded, truncated cases). */
function meanByQuadrature(d: DistributionV2, k = 4096): number {
  let s = 0;
  for (let i = 0; i < k; i++) s += quantile(d, (i + 0.5) / k);
  return s / k;
}

/**
 * Analytic mean of a distribution. null for empirical (depends on data) and when the mean does not exist (a studentT
 * with df ≤ 1, or a log-scale studentT without an upper bound, whose mean is infinite).
 */
export function distributionMean(d: DistributionV2): number | null {
  switch (d.type) {
    case "constant":
      return d.value;
    case "normal": {
      if (!(d.sd > 0)) return clampTo(d.mean, d.truncate);
      if (hasBounds(d.truncate)) {
        const [a, b] = stdBounds(d.mean, d.sd, d.truncate);
        return d.mean + d.sd * truncStdNormMean(a, b);
      }
      if (!d.truncateAtZero) return d.mean;
      // v2-shim: E[max(0, X)] = μΦ(μ/σ) + σφ(μ/σ)
      const z = d.mean / d.sd;
      return d.mean * normCdf(z) + d.sd * normPdf(z);
    }
    case "lognormal": {
      if (!(d.mean > 0)) return distributionMean({ type: "normal", mean: d.mean, sd: d.sd, truncate: d.truncate });
      const lb = logBounds(d.truncate);
      if (!lb || !(d.sd > 0)) return clampTo(d.mean, d.truncate);
      const { mu, sigma } = lognormalParams(d.mean, d.sd);
      const [a, b] = stdBounds(mu, sigma, lb);
      // E[X | a ≤ Z ≤ b] = m·[Φ(b − σ) − Φ(a − σ)] / [Φ(b) − Φ(a)]
      const num = a - sigma > 0 ? normCdf(-(a - sigma)) - normCdf(-(b - sigma)) : normCdf(b - sigma) - normCdf(a - sigma);
      const den = a > 0 ? normCdf(-a) - normCdf(-b) : normCdf(b) - normCdf(a);
      return den > 0 ? (d.mean * num) / den : clampTo(d.mean, d.truncate);
    }
    case "gamma": {
      if (!(d.shape > 0) || !(d.scale > 0)) return clampTo(Math.max(0, d.shape * d.scale), d.truncate);
      if (!hasBounds(d.truncate)) return d.shape * d.scale;
      const lo = Math.max(0, d.truncate.lower ?? 0) / d.scale;
      const hi = (d.truncate.upper ?? Infinity) / d.scale;
      const num = gammaP(d.shape + 1, hi) - gammaP(d.shape + 1, lo);
      const den = gammaP(d.shape, hi) - gammaP(d.shape, lo);
      return den > 0 ? (d.shape * d.scale * num) / den : quantile(d, 0.5);
    }
    case "studentT": {
      if (!(d.scale > 0) || !(d.df > 0)) return quantile(d, 0.5);
      const upperBounded = d.truncate?.upper !== undefined && Number.isFinite(d.truncate.upper);
      if (d.logScale && !upperBounded) return null; // E[e^T] = ∞
      if (!hasBounds(d.truncate)) return d.df > 1 ? d.mean : null;
      if (!d.logScale && d.df <= 1 && !(upperBounded && d.truncate.lower !== undefined)) return null;
      return meanByQuadrature(d);
    }
    case "triangular": {
      const [a, m, b] = orderThree(d.min, d.mode, d.max);
      return (a + m + b) / 3;
    }
    case "pert": {
      const [a, m, b] = orderThree(d.min, d.mode, d.max);
      return (a + 4 * m + b) / 6;
    }
    case "uniform":
      return (d.min + d.max) / 2;
    case "empirical":
      return null;
    default:
      return assertNever(d);
  }
}
