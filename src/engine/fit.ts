import type { Distribution, DistributionV2, FitFamily, FitReport, FitVerdict, ParamUncertainty, Truncate } from "./types";
import { createRng, type Rng } from "./rng";
import {
  cdf as distCdf,
  lnGamma,
  digamma,
  trigamma,
  normCdf,
  sampleChiSquare,
  sampleDistribution,
  sampleGamma,
  silvermanBandwidth,
  sortedQuantile,
  studentTQuantile,
} from "./distributions";

/**
 * v1 (kept until wave 4; v2 code uses `fitInput` below).
 * Default distribution for a numeric column (rules from the distribution-fitting skill):
 *  - n = 0 → constant 0; all values equal → constant
 *  - n < 8 → triangular(min, median, max)
 *  - all x ≥ 0 and skew > 0.75 → lognormal by moments (arithmetic mean/sd)
 *  - n ≥ 30 and (|skew| > 1.5 or bimodal) → empirical bootstrap (needs `column`; otherwise normal)
 *  - else → normal(mean, sd), truncated at 0 when all x ≥ 0
 */

interface Moments {
  n: number;
  mean: number;
  sd: number;
  skew: number;
  exKurt: number;
  min: number;
  max: number;
  median: number;
}

function moments(xs: number[]): Moments {
  const n = xs.length;
  const sorted = [...xs].sort((a, b) => a - b);
  const mean = xs.reduce((s, x) => s + x, 0) / n;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const x of xs) {
    const d = x - mean;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
  }
  m2 /= n;
  m3 /= n;
  m4 /= n;
  const sd = n > 1 ? Math.sqrt((m2 * n) / (n - 1)) : 0;
  const skew = m2 > 0 ? m3 / Math.pow(m2, 1.5) : 0;
  const exKurt = m2 > 0 ? m4 / (m2 * m2) - 3 : 0;
  const mid = Math.floor(n / 2);
  const median = n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { n, mean, sd, skew, exKurt, min: sorted[0], max: sorted[n - 1], median };
}

/**
 * Sarle's bimodality coefficient with small-sample correction; > 0.6 suggests bi/multi-modality.
 * (0.555 is the value for a uniform distribution, so we use a slightly higher threshold.)
 */
function bimodalityCoefficient(m: Moments): number {
  const n = m.n;
  if (n < 4) return 0;
  const g = m.skew;
  const k = m.exKurt;
  return (g * g + 1) / (k + (3 * (n - 1) * (n - 1)) / ((n - 2) * (n - 3)));
}

function fmt(x: number): string {
  const a = Math.abs(x);
  if (a >= 1000) return x.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (a >= 1) return String(Math.round(x * 100) / 100);
  return String(Number(x.toPrecision(3)));
}

