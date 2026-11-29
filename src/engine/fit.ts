import type { Distribution } from "./types";

/**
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
