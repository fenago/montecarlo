/**
 * Forecast-verification metrics for the walk-forward backtest.
 * y = 1 if the (listed) home team won; p = P(home wins).
 */
import { normCdf } from "../distributions";
import { createRng } from "../rng";

const EPS = 1e-4;
const clip = (p: number) => Math.min(1 - EPS, Math.max(EPS, p));

export function brier(p: readonly number[], y: readonly number[]): number {
  return mean(p.map((pi, i) => (pi - y[i]) ** 2));
}

export function logLoss(p: readonly number[], y: readonly number[]): number {
  return mean(p.map((pi, i) => -(y[i] * Math.log(clip(pi)) + (1 - y[i]) * Math.log(1 - clip(pi)))));
}

/** Share of correct picks; p = 0.5 exactly counts as half right. */
export function accuracy(p: readonly number[], y: readonly number[]): number {
  return mean(p.map((pi, i) => (pi === 0.5 ? 0.5 : (pi > 0.5 ? 1 : 0) === y[i] ? 1 : 0)));
}

export function mae(pred: readonly number[], actual: readonly number[]): number {
  return mean(pred.map((x, i) => Math.abs(x - actual[i])));
}

export function rmse(pred: readonly number[], actual: readonly number[]): number {
  return Math.sqrt(mean(pred.map((x, i) => (x - actual[i]) ** 2)));
}

export function mean(x: readonly number[]): number {
  return x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN;
}

/** Mean negative Gaussian log density (lower is better): proper score for (μ, σ) forecasts. */
export function gaussianLogScore(mu: readonly number[], sigma: readonly number[], actual: readonly number[]): number {
  return mean(mu.map((m, i) => 0.5 * Math.log(2 * Math.PI * sigma[i] ** 2) + ((actual[i] - m) / sigma[i]) ** 2 / 2));
}

/** Wilson score interval for k successes in n trials. */
export function wilson(k: number, n: number, z = 1.959963984540054): [number, number] {
  if (n === 0) return [0, 1];
  const ph = k / n;
  const d = 1 + (z * z) / n;
  const c = (ph + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((ph * (1 - ph)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

export interface CalibrationBin {
  lo: number;
  hi: number;
  n: number;
  meanP: number;
  observed: number;
  ciLo: number;
  ciHi: number;
}

/** Equal-width bins [0,0.1), …, [0.9,1.0] with Wilson 95% CIs, plus ECE = Σ (n_b/N)|ō_b − p̄_b|. */
export function calibration(p: readonly number[], y: readonly number[], bins = 10): { bins: CalibrationBin[]; ece: number } {
  const acc = Array.from({ length: bins }, (_, b) => ({ lo: b / bins, hi: (b + 1) / bins, n: 0, sp: 0, sy: 0 }));
  p.forEach((pi, i) => {
    const b = Math.min(bins - 1, Math.max(0, Math.floor(pi * bins)));
    acc[b].n++;
    acc[b].sp += pi;
    acc[b].sy += y[i];
  });
  let ece = 0;
  const out = acc.map((a) => {
    const meanP = a.n ? a.sp / a.n : NaN;
    const observed = a.n ? a.sy / a.n : NaN;
    const [ciLo, ciHi] = wilson(a.sy, a.n);
    if (a.n) ece += (a.n / p.length) * Math.abs(observed - meanP);
    return { lo: a.lo, hi: a.hi, n: a.n, meanP, observed, ciLo, ciHi };
  });
  return { bins: out, ece };
}

/** Fold to the favourite's perspective (p ≥ 0.5) so home/away symmetry can't hide miscalibration. */
export function foldFavourite(p: readonly number[], y: readonly number[]): { p: number[]; y: number[] } {
  return { p: p.map((x) => Math.max(x, 1 - x)), y: p.map((x, i) => (x >= 0.5 ? y[i] : 1 - y[i])) };
}

/** PIT u = Φ((actual − μ)/σ): 10-bin histogram (counts) — uniform if σ is right. */
export function pitHistogram(mu: readonly number[], sigma: readonly number[], actual: readonly number[], bins = 10): number[] {
  const h = new Array(bins).fill(0);
  mu.forEach((m, i) => {
    const u = normCdf((actual[i] - m) / sigma[i]);
    h[Math.min(bins - 1, Math.floor(u * bins))]++;
  });
  return h;
}

/** Share of |actual − μ| ≤ k·σ (≈ 68% for k = 1, 80% for k = 1.2816 if σ is right). */
export function coverage(mu: readonly number[], sigma: readonly number[], actual: readonly number[], k: number): number {
  return mean(mu.map((m, i) => (Math.abs(actual[i] - m) <= k * sigma[i] ? 1 : 0)));
}

/**
 * Round-clustered bootstrap CI for the mean of per-game differences d (model loss − baseline loss).
 * Resamples whole rounds with replacement (games within a round share rating information).
 */
export function clusteredBootstrap(
  d: readonly number[],
  cluster: readonly string[],
  opts: { reps?: number; seed?: number } = {},
): { mean: number; lo: number; hi: number } {
  const reps = opts.reps ?? 2000;
  const rng = createRng(opts.seed ?? 2025);
  const groups = new Map<string, number[]>();
  d.forEach((x, i) => {
    const g = groups.get(cluster[i]) ?? [];
    g.push(x);
    groups.set(cluster[i], g);
  });
  const sums = [...groups.values()].map((g) => [g.reduce((a, b) => a + b, 0), g.length] as const);
  const k = sums.length;
  const stats: number[] = [];
  for (let r = 0; r < reps; r++) {
    let s = 0;
    let n = 0;
    for (let j = 0; j < k; j++) {
      const [gs, gn] = sums[Math.floor(rng.next() * k)];
      s += gs;
      n += gn;
    }
    stats.push(n ? s / n : 0);
  }
  stats.sort((a, b) => a - b);
  return { mean: mean(d), lo: stats[Math.floor(0.025 * reps)], hi: stats[Math.min(reps - 1, Math.ceil(0.975 * reps) - 1)] };
}