export function fitDistribution(values: number[], column?: string): { dist: Distribution; reason: string } {
  const xs = values.filter((v) => Number.isFinite(v));
  const name = column ? `'${column}'` : "the values";
  if (xs.length === 0) return { dist: { type: "constant", value: 0 }, reason: `No numeric values in ${name}, so we used 0.` };
  const m = moments(xs);
  if (m.min === m.max)
    return { dist: { type: "constant", value: m.min }, reason: `Every value in ${name} is ${fmt(m.min)}, so it is treated as fixed.` };

  if (m.n < 8)
    return {
      dist: { type: "triangular", min: m.min, mode: m.median, max: m.max },
      reason: `Only ${m.n} values in ${name}, so we used a simple triangular range (${fmt(m.min)} to ${fmt(m.max)}, most likely ${fmt(m.median)}).`,
    };

  const nonNegative = m.min >= 0;
  if (nonNegative && m.skew > 0.75 && m.mean > 0)
    return {
      dist: { type: "lognormal", mean: m.mean, sd: m.sd },
      reason: `${cap(name)} is never negative and right-skewed (a few large values), so we used a lognormal with mean ${fmt(m.mean)} and spread ${fmt(m.sd)}.`,
    };

  if (column && m.n >= 30 && (Math.abs(m.skew) > 1.5 || bimodalityCoefficient(m) > 0.6))
    return {
      dist: { type: "empirical", column },
      reason: `${cap(name)} has an irregular shape, so we resample the ${m.n} historical values directly instead of forcing a curve.`,
    };

  return {
    dist: nonNegative ? { type: "normal", mean: m.mean, sd: m.sd, truncateAtZero: true } : { type: "normal", mean: m.mean, sd: m.sd },
    reason: `${cap(name)} is roughly symmetric, so we used a normal curve with mean ${fmt(m.mean)} and spread ${fmt(m.sd)}${
      nonNegative ? " (negative draws are set to 0)" : ""
    }.`,
  };
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Smallest "nice" number (1, 2, 2.5, 5 × 10^k) that is ≥ x, for x > 0. */
export function niceCeil(x: number): number {
  if (!(x > 0)) return 0;
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  for (const f of [1, 2, 2.5, 5, 10]) {
    const v = f * p;
    if (v >= x * (1 - 1e-12)) return Number(v.toPrecision(12));
  }
  return 10 * p;
}

/**
 * Slider bounds for an input's parameters: from min(0, minValue) to about 2 × maxValue, rounded outwards to
 * nice numbers. Negative data extends the lower bound to about 2 × minValue. Always returns min < max.
 */
export function suggestRange(values: number[]): { min: number; max: number } {
  const xs = values.filter((v) => Number.isFinite(v));
  if (xs.length === 0) return { min: 0, max: 1 };
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of xs) {
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  const min = lo < 0 ? -niceCeil(-2 * lo) : 0;
  let max = hi > 0 ? niceCeil(2 * hi) : 0;
  if (max <= min) max = min === 0 ? 1 : 0;
  return { min, max };
}

// =====================================================================================================================
// v2: fitInput — distribution fitting by goodness of fit (robust-modeling.md §3)
// =====================================================================================================================

export interface FitOptions {
  id: string;
  label: string;
  column?: string;
  /** The quantity can't be negative. Undefined → inferred from the data (min ≥ 0). */
  nonNegative?: boolean;
  /** Integer-valued with ≤ 30 distinct values. Undefined → inferred from the data. */
  discrete?: boolean;
  family?: "auto" | FitFamily;
  paramUncertainty?: ParamUncertainty;
  bounds?: Truncate;
  /** Seed for the parametric-bootstrap GOF p-value (default 1). */
  seed?: number;
}

type ParamFamily = "normal" | "lognormal" | "gamma" | "pert" | "triangular" | "uniform";
/**
 * §3.3 step 2: among families within ΔAICc ≤ 2, the first in this order wins (simplest and most familiar first),
 * except that a lognormal/gamma tie goes to the lower AICc (see fitInput).
 */
const ORDER: ParamFamily[] = ["normal", "lognormal", "gamma", "pert", "triangular", "uniform"];
const FAMILY_WORDS: Record<ParamFamily | "studentT" | "empirical", string> = {
  normal: "normal (bell) curve",
  lognormal: "lognormal (right-skewed) curve",
  gamma: "gamma (right-skewed) curve",
  pert: "PERT curve",
  triangular: "triangular shape",
  uniform: "flat (uniform) range",
  studentT: "bell curve with wider tails",
  empirical: "replay of your history",
};

interface Candidate {
  family: ParamFamily;
  dist: DistributionV2;
  loglik: number;
  k: number;
  aicc: number;
  /** CDF used for GOF (untruncated fitted model). */
  F: (x: number) => number;
  eligible: boolean;
  why?: string;
}

interface Sample {
  xs: number[]; // finite values
  sorted: number[];
  n: number;
  mean: number;
  sd: number; // n − 1
  sdMle: number;
  skew: number;
  exKurt: number;
  min: number;
  max: number;
  allPositive: boolean;
}

function describeSample(values: number[]): Sample {
  const xs = values.filter((v) => Number.isFinite(v));
  const sorted = [...xs].sort((a, b) => a - b);
  const n = xs.length;
  let mean = 0;
  for (const x of xs) mean += x;
  mean = n ? mean / n : NaN;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const x of xs) {
    const d = x - mean;
    m2 += d * d;
    m3 += d * d * d;
    m4 += d * d * d * d;
  }
  const sdMle = n ? Math.sqrt(m2 / n) : 0;
  const sd = n > 1 ? Math.sqrt(m2 / (n - 1)) : 0;
  const mm2 = n ? m2 / n : 0;
  const skew = mm2 > 0 ? m3 / n / Math.pow(mm2, 1.5) : 0;
  const exKurt = mm2 > 0 ? m4 / n / (mm2 * mm2) - 3 : 0;
  return { xs, sorted, n, mean, sd, sdMle, skew, exKurt, min: sorted[0], max: sorted[n - 1], allPositive: n > 0 && sorted[0] > 0 };
}

function sampleSkew(xs: number[]): number {
  return describeSample(xs).skew;
}

/** Anderson–Darling A² = −n − (1/n) Σ (2i − 1)[ln F(x_(i)) + ln(1 − F(x_(n+1−i)))] for sorted data. */
export function andersonDarling(sorted: number[], cdf: (x: number) => number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const eps = 1e-300;
  const F = sorted.map((x) => Math.min(1 - 1e-16, Math.max(eps, cdf(x))));
  let s = 0;
  for (let i = 0; i < n; i++) s += (2 * i + 1) * (Math.log(F[i]) + Math.log(1 - F[n - 1 - i]));
  return -n - s / n;
}

/** Kolmogorov–Smirnov D for sorted data (display only). */
function ksStatistic(sorted: number[], cdf: (x: number) => number): number {
  const n = sorted.length;
  let d = 0;
  for (let i = 0; i < n; i++) {
    const f = cdf(sorted[i]);
    d = Math.max(d, (i + 1) / n - f, f - i / n);
  }
  return d;
}

/** Stephens' modified statistic for the normal with estimated μ, σ (also lognormal on ln x). */
function adStar(a2: number, n: number): number {
  return a2 * (1 + 0.75 / n + 2.25 / (n * n));
}

