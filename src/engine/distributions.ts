import type { Distribution } from "./types";
import type { Rng } from "./rng";

/**
 * Samplers for every Distribution in the contract.
 * Conventions (shared with the UI / proposer):
 *  - Parameters are sanitised, never rejected: min > max is swapped, mode is clamped into [min, max],
 *    sd <= 0 or min == max degenerates to a constant.
 *  - lognormal is parameterised by its arithmetic mean/sd; mean <= 0 falls back to a normal.
 *  - normal with truncateAtZero returns max(0, x) (a point mass at 0, not a re-normalised truncated normal).
 */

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
  const u = rng.next();
  const fc = (m - a) / (b - a);
  return u < fc ? a + Math.sqrt(u * (b - a) * (m - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - m));
}

/** PERT(min, mode, max) with λ = 4: α = 1 + 4(m−a)/(b−a), β = 1 + 4(b−m)/(b−a), x = a + Beta(α, β)(b − a). */
export function samplePert(min: number, mode: number, max: number, rng: Rng): number {
  const [a, m, b] = orderThree(min, mode, max);
  if (b === a) return a;
  const alpha = 1 + (4 * (m - a)) / (b - a);
  const beta = 1 + (4 * (b - m)) / (b - a);
  return a + sampleBeta(alpha, beta, rng) * (b - a);
}

/** μ, σ of the underlying normal for a lognormal with arithmetic mean m > 0 and sd s. */
export function lognormalParams(mean: number, sd: number): { mu: number; sigma: number } {
  const sigma2 = Math.log(1 + (sd * sd) / (mean * mean));
  return { mu: Math.log(mean) - sigma2 / 2, sigma: Math.sqrt(sigma2) };
}

export function sampleDistribution(d: Distribution, rng: Rng, empirical?: (column: string) => number): number {
  switch (d.type) {
    case "constant":
      return d.value;
    case "normal": {
      const x = d.sd > 0 ? d.mean + d.sd * rng.normal() : d.mean;
      return d.truncateAtZero && x < 0 ? 0 : x;
    }
    case "lognormal": {
      if (!(d.mean > 0)) return d.sd > 0 ? d.mean + d.sd * rng.normal() : d.mean; // fallback: normal
      if (!(d.sd > 0)) return d.mean;
      const { mu, sigma } = lognormalParams(d.mean, d.sd);
      return Math.exp(mu + sigma * rng.normal());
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
    case "empirical":
      if (!empirical) throw new Error(`No data available to resample column '${d.column}'.`);
      return empirical(d.column);
  }
}

function normPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 erf approximation, |error| < 1.5e-7). */
export function normCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf =
    1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Analytic mean of a distribution; null for empirical (depends on data). */
export function distributionMean(d: Distribution): number | null {
  switch (d.type) {
    case "constant":
      return d.value;
    case "normal": {
      if (!d.truncateAtZero || !(d.sd > 0)) return d.truncateAtZero ? Math.max(0, d.mean) : d.mean;
      // E[max(0, X)] = μΦ(μ/σ) + σφ(μ/σ)
      const z = d.mean / d.sd;
      return d.mean * normCdf(z) + d.sd * normPdf(z);
    }
    case "lognormal":
      return d.mean;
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
  }
}