/** Approximate p-value of A*² for the composite normal test (D'Agostino & Stephens 1986, Table 4.9). */
function adStarP(a: number): number {
  if (a >= 0.6) return Math.exp(1.2937 - 5.709 * a + 0.0186 * a * a);
  if (a >= 0.34) return Math.exp(0.9177 - 4.279 * a - 1.38 * a * a);
  if (a >= 0.2) return 1 - Math.exp(-8.318 + 42.796 * a - 59.938 * a * a);
  return 1 - Math.exp(-13.436 + 101.14 * a - 223.73 * a * a);
}

function verdictFromAdStar(a: number): FitVerdict {
  return a < 0.752 ? "good" : a <= 1.035 ? "fair" : "poor";
}
function verdictFromP(p: number): FitVerdict {
  return p > 0.05 ? "good" : p > 0.01 ? "fair" : "poor";
}

function aiccOf(loglik: number, k: number, n: number): number {
  return -2 * loglik + 2 * k + (n - k - 1 > 0 ? (2 * k * (k + 1)) / (n - k - 1) : Infinity);
}

/** Bounds a, b for data-driven bounded families: extend the range by the expected gap r/(n − 1) (never raw min/max). */
function extendedBounds(s: Sample, nonNegative: boolean, bounds?: Truncate): [number, number] {
  const r = s.max - s.min;
  const gap = s.n > 1 ? r / (s.n - 1) : 0;
  let a = s.min - gap;
  let b = s.max + gap;
  if (nonNegative && s.min >= 0) a = Math.max(0, a);
  if (bounds?.lower !== undefined) a = Math.max(a, bounds.lower);
  if (bounds?.upper !== undefined) b = Math.min(b, bounds.upper);
  if (!(b > a)) b = a + Math.max(1e-9, Math.abs(a) * 1e-9);
  return [a, b];
}

/** Mode of the Silverman Gaussian KDE (grid search over 256 points). */
function kdeMode(sorted: number[]): number {
  const n = sorted.length;
  const h = silvermanBandwidth(sorted);
  if (!(h > 0)) return sortedQuantile(sorted, 0.5);
  const lo = sorted[0];
  const hi = sorted[n - 1];
  let best = lo;
  let bestF = -Infinity;
  for (let g = 0; g <= 256; g++) {
    const x = lo + ((hi - lo) * g) / 256;
    let f = 0;
    for (const v of sorted) f += Math.exp(-0.5 * ((x - v) / h) ** 2);
    if (f > bestF) {
      bestF = f;
      best = x;
    }
  }
  return best;
}

/** Gamma MLE: Minka's start then Newton on ln k − ψ(k) = s, s = ln x̄ − mean(ln x). */
export function gammaMle(xs: number[]): { shape: number; scale: number } {
  const n = xs.length;
  let mean = 0;
  let meanLog = 0;
  for (const x of xs) {
    mean += x;
    meanLog += Math.log(x);
  }
  mean /= n;
  meanLog /= n;
  const s = Math.log(mean) - meanLog;
  if (!(s > 1e-12)) return { shape: 1e6, scale: mean / 1e6 }; // (near-)constant data
  let k = (3 - s + Math.sqrt((s - 3) ** 2 + 24 * s)) / (12 * s);
  for (let i = 0; i < 20; i++) {
    const step = (Math.log(k) - digamma(k) - s) / (1 / k - trigamma(k));
    const nk = k - step;
    k = nk > 0 ? nk : k / 2;
    if (Math.abs(step) < 1e-12 * k) break;
  }
  return { shape: k, scale: mean / k };
}

/** Fit one parametric family by its §3.1 estimator. Returns null when the family is not defined for the data. */
function fitFamily(family: ParamFamily, s: Sample, nonNegative: boolean, bounds?: Truncate): Candidate | null {
  const { xs, n } = s;
  if (n < 2) return null;
  switch (family) {
    case "normal": {
      const sig = s.sdMle;
      if (!(sig > 0)) return null;
      const loglik = -0.5 * n * Math.log(2 * Math.PI * sig * sig) - 0.5 * n;
      const truncate = mergeTruncate(nonNegative ? { lower: 0 } : undefined, bounds);
      const dist: DistributionV2 = truncate ? { type: "normal", mean: s.mean, sd: s.sd, truncate } : { type: "normal", mean: s.mean, sd: s.sd };
      const pNeg = normCdf(-s.mean / s.sd);
      const eligible = !(nonNegative && pNeg > 0.02);
      return {
        family,
        dist,
        loglik,
        k: 2,
        aicc: aiccOf(loglik, 2, n),
        F: (x) => normCdf((x - s.mean) / s.sd),
        eligible,
        why: eligible ? undefined : `a bell curve would put ${(pNeg * 100).toFixed(0)}% of simulated values below zero`,
      };
    }
    case "lognormal": {
      if (!s.allPositive) return null;
      const ys = xs.map(Math.log);
      const ly = describeSample(ys);
      const sig = ly.sdMle;
      if (!(sig > 0)) return null;
      let sumLog = 0;
      for (const y of ys) sumLog += y;
      const loglik = -sumLog - 0.5 * n * Math.log(2 * Math.PI * sig * sig) - 0.5 * n;
      const m = Math.exp(ly.mean + (sig * sig) / 2);
      const sd = m * Math.sqrt(Math.expm1(sig * sig));
      const truncate = mergeTruncate(undefined, bounds);
      const dist: DistributionV2 = truncate ? { type: "lognormal", mean: m, sd, truncate } : { type: "lognormal", mean: m, sd };
      const sdY = ly.sd;
      return { family, dist, loglik, k: 2, aicc: aiccOf(loglik, 2, n), F: (x) => (x > 0 ? normCdf((Math.log(x) - ly.mean) / sdY) : 0), eligible: true };
    }
    case "gamma": {
      if (!s.allPositive) return null;
      const { shape, scale } = gammaMle(xs);
      let sumLog = 0;
      let sum = 0;
      for (const x of xs) {
        sumLog += Math.log(x);
        sum += x;
      }
      const loglik = (shape - 1) * sumLog - sum / scale - n * shape * Math.log(scale) - n * lnGamma(shape);
      const truncate = mergeTruncate(undefined, bounds);
      const dist: DistributionV2 = truncate ? { type: "gamma", shape, scale, truncate } : { type: "gamma", shape, scale };
      const base: DistributionV2 = { type: "gamma", shape, scale };
      return { family, dist, loglik, k: 2, aicc: aiccOf(loglik, 2, n), F: (x) => distCdf(base, x), eligible: true };
    }
    case "uniform": {
      const [a, b] = extendedBounds(s, nonNegative, bounds);
      const loglik = xs.every((x) => x >= a && x <= b) ? -n * Math.log(b - a) : -Infinity;
      const dist: DistributionV2 = { type: "uniform", min: a, max: b };
      return { family, dist, loglik, k: 2, aicc: aiccOf(loglik, 2, n), F: (x) => distCdf(dist, x), eligible: Number.isFinite(loglik) };
    }
    case "triangular": {
      const [a, b] = extendedBounds(s, nonNegative, bounds);
      const c = Math.min(b, Math.max(a, kdeMode(s.sorted)));
      let loglik = 0;
      for (const x of xs) {
        const f = x < a || x > b ? 0 : x <= c ? (c > a ? (2 * (x - a)) / ((b - a) * (c - a)) : 0) : (2 * (b - x)) / ((b - a) * (b - c));
        loglik += Math.log(f);
      }
      const dist: DistributionV2 = { type: "triangular", min: a, mode: c, max: b };
      return { family, dist, loglik, k: 3, aicc: aiccOf(loglik, 3, n), F: (x) => distCdf(dist, x), eligible: Number.isFinite(loglik) };
    }
    case "pert": {
      const [a, b] = extendedBounds(s, nonNegative, bounds);
      const m = Math.min(b, Math.max(a, (6 * s.mean - a - b) / 4));
      const alpha = 1 + (4 * (m - a)) / (b - a);
      const beta = 1 + (4 * (b - m)) / (b - a);
      const lb = lnGamma(alpha + beta) - lnGamma(alpha) - lnGamma(beta);
      let loglik = -n * Math.log(b - a);
      for (const x of xs) {
        const u = (x - a) / (b - a);
        loglik += u > 0 && u < 1 ? lb + (alpha - 1) * Math.log(u) + (beta - 1) * Math.log1p(-u) : -Infinity;
      }
      const dist: DistributionV2 = { type: "pert", min: a, mode: m, max: b };
      return { family, dist, loglik, k: 3, aicc: aiccOf(loglik, 3, n), F: (x) => distCdf(dist, x), eligible: Number.isFinite(loglik) };
    }
  }
}

function mergeTruncate(a?: Truncate, b?: Truncate): Truncate | undefined {
  const lower = maxDefined(a?.lower, b?.lower);
  const upper = minDefined(a?.upper, b?.upper);
  if (lower === undefined && upper === undefined) return undefined;
  const t: Truncate = {};
  if (lower !== undefined) t.lower = lower;
  if (upper !== undefined) t.upper = upper;
  return t;
}
function maxDefined(a?: number, b?: number): number | undefined {
  return a === undefined ? b : b === undefined ? a : Math.max(a, b);
}
function minDefined(a?: number, b?: number): number | undefined {
  return a === undefined ? b : b === undefined ? a : Math.min(a, b);
}

/**
 * GOF for a candidate (§3.3 step 3). Normal and lognormal: Stephens' A*² with fixed critical values. Other families:
 * parametric-bootstrap p-value of A² (B = 199 refits, seeded).
 */
function goodnessOfFit(c: Candidate, s: Sample, nonNegative: boolean, bounds: Truncate | undefined, seed: number, B = 199): FitReport["gof"] {
  if (c.family === "normal" || c.family === "lognormal") {
    const a2 = andersonDarling(s.sorted, c.F);
    const a = adStar(a2, s.n);
    return { ad: a, ks: ksStatistic(s.sorted, c.F), p: Math.min(1, Math.max(0, adStarP(a))), verdict: verdictFromAdStar(a) };
  }
  const a2 = andersonDarling(s.sorted, c.F);
  const rng = createRng(seed);
  const base = untruncated(c.dist);
  // Besag & Clifford (1991) sequential p-value: once h = 10 refits beat the observed A², p > 0.05 is certain
  // ((10 + 1)/(B + 1) > 0.05 for B = 199), so the verdict is "good" and we stop early with p̂ = h / refits.
  const h = Math.ceil(0.05 * (B + 1));
  let exceed = 0;
  let done = 0;
  const xs = new Array<number>(s.n);
  for (let b = 0; b < B; b++) {
    for (let i = 0; i < s.n; i++) xs[i] = sampleDistribution(base, rng);
    const sb = describeSample(xs);
    const cb = fitFamily(c.family, sb, nonNegative, bounds);
    done++;
    if (cb && andersonDarling(sb.sorted, cb.F) >= a2) exceed++;
    if (exceed >= h) break;
  }
  const p = exceed >= h ? exceed / done : (exceed + 1) / (B + 1);
  return { ad: a2, ks: ksStatistic(s.sorted, c.F), p, verdict: verdictFromP(p) };
}

function untruncated(d: DistributionV2): DistributionV2 {
  if ("truncate" in d && d.truncate) {
    const { truncate: _t, ...rest } = d as DistributionV2 & { truncate?: Truncate };
    void _t;
    return rest as DistributionV2;
  }
  return d;
}

/** Sarle's bimodality coefficient with the small-sample correction; > 0.6 suggests more than one mode. */
function bimodality(s: Sample): number {
  const n = s.n;
  if (n < 4) return 0;
  return (s.skew * s.skew + 1) / (s.exKurt + (3 * (n - 1) * (n - 1)) / ((n - 2) * (n - 3)));
}

function histogramOf(s: Sample, discrete: boolean): { edges: number[]; counts: number[] } {
  const { sorted, n } = s;
  if (n === 0) return { edges: [], counts: [] };
  let lo = sorted[0];
  let hi = sorted[n - 1];
  let k: number;
  if (discrete && hi - lo <= 30) {
    lo -= 0.5;
    hi += 0.5;
    k = Math.max(1, Math.round(hi - lo));
  } else {
    k = Math.min(20, Math.max(5, Math.ceil(Math.log2(n) + 1)));
    if (hi === lo) {
      lo -= 0.5;
      hi += 0.5;
    }
  }
  const w = (hi - lo) / k;
  const edges = Array.from({ length: k + 1 }, (_, i) => lo + i * w);
  const counts = new Array<number>(k).fill(0);
  for (const x of sorted) counts[Math.min(k - 1, Math.max(0, Math.floor((x - lo) / w)))]++;
  return { edges, counts };
}


/** Student-t predictive for small n (§3.5): x = x̄ + s√(1 + 1/n)·T_{n−1}, on ln x when that reduces |skew|. */
function studentTPredictive(s: Sample, nonNegative: boolean, bounds?: Truncate): { dist: DistributionV2; logScale: boolean } {
  // Log scale only for a quantity that can't be negative (a positive sample of a signed quantity doesn't qualify).
  const useLog = nonNegative && s.allPositive && Math.abs(sampleSkew(s.xs.map(Math.log))) < Math.abs(s.skew);
  const base = useLog ? describeSample(s.xs.map(Math.log)) : s;
  const df = s.n - 1;
  const scale = base.sd * Math.sqrt(1 + 1 / s.n);
  if (useLog) {
    // E[e^T] is infinite, so the top 0.1% of the predictive is cut off to keep the average finite.
    const cap = Math.exp(base.mean + scale * studentTQuantile(0.999, df));
    const truncate = mergeTruncate({ upper: cap }, bounds)!;
    return { dist: { type: "studentT", mean: base.mean, scale, df, logScale: true, truncate }, logScale: true };
  }
  const truncate = mergeTruncate(nonNegative ? { lower: 0 } : undefined, bounds);
  return { dist: truncate ? { type: "studentT", mean: base.mean, scale, df, truncate } : { type: "studentT", mean: base.mean, scale, df }, logScale: false };
}

function isDiscreteData(s: Sample): boolean {
  if (s.n === 0 || !s.xs.every((x) => Number.isInteger(x))) return false;
  return new Set(s.xs).size <= 30;
}

/**
 * Fit one input (§3.1–3.6). Pure and deterministic (the bootstrap GOF is seeded with opts.seed).
 *  n < 3          → no fit (dist undefined, source "assumed"): ask for a range (critic C-01)
 *  all values equal → constant (source "fixed")
 *  discrete, n ≥ 30 → empirical, unsmoothed (needs `column`)
 *  n 3–7 (auto)   → Student-t predictive (parameter uncertainty built in)
 *  n ≥ 8 (auto)   → AICc over normal / lognormal / gamma / PERT / triangular / uniform, Δ ≤ 2 → first in that order,
 *                    Anderson–Darling verdict; poor (or bimodal and not good) with n ≥ 30 and ≥ 10 distinct values →
 *                    empirical KDE
 * Discrete inputs with a parametric fit (incl. the small-n Student-t) carry `round: true` in the report; the proposer
 * copies it to `VariableInput.round` and simulate rounds those draws (contract §7.1).
 */
export function fitInput(values: number[], opts: FitOptions): FitReport {
  const s = describeSample(values);
  const name = opts.column ?? opts.label;
  const nonNegative = opts.nonNegative ?? (s.n > 0 && s.min >= 0);
  const discrete = opts.discrete ?? isDiscreteData(s);
  const family = opts.family ?? "auto";
  const seed = opts.seed ?? 1;
  const warnings: string[] = [];
  const base = { id: opts.id, label: opts.label, ...(opts.column ? { column: opts.column } : {}), n: s.n };
  const histogram = s.n > 0 ? histogramOf(s, discrete) : undefined;
  const pu = (forcedOn: boolean): boolean => {
    const setting = opts.paramUncertainty ?? "auto";
    if (forcedOn) return true;
    if (setting === "on") return true;
    if (setting === "off") {
      if (s.n < 30) warnings.push(`Only ${s.n} values in ${name}, so leaving out uncertainty about the average makes the range look tighter than it is.`);
      return false;
    }
    return s.n < 30;
  };

  if (s.n < 3) {
    return {
      ...base,
      source: "assumed",
      chosenBecause: `${s.n === 0 ? "No" : `Only ${s.n}`} value${s.n === 1 ? "" : "s"} in ${name}: too few to fit a shape. Give a low, most likely and high value instead.`,
      gof: { verdict: "untested" },
      paramUncertainty: false,
      alternatives: [],
      ...(histogram ? { histogram } : {}),
      warnings: [`${name} needs at least 3 values to fit.`],
    };
  }
  if (s.min === s.max) {
    return {
      ...base,
      source: "fixed",
      dist: { type: "constant", value: s.min },
      chosenBecause: `Every value in ${name} is ${fmt(s.min)}, so it is treated as fixed.`,
      gof: { verdict: "untested" },
      paramUncertainty: false,
      alternatives: [],
      ...(histogram ? { histogram } : {}),
      warnings,
    };
  }

  const distinct = new Set(s.xs).size;
  const empiricalDist = (smooth: boolean): DistributionV2 | null => {
    if (!opts.column) return null;
    const truncate = mergeTruncate(nonNegative && smooth ? { lower: 0 } : undefined, opts.bounds);
    const d: DistributionV2 = { type: "empirical", column: opts.column };
    if (discrete) d.discrete = true;
    else if (smooth) d.smooth = true;
    if (truncate) d.truncate = truncate;
    return d;
  };
  const empiricalReport = (d: DistributionV2, because: string, gof: FitReport["gof"], alts: FitReport["alternatives"], aicc?: FitReport["aicc"]): FitReport => ({
    ...base,
    source: "data",
    dist: d,
    chosenBecause: because,
    ...(aicc ? { aicc } : {}),
    gof,
    paramUncertainty: pu(false),
    alternatives: alts,
    ...(histogram ? { histogram } : {}),
    warnings,
  });

  // ---- pinned non-parametric / small-sample families ----
  if (family === "empirical" || family === "empirical-smooth") {
    const d = empiricalDist(family === "empirical-smooth");
    if (d) {
      if (family === "empirical-smooth" && discrete) warnings.push(`${name} holds whole numbers, so its history is replayed without smoothing.`);
      if (s.n < 30) warnings.push(`Replaying only ${s.n} values can't produce anything outside what you've seen.`);
      return empiricalReport(d, `You chose to replay the ${s.n} values of ${name}${d.type === "empirical" && d.smooth ? ", smoothed" : ""}.`, { verdict: "untested" }, []);
    }
    warnings.push(`${name} has no column to replay, so we fitted a curve instead.`);
  }
  if (family === "studentT" || (family === "auto" && s.n < 8)) {
    const { dist, logScale } = studentTPredictive(s, nonNegative, opts.bounds);
    return {
      ...base,
      source: "data",
      dist,
      chosenBecause:
        family === "studentT"
          ? `You chose a bell curve with wider tails for ${name}.`
          : `Only ${s.n} values in ${name}, so we used a bell curve with wider tails around their average${logScale ? " (allowing for a few large values, because they are positive and skewed)" : ""}. It is wider than a plain curve to allow for how little we know.`,
      gof: { verdict: "untested" },
      paramUncertainty: true,
      ...(discrete ? { round: true } : {}),
      alternatives: [],
      ...(histogram ? { histogram } : {}),
      warnings: s.n < 8 ? [...warnings, `Too few values in ${name} to test the shape.`] : warnings,
    };
  }

  // ---- discrete with plenty of data: replay exactly (§3.2) ----
  if (family === "auto" && discrete && s.n >= 30) {
    const d = empiricalDist(false);
    if (d)
      return empiricalReport(d, `${name} takes whole-number values (${distinct} distinct), so we replay your ${s.n} values exactly.`, { verdict: "untested" }, []);
  }

  // ---- parametric candidates ----
  const cands: Candidate[] = [];
  for (const f of ORDER) {
    const c = fitFamily(f, s, nonNegative, opts.bounds);
    if (c) cands.push(c);
  }
  const aicc: Partial<Record<FitFamily, number>> = {};
  for (const c of cands) if (Number.isFinite(c.aicc)) aicc[c.family] = c.aicc;
  const eligible = cands.filter((c) => c.eligible && Number.isFinite(c.aicc));

  let chosen: Candidate | undefined;
  let because: string;
  if (family !== "auto" && family !== "empirical" && family !== "empirical-smooth") {
    chosen = cands.find((c) => c.family === family);
    if (!chosen) {
      warnings.push(`A ${FAMILY_WORDS[family]} needs every value of ${name} to be above zero, so we picked the best-fitting shape instead.`);
    } else if (!chosen.eligible && chosen.why) warnings.push(`With a ${FAMILY_WORDS[family]}, ${chosen.why}.`);
  }
  if (chosen) because = `You chose a ${FAMILY_WORDS[chosen.family]} for ${name}.`;
  else {
    if (eligible.length === 0) {
      const d = empiricalDist(!discrete);
      if (d) return empiricalReport(d, `No standard curve can describe ${name}, so we replay your history.`, { verdict: "untested" }, [], aicc);
      const { dist } = studentTPredictive(s, nonNegative, opts.bounds);
      return { ...base, source: "data", dist, chosenBecause: `No standard curve can describe ${name}, so we used a bell curve with wider tails around the average.`, gof: { verdict: "untested" }, paramUncertainty: true, ...(discrete ? { round: true } : {}), alternatives: [], ...(histogram ? { histogram } : {}), warnings };
    }
    const best = Math.min(...eligible.map((c) => c.aicc));
    chosen = ORDER.map((f) => eligible.find((c) => c.family === f)).find((c) => c && c.aicc - best <= 2)!;
    // Lognormal and gamma are equally simple right-skewed 2-parameter families, so a tie between them goes to the
    // better AICc rather than to the list order (otherwise gamma data is labelled lognormal ~7% of the time).
    if (chosen.family === "lognormal") {
      const g = eligible.find((c) => c.family === "gamma");
      if (g && g.aicc < chosen.aicc) chosen = g;
    }
    const others = eligible.filter((c) => c !== chosen).sort((a, b) => a.aicc - b.aicc).slice(0, 2);
    const shapeWord =
      chosen.family === "lognormal" || chosen.family === "gamma"
        ? `${name} is never negative and right-skewed, so a ${FAMILY_WORDS[chosen.family]} fits best`
        : `A ${FAMILY_WORDS[chosen.family]} describes ${name} best`;
    // The AICc scores stay in `aicc` / `alternatives[].deltaAicc` for "More details"; the reason is plain words.
    because = `${shapeWord} of the ${eligible.length} shape${eligible.length === 1 ? "" : "s"} we tried.${
      chosen.aicc > best && others.length ? " Another shape scored about the same, so we use the simpler, more familiar one." : ""
    }`;
    const excluded = cands.filter((c) => !c.eligible && c.why);
    for (const c of excluded) because += ` We ruled out a ${FAMILY_WORDS[c.family]} because ${c.why}.`;
  }

  const gof = s.n >= 8 ? goodnessOfFit(chosen, s, nonNegative, opts.bounds, seed) : ({ verdict: "untested" } as FitReport["gof"]);
  if (s.n < 8) warnings.push(`Too few values in ${name} to test the shape.`);

  const alternatives: FitReport["alternatives"] = eligible
    .filter((c) => c !== chosen)
    .sort((a, b) => a.aicc - b.aicc)
    .slice(0, 2)
    .map((c) => {
      const v: FitVerdict =
        s.n >= 8 && (c.family === "normal" || c.family === "lognormal") ? verdictFromAdStar(adStar(andersonDarling(s.sorted, c.F), s.n)) : "untested";
      return { dist: c.dist, verdict: v, deltaAicc: c.aicc - chosen!.aicc };
    });

  // ---- §3.3 step 4 fallbacks (auto only) ----
  if (family === "auto" && s.n >= 30 && distinct >= 10) {
    // Sarle's coefficient is confounded by skewness (a gamma(2) sample crosses 0.6 about 1 time in 9), so it only
    // overrides a curve that did not pass the shape test.
    const bc = bimodality(s);
    const reason =
      bc > 0.6 && gof.verdict !== "good"
        ? `${name} looks like it has more than one peak, so no standard curve fits; we replay your history, smoothed.`
        : gof.verdict === "poor"
          ? `No standard curve fits ${name} well (best was a ${FAMILY_WORDS[chosen.family]}, which failed the shape test), so we replay your history, smoothed.`
          : null;
    if (reason) {
      const d = empiricalDist(true);
      if (d) {
        const alts = [{ dist: chosen.dist, verdict: gof.verdict, deltaAicc: 0 }, ...alternatives.slice(0, 1)];
        return empiricalReport(d, reason, { ...gof, verdict: "untested" }, alts, aicc);
      }
      warnings.push(`${name} doesn't follow a standard curve well, but there is no column to replay.`);
    }
  }
  if (gof.verdict === "poor") warnings.push(`The ${FAMILY_WORDS[chosen.family]} is a poor match for ${name}${s.n < 30 ? `; with only ${s.n} values we kept it` : ""}.`);
  if (chosen.family === "normal" && chosen.dist.type === "normal" && chosen.dist.truncate?.lower === 0)
    because += " Values below zero are not allowed: the curve stops at zero.";
  if (discrete) because += " Simulated values are rounded to whole numbers.";
  const zeros = s.xs.filter((x) => x === 0).length;
  if (zeros / s.n > 0.05) warnings.push(`${Math.round((zeros / s.n) * 100)}% of ${name} are zero; a curve that allows "nothing happens" separately may fit better.`);

  return {
    ...base,
    source: "data",
    dist: chosen.dist,
    chosenBecause: because,
    aicc,
    gof,
    paramUncertainty: pu(false),
    ...(discrete ? { round: true } : {}),
    alternatives,
    ...(histogram ? { histogram } : {}),
    warnings,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// §3.6 Parameter uncertainty: one parameter draw per trial
// ---------------------------------------------------------------------------------------------------------------------

/** What one trial uses for an input: a distribution, and for empirical inputs Bayesian-bootstrap cumulative weights. */
export interface TrialParams {
  dist: DistributionV2;
  /** Empirical only: cumulative Dirichlet(1,…,1) weights over the sorted column values (last entry = 1). */
  cumWeights?: Float64Array;
}

/**
 * Build the per-trial parameter sampler for an input fitted on n values (§3.6). Draw once per trial, then use the
 * returned distribution for every period/row in that trial.
 *  normal     Jeffreys posterior: σ² = (n−1)s²/χ²_{n−1}, μ ~ N(x̄, σ²/n) (predictive = t_{n−1})
 *  lognormal  the same on ln x
 *  gamma, PERT, triangular, uniform: parametric bootstrap, B = 200 refits precomputed (seeded), one picked per trial
 *  empirical  Bayesian bootstrap, B = 200 Dirichlet weight vectors precomputed, one picked per trial
 *  studentT, constant: unchanged (the t predictive already includes parameter uncertainty)
 * The sampler is centred on `d` itself, so it follows the user's edits to the parameters.
 */
export function createParamSampler(d: DistributionV2, n: number, opts: { seed?: number; B?: number } = {}): (rng: Rng) => TrialParams {
  const B = opts.B ?? 200;
  const seed = opts.seed ?? 1;
  if (!(n >= 2)) return () => ({ dist: d });
  switch (d.type) {
    case "normal": {
      if (!(d.sd > 0)) return () => ({ dist: d });
      const s2 = d.sd * d.sd;
      return (rng) => {
        const sigma2 = ((n - 1) * s2) / sampleChiSquare(n - 1, rng);
        const mu = d.mean + Math.sqrt(sigma2 / n) * rng.normal();
        return { dist: { ...d, mean: mu, sd: Math.sqrt(sigma2) } };
      };
    }
    case "lognormal": {
      if (!(d.mean > 0) || !(d.sd > 0)) return () => ({ dist: d });
      const sig2 = Math.log(1 + (d.sd * d.sd) / (d.mean * d.mean));
      const mu0 = Math.log(d.mean) - sig2 / 2;
      return (rng) => {
        const sigma2 = ((n - 1) * sig2) / sampleChiSquare(n - 1, rng);
        const mu = mu0 + Math.sqrt(sigma2 / n) * rng.normal();
        const m = Math.exp(mu + sigma2 / 2);
        return { dist: { ...d, mean: m, sd: m * Math.sqrt(Math.expm1(sigma2)) } };
      };
    }
    case "gamma":
    case "pert":
    case "triangular":
    case "uniform": {
      const rng0 = createRng(seed);
      const base = untruncated(d);
      const fam = d.type as ParamFamily;
      const nonNeg = d.type === "gamma" || (d.type !== "uniform" && d.min >= 0) || (d.type === "uniform" && Math.min(d.min, d.max) >= 0);
      const bank: DistributionV2[] = [];
      const xs = new Array<number>(n);
      for (let b = 0; b < B; b++) {
        for (let i = 0; i < n; i++) xs[i] = sampleDistribution(base, rng0);
        const c = fitFamily(fam, describeSample(xs), nonNeg);
        if (!c) continue;
        bank.push("truncate" in d && d.truncate && c.dist.type === "gamma" ? { ...c.dist, truncate: d.truncate } : c.dist);
      }
      if (bank.length === 0) return () => ({ dist: d });
      return (rng) => ({ dist: bank[Math.floor(rng.next() * bank.length)] });
    }
    case "empirical": {
      const rng0 = createRng(seed);
      const bank: Float64Array[] = [];
      for (let b = 0; b < B; b++) {
        const w = new Float64Array(n);
        let sum = 0;
        for (let i = 0; i < n; i++) {
          sum += sampleGamma(1, rng0);
          w[i] = sum;
        }
        for (let i = 0; i < n; i++) w[i] /= sum;
        w[n - 1] = 1;
        bank.push(w);
      }
      return (rng) => ({ dist: d, cumWeights: bank[Math.floor(rng.next() * bank.length)] });
    }
    default:
      return () => ({ dist: d });
  }
}

/** Draw an index from cumulative weights (binary search). */
export function sampleIndexByWeight(cumWeights: ArrayLike<number>, rng: Rng): number {
  const u = rng.next();
  let lo = 0;
  let hi = cumWeights.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cumWeights[mid] <= u) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
