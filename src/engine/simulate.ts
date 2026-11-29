/**
 * Monte Carlo engine v2 (robust-modeling.md §3.6, §4.6–4.7, §5.2–5.4, §6, §7, §8.2). Owner: statistician.
 *
 * `simulate(spec, preparedDataset)` calls `migrateSpec` first and reads only the CanonicalSpec. Three model kinds:
 *  rows       one-factor (optionally grouped) Gaussian latent for occurrence and size, P5/P95 bounds widening,
 *             estimateBias, close-date window, slip, mean-preserving lognormal amount noise
 *  variables  series inputs projected by trend + season + residuals (shared residual time index τ across series,
 *             trend uncertainty correlated across series), Gaussian copula or row bootstrap for the other inputs,
 *             parameter uncertainty drawn once per trial, drift / level hints, VariableInput.round
 *  compound   lead-time demand X = Σ_{d=1}^{L(+R)} D_d (iid / circular block / AR(1) on ln(1 + D)) with serviceMetrics
 * Results add probabilityCI (Wilson), percentileCI (order statistics), convergence (+ auto-trials), the correlation
 * stress band (ρ = 0 and ρ = 0.5, 2,000 trials each), clipped shares and a dependence note.
 * Pure and deterministic for a given seed; never imports src/data.
 */
import type {
  CanonicalRowsModel,
  CanonicalSpec,
  CanonicalVariablesModel,
  CellValue,
  CompoundModel,
  Dataset,
  Distribution,
  HintEntry,
  ModelSpec,
  ProgressFn,
  RowsModel,
  SimulationResult,
  StressPoint,
  SummaryStats,
  VariableInput,
} from "./types";
import { createRng, type Rng } from "./rng";
import {
  betaQuantile,
  normCdf,
  normQuantile,
  pertShape,
  quantile,
  sampleDistribution,
  samplePert,
  sampleTriangular,
  type EmpiricalSource,
} from "./distributions";
import { compileExpression } from "./expression";
import { createParamSampler, sampleIndexByWeight, type TrialParams } from "./fit";
import { analyzeSeries, drawTrendCoefficients, parseTimeValue, periodsPerYear, seriesLevel, type SeriesFit } from "./timeseries";
import { cholesky, nearestCorrelation, spearmanToPearson } from "./dependence";
import { defaultPrep, migrateSpec, V2_DEFAULTS } from "./migrate";
import { inWindow } from "../data/dates";

export const MIN_TRIALS = 100;
export const MAX_TRIALS = 200_000;
/** Correlation stress band: trials per run (§5.3). */
export const STRESS_TRIALS = 2_000;
const MAX_TRACKED_ROWS = 12;
const SENSITIVITY_SUBSAMPLE = 20_000;
const HIST_BINS = 40;
const Z975 = 1.959963984540054;
const FACTOR_LABEL = "Market conditions (shared)";

export interface SimulateOptions {
  /** Run the correlation stress band (default true; validate turns it off). */
  stress?: boolean;
  /** Column → sorted values for empirical inputs (default: read from the dataset). */
  empirical?: EmpiricalSource;
}

// =====================================================================================================================
// helpers
// =====================================================================================================================

/** Local numeric coercion: numbers pass, strings like "$1,200", "45%", "(300)" parse. */
function toNumber(v: CellValue | undefined): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  if (s === "") return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[\s,$€£¥%]/g, "");
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

function cell(row: Record<string, CellValue>, column: string | undefined): number | null {
  return column ? toNumber(row[column]) : null;
}

function clampTrials(n: number): number {
  if (!Number.isFinite(n)) return V2_DEFAULTS.trials;
  return Math.min(MAX_TRIALS, Math.max(MIN_TRIALS, Math.round(n)));
}

function hasBounds(t?: { lower?: number; upper?: number }): boolean {
  return !!t && ((t.lower !== undefined && Number.isFinite(t.lower)) || (t.upper !== undefined && Number.isFinite(t.upper)));
}

/** Empirical source over a dataset: each column's numbers sorted ascending (same array object on every call). */
function datasetSource(ds: Dataset): EmpiricalSource {
  const cache = new Map<string, Float64Array>();
  return (column: string) => {
    let s = cache.get(column);
    if (!s) {
      const vals: number[] = [];
      for (const r of ds.rows) {
        const v = cell(r, column);
        if (v !== null) vals.push(v);
      }
      s = Float64Array.from(vals).sort();
      cache.set(column, s);
    }
    return s;
  };
}

/** Standard-normal score → x for a distribution, fast. Closed forms where they exist, else a z-grid table (§5.2). */
const zTableCache = new WeakMap<object, (z: number) => number>();
function zQuantile(d: Distribution, empirical?: EmpiricalSource, points = 1025): (z: number) => number {
  const hit = zTableCache.get(d);
  if (hit) return hit;
  let f: (z: number) => number;
  if (d.type === "constant") {
    const v = d.value;
    f = () => v;
  } else if (d.type === "normal" && d.sd > 0 && !hasBounds(d.truncate)) {
    const { mean, sd } = d;
    f = (z) => mean + sd * z;
  } else if (d.type === "lognormal" && d.mean > 0 && d.sd > 0 && !hasBounds(d.truncate)) {
    const s2 = Math.log(1 + (d.sd * d.sd) / (d.mean * d.mean));
    const mu = Math.log(d.mean) - s2 / 2;
    const s = Math.sqrt(s2);
    f = (z) => Math.exp(mu + s * z);
  } else if (d.type === "gamma" || d.type === "studentT" || d.type === "pert" || (d.type === "empirical" && !!d.smooth && !d.discrete)) {
    f = zTable((u) => quantile(d, u, empirical), points);
  } else {
    f = (z) => quantile(d, normCdf(z), empirical);
  }
  zTableCache.set(d, f);
  return f;
}

/** Tabulate a quantile function on a z-grid over [−5, 5] (linear interpolation); exact beyond. */
function zTable(q: (u: number) => number, points: number): (z: number) => number {
  const Z = 5;
  const m = points - 1;
  const step = (2 * Z) / m;
  const table = new Float64Array(points);
  for (let i = 0; i < points; i++) {
    const z = -Z + i * step;
    table[i] = q(z < 0 ? normCdf(z) : 1 - normCdf(-z));
  }
  return (z) => {
    if (!(z > -Z && z < Z)) return q(normCdf(z));
    const pos = (z + Z) / step;
    const i = Math.min(m - 1, Math.floor(pos));
    return table[i] + (table[i + 1] - table[i]) * (pos - i);
  };
}

/** The hints a spec carries that are in force (not dismissed, not rejected by resolveHints). */
function activeHints(spec: CanonicalSpec): HintEntry[] {
  return (spec.context?.hints ?? []).filter((h) => !h.dismissed && h.applied !== false);
}

// =====================================================================================================================
// statistics
// =====================================================================================================================

/** Percentile of an ascending-sorted array, linear interpolation between order statistics (Hyndman–Fan type 7). */
function quantileSorted(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  if (n === 1) return sorted[0];
  const h = (n - 1) * q;
  const lo = Math.floor(h);
  const hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

export function summarize(samples: Float64Array): SummaryStats {
  const n = samples.length;
  if (n === 0) {
    return { mean: NaN, sd: NaN, min: NaN, max: NaN, p5: NaN, p10: NaN, p25: NaN, p50: NaN, p75: NaN, p90: NaN, p95: NaN, se: NaN };
  }
  let mean = 0;
  for (let i = 0; i < n; i++) mean += samples[i];
  mean /= n;
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = samples[i] - mean;
    ss += d * d;
  }
  const sd = n > 1 ? Math.sqrt(ss / (n - 1)) : 0;
  const sorted = Float64Array.from(samples).sort();
  const q = (p: number) => quantileSorted(sorted, p);
  return {
    mean,
    sd,
    min: sorted[0],
    max: sorted[n - 1],
    p5: q(0.05),
    p10: q(0.1),
    p25: q(0.25),
    p50: q(0.5),
    p75: q(0.75),
    p90: q(0.9),
    p95: q(0.95),
    se: sd / Math.sqrt(n),
  };
}

/** Ranks (1-based) with ties given their average rank. */
function ranks(x: ArrayLike<number>): Float64Array {
  const n = x.length;
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  idx.sort((a, b) => x[a] - x[b]);
  const r = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && x[idx[j + 1]] === x[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}

function pearson(x: ArrayLike<number>, y: ArrayLike<number>): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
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
  if (sxx === 0 || syy === 0) return 0;
  return sxy / Math.sqrt(sxx * syy);
}

/** Spearman rank correlation (Pearson on average ranks). Returns 0 when either series is constant. */
export function spearman(x: ArrayLike<number>, y: ArrayLike<number>): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
  const xs = x.length === n ? x : Array.prototype.slice.call(x, 0, n);
  const ys = y.length === n ? y : Array.prototype.slice.call(y, 0, n);
  return pearson(ranks(xs), ranks(ys));
}

function histogram(samples: Float64Array, sorted: Float64Array): { edges: number[]; counts: number[] } {
  let lo = quantileSorted(sorted, 0.005);
  let hi = quantileSorted(sorted, 0.995);
  if (!(hi > lo)) {
    const d = lo !== 0 ? Math.abs(lo) * 0.01 : 0.5;
    lo -= d;
    hi += d;
  }
  const width = (hi - lo) / HIST_BINS;
  const edges: number[] = [];
  for (let i = 0; i <= HIST_BINS; i++) edges.push(lo + i * width);
  edges[HIST_BINS] = hi;
  const counts = new Array<number>(HIST_BINS).fill(0);
  for (let i = 0; i < samples.length; i++) {
    let b = Math.floor((samples[i] - lo) / width);
    if (b < 0) b = 0;
    else if (b >= HIST_BINS) b = HIST_BINS - 1;
    counts[b]++;
  }
  return { edges, counts };
}

function sensitivityOf(labels: string[], series: Float64Array[], output: Float64Array): { label: string; rho: number }[] {
  const n = Math.min(output.length, SENSITIVITY_SUBSAMPLE); // trials are iid, so the first n are a random subsample
  const y = output.subarray(0, n);
  const out: { label: string; rho: number }[] = [];
  series.forEach((values, k) => {
    const x = values.subarray(0, n);
    let constant = true;
    for (let i = 1; i < n; i++)
      if (x[i] !== x[0]) {
        constant = false;
        break;
      }
    if (constant) return; // a fixed input cannot drive the result
    const rho = spearman(x, y);
    if (Number.isFinite(rho)) out.push({ label: labels[k], rho });
  });
  out.sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho));
  return out;
}

/** Share of samples meeting the target: above → P(X > v), below → P(X ≤ v). */
function targetShare(samples: ArrayLike<number>, target: { value: number; direction: "above" | "below" }): number {
  const v = target.value;
  let c = 0;
  const n = samples.length;
  if (target.direction === "below") {
    for (let i = 0; i < n; i++) if (samples[i] <= v) c++;
  } else for (let i = 0; i < n; i++) if (samples[i] > v) c++;
  return n ? c / n : NaN;
}

/** Wilson score 95% interval for a proportion (well behaved near 0 and 1, unlike p ± 1.96·SE). */
export function wilsonInterval(p: number, n: number, z = Z975): [number, number] {
  if (!(n > 0)) return [0, 1];
  const z2 = z * z;
  const den = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / den;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Distribution-free 95% CI of the q-quantile from order statistics: ranks Nq ∓ 1.96√(Nq(1 − q)) (§8.2). */
export function percentileInterval(sorted: ArrayLike<number>, q: number): [number, number] {
  const n = sorted.length;
  if (n === 0) return [NaN, NaN];
  const c = n * q;
  const h = Z975 * Math.sqrt(n * q * (1 - q));
  const lo = Math.min(n - 1, Math.max(0, Math.floor(c - h) - 1));
  const hi = Math.min(n - 1, Math.max(0, Math.ceil(c + h) - 1));
  return [sorted[lo], sorted[hi]];
}

/** Trials needed for a ±delta 95% half-width on a probability p: ⌈1.96² p(1 − p)/δ²⌉ (§8.2). */
export function trialsNeeded(p: number, delta: number): number {
  if (!(delta > 0) || !Number.isFinite(p)) return NaN;
  const q = Math.min(1, Math.max(0, p));
  return Math.ceil((1.96 * 1.96 * q * (1 - q)) / (delta * delta));
}

/** Type-1 quantile (inverse ECDF): the smallest x with share(X ≤ x) ≥ q. Used for the reorder point. */
function inverseEcdf(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  const k = Math.min(n - 1, Math.max(0, Math.ceil(q * n - 1e-9) - 1));
  return sorted[k];
}

// =====================================================================================================================
// engine interface
// =====================================================================================================================

interface RunOut {
  samples: Float64Array;
  series: Float64Array[];
  /** Per-period expression values (variables models, when requested). */
  periods?: Float64Array[];
}

interface Engine {
  labels: string[];
  run(n: number, rng: Rng, tick: (i: number) => void): RunOut;
  /** input id → [hits, draws]; accumulated across runs. */
  clips: Map<string, [number, number]>;
  dependenceNote?: string;
  /** A variant of this model at another correlation (stress band); undefined = no correlation knob. */
  atRho?: (rho: number) => Engine;
  /** Fixed shares reported as clipped regardless of the run (e.g. probabilities clamped at 1). */
  fixedClips?: Record<string, number>;
}

function concatRuns(a: RunOut, b: RunOut): RunOut {
  const cat = (x: Float64Array, y: Float64Array) => {
    const z = new Float64Array(x.length + y.length);
    z.set(x);
    z.set(y, x.length);
    return z;
  };
  return {
    samples: cat(a.samples, b.samples),
    series: a.series.map((s, k) => cat(s, b.series[k])),
    ...(a.periods && b.periods ? { periods: a.periods.map((s, k) => cat(s, b.periods![k])) } : {}),
  };
}

function addClip(clips: Map<string, [number, number]>, id: string, hits: number, draws: number) {
  const c = clips.get(id) ?? [0, 0];
  c[0] += hits;
  c[1] += draws;
  clips.set(id, c);
}

// =====================================================================================================================
// rows model (§5.3, §7)
// =====================================================================================================================

interface RowItem {
  label: string;
  kind: "amount" | "threePoint" | "constant";
  amount: number; // amount, or the constant (already × bias) for a degenerate three-point
  a: number; // widened three-point bounds
  m: number;
  b: number;
  p: number; // occurrence probability after scale, slip, multiplier and clamp
  thr: number; // Φ⁻¹(p) for the latent occurrence test
  group: number; // index into the groups, −1 = none
  expected: number;
  /** z → standardised three-point draw (a + (b − a)·B) for latent size draws. */
  zq?: (z: number) => number;
}

/** Parse a window bound to a UTC day. end=true: a bare YYYY or YYYY-MM means the last day of that period. */
function boundDay(s: string | undefined, end: boolean): number | null {
  if (!s) return null;
  const t = s.trim();
  let m = /^(\d{4})$/.exec(t);
  if (m) return Math.floor(Date.UTC(+m[1] + (end ? 1 : 0), 0, 1) / 86_400_000) - (end ? 1 : 0);
  m = /^(\d{4})-(\d{1,2})$/.exec(t);
  if (m) return Math.floor(Date.UTC(+m[1], +m[2] - 1 + (end ? 1 : 0), 1) / 86_400_000) - (end ? 1 : 0);
  const p = parseTimeValue(t);
  return p ? p.day : null;
}

/** q-quantile of PERT / triangular(a, m, b). */
function threePointQ(shape: "pert" | "triangular", a: number, m: number, b: number, u: number): number {
  const span = b - a;
  if (!(span > 0)) return a;
  const c = Math.min(1, Math.max(0, (m - a) / span));
  if (shape === "triangular") return a + span * (u < c ? Math.sqrt(u * c) : 1 - Math.sqrt((1 - u) * (1 - c)));
  return a + span * betaQuantile(1 + 4 * c, 1 + 4 * (1 - c), u);
}

/**
 * Three-point bounds widened for a percentile reading (§7.2): find a′ ≤ low and b′ ≥ high (mode fixed) so that the
 * q and 1 − q quantiles of PERT(a′, m, b′) (or the triangular) equal low and high, q = 0.05 or 0.10. Solved by a
 * damped 2-D Newton on (ln(m − a′), ln(b′ − m)), started from the common-scale solution. A common k on both sides
 * keeps the shape fixed and so cannot hit both percentiles (3/5/9 needs k = 1.50 below and 1.76 above); see
 * robust-modeling.md §13.2. For a non-negative quantity a′ is floored at 0 and only the upper side is solved.
 * Returns the bounds and the overall widening k = (b′ − a′)/(high − low).
 */
export function widenThreePoint(
  low: number,
  mode: number,
  high: number,
  meaning: "absolute" | "p5-p95" | "p10-p90",
  shape: "pert" | "triangular",
  nonNegative: boolean,
): { min: number; max: number; k: number } {
  if (meaning === "absolute" || !(high > low)) return { min: low, max: high, k: 1 };
  const q = meaning === "p5-p95" ? 0.05 : 0.1;
  const m = Math.min(high, Math.max(low, mode));
  const w = high - low;
  const tol = 1e-7 * Math.max(1, Math.abs(high), Math.abs(low));
  // start: common scale k with the width criterion
  const c = (m - low) / w;
  const lo0 = threePointQ(shape, 0, c, 1, q);
  const hi0 = threePointQ(shape, 0, c, 1, 1 - q);
  const k0 = 1 / Math.max(1e-6, hi0 - lo0);
  const floor = 0.02 * w; // keep both sides open so the solve is well posed when the mode sits on a bound
  let x1 = Math.log(Math.max(floor, k0 * (m - low)));
  let x2 = Math.log(Math.max(floor, k0 * (high - m)));
  const resid = (y1: number, y2: number): [number, number] => {
    const a = m - Math.exp(y1);
    const b = m + Math.exp(y2);
    return [threePointQ(shape, a, m, b, q) - low, threePointQ(shape, a, m, b, 1 - q) - high];
  };
  let r = resid(x1, x2);
  for (let it = 0; it < 50 && Math.max(Math.abs(r[0]), Math.abs(r[1])) > tol; it++) {
    const h = 1e-6;
    const ra = resid(x1 + h, x2);
    const rb = resid(x1, x2 + h);
    const j11 = (ra[0] - r[0]) / h;
    const j21 = (ra[1] - r[1]) / h;
    const j12 = (rb[0] - r[0]) / h;
    const j22 = (rb[1] - r[1]) / h;
    const det = j11 * j22 - j12 * j21;
    if (!(Math.abs(det) > 1e-300)) break;
    let d1 = (j22 * r[0] - j12 * r[1]) / det;
    let d2 = (-j21 * r[0] + j11 * r[1]) / det;
    const big = Math.max(Math.abs(d1), Math.abs(d2));
    if (big > 1) {
      d1 /= big;
      d2 /= big;
    }
    let step = 1;
    const norm = Math.hypot(r[0], r[1]);
    for (let ls = 0; ls < 20; ls++) {
      const t = resid(x1 - step * d1, x2 - step * d2);
      if (Math.hypot(t[0], t[1]) < norm) {
        x1 -= step * d1;
        x2 -= step * d2;
        r = t;
        break;
      }
      step /= 2;
      if (ls === 19) it = 50;
    }
  }
  let a = m - Math.exp(x1);
  let b = m + Math.exp(x2);
  if (nonNegative && low >= 0 && a < 0) {
    a = 0;
    // q_{1−q} is increasing in b′ with a′ = 0 fixed: bisection to hit `high`.
    let lo = Math.max(high, m);
    let hi = Math.max(lo + w, b);
    for (let i = 0; i < 60 && threePointQ(shape, 0, m, hi, 1 - q) < high; i++) hi *= 2;
    for (let i = 0; i < 200 && hi - lo > 1e-9 * Math.max(1, high); i++) {
      const mid = 0.5 * (lo + hi);
      if (threePointQ(shape, 0, m, mid, 1 - q) < high) lo = mid;
      else hi = mid;
    }
    b = 0.5 * (lo + hi);
  }
  return { min: a, max: b, k: (b - a) / w };
}

/** Per-value probability scale (§2.3): mostly percents → the whole column ÷ 100; otherwise a value in (1, 100] ÷ 100. */
function probabilityScaler(ds: Dataset, column: string): (v: number) => number {
  let fr = 0;
  let pc = 0;
  for (const r of ds.rows) {
    const v = cell(r, column);
    if (v === null) continue;
    if (v >= 0 && v <= 1) fr++;
    else if (v > 1 && v <= 100) pc++;
  }
  const total = fr + pc;
  if (total > 0 && pc / total >= 0.9) return (v) => v / 100;
  return (v) => (v > 1 && v <= 100 ? v / 100 : v);
}

interface RowsSetup {
  rows: RowItem[];
  groups: number;
  threePoint: boolean;
  pert: boolean;
  bias: number;
  noise: { mu: number; sigma: number; mult: number } | null; // lognormal multiplier (mean 1 − d, CV cv)
  hasProbability: boolean;
  clampedShare: number;
  /** Latent size tables (RowItem.zq) built. */
  tablesBuilt?: boolean;
}

function setupRows(m: CanonicalRowsModel, ds: Dataset): RowsSetup {
  const threePoint = Boolean(m.lowColumn && m.highColumn && m.modeColumn);
  if (!threePoint && !m.amountColumn) throw new Error("This model needs an amount column, or low / most-likely / high columns.");
  const pert = m.threePointShape !== "triangular";
  const scaleP = m.probabilityColumn ? probabilityScaler(ds, m.probabilityColumn) : (v: number) => v;
  const mult = Number.isFinite(m.probabilityMultiplier) ? m.probabilityMultiplier : 1;
  const slip = m.slip !== undefined && Number.isFinite(m.slip) ? Math.min(1, Math.max(0, m.slip)) : 0;
  const bias = Number.isFinite(m.estimateBias) && m.estimateBias > 0 ? m.estimateBias : 1;

  // non-negative three-point quantity (durations, costs): every low ≥ 0
  let nonNeg = true;
  if (threePoint)
    for (const r of ds.rows) {
      const lo = cell(r, m.lowColumn);
      if (lo !== null && lo < 0) nonNeg = false;
    }

  const groupIndex = new Map<string, number>();
  const groupCol = m.dependence.method === "factor" ? m.dependence.groupColumn : undefined;
  const rows: RowItem[] = [];
  let clamped = 0;
  ds.rows.forEach((r, i) => {
    // §7.11 via the shared helper (ADR 0007): coarser-precision comparison, unparseable = out. A no-op on a dataset
    // prepareForSpec already windowed; it matters for expectedRowsTotal on a raw dataset.
    if (m.window && !inWindow(r[m.window.dateColumn], m.window)) return;
    let p = 1;
    if (m.probabilityColumn) {
      const raw = cell(r, m.probabilityColumn);
      if (raw === null) return;
      const pr = scaleP(raw) * (1 - slip) * mult;
      if (pr > 1) clamped++;
      p = Math.min(1, Math.max(0, pr));
    } else if (slip > 0) p = 1 - slip;
    const labelRaw = m.labelColumn ? r[m.labelColumn] : null;
    const label = labelRaw !== null && labelRaw !== undefined && String(labelRaw).trim() !== "" ? String(labelRaw) : `Row ${i + 1}`;
    let group = -1;
    if (groupCol) {
      const g = r[groupCol];
      const key = g === null || g === undefined ? "" : String(g);
      if (!groupIndex.has(key)) groupIndex.set(key, groupIndex.size);
      group = groupIndex.get(key)!;
    }
    const thr = p >= 1 ? Infinity : p <= 0 ? -Infinity : normQuantile(p);

    if (threePoint) {
      let low = cell(r, m.lowColumn);
      let high = cell(r, m.highColumn);
      const modeRaw = cell(r, m.modeColumn);
      if (low === null || high === null || modeRaw === null) return;
      if (low > high) [low, high] = [high, low];
      const mode = Math.min(high, Math.max(low, modeRaw));
      if (low === high) {
        rows.push({ label, kind: "constant", amount: low * bias, a: low, m: mode, b: high, p, thr, group, expected: low * bias * p });
        return;
      }
      const w = widenThreePoint(low, mode, high, m.boundsMeaning, pert ? "pert" : "triangular", nonNeg);
      const a = w.min;
      const b = w.max;
      const mean = pert ? (a + 4 * mode + b) / 6 : (a + mode + b) / 3;
      rows.push({ label, kind: "threePoint", amount: 0, a, m: mode, b, p, thr, group, expected: mean * bias * p });
    } else {
      const amount = cell(r, m.amountColumn);
      if (amount === null) return;
      const d = Math.min(1, Math.max(0, m.amountNoise.discount || 0));
      rows.push({ label, kind: "amount", amount, a: 0, m: 0, b: 0, p, thr, group, expected: amount * (1 - d) * p });
    }
  });

  const cv = Number.isFinite(m.amountNoise.cv) && m.amountNoise.cv > 0 ? m.amountNoise.cv : 0;
  const d = Math.min(1, Math.max(0, m.amountNoise.discount || 0));
  let noise: RowsSetup["noise"] = null;
  if (!threePoint && (cv > 0 || d > 0)) {
    const s2 = Math.log(1 + cv * cv);
    noise = { mu: Math.log(Math.max(1e-300, 1 - d)) - s2 / 2, sigma: Math.sqrt(s2), mult: 1 - d };
  }
  return {
    rows,
    groups: groupIndex.size,
    threePoint,
    pert,
    bias,
    noise,
    hasProbability: Boolean(m.probabilityColumn) || slip > 0,
    clampedShare: rows.length ? clamped / rows.length : 0,
  };
}

function rowsEngine(m: CanonicalRowsModel, ds: Dataset, setup?: RowsSetup, rhoOverride?: number): Engine {
  const S = setup ?? setupRows(m, ds);
  const { rows, threePoint, pert, bias, noise } = S;
  const factor = m.dependence.method === "factor";
  const rhoB = Math.min(0.95, Math.max(0, rhoOverride ?? (factor ? (m.dependence.strength ?? 0) : 0)));
  const grouped = S.groups > 0 && (factor || rhoOverride !== undefined);
  let rhoW = grouped ? Math.min(0.95, Math.max(rhoB, m.dependence.withinGroup ?? rhoB)) : rhoB;
  if (rhoOverride === 0) rhoW = 0;
  const latent = rhoB > 0 || rhoW > 0;
  const sb = Math.sqrt(rhoB);
  const sg = Math.sqrt(Math.max(0, rhoW - rhoB));
  const se = Math.sqrt(1 - rhoW);
  // Size shares the occurrence factor for three-point models and for amounts without probabilities; pipelines draw
  // the amount noise on a separate factor M′ (§5.3).
  const sizeShared = threePoint || !S.hasProbability;
  const sizeLatent = latent && (threePoint || noise !== null);

  // z → size tables depend only on each row's shape, so they are built once per setup and shared with the stress variants.
  if (sizeLatent && threePoint && !S.tablesBuilt) {
    S.tablesBuilt = true;
    for (const r of rows)
      if (r.kind === "threePoint") {
        const span = r.b - r.a;
        const a = r.a;
        if (pert) {
          const { alpha, beta } = pertShape(r.a, r.m, r.b);
          const t = zTable((u) => betaQuantile(alpha, beta, u), 257);
          r.zq = (z) => a + span * t(z);
        } else {
          const fc = (r.m - r.a) / span;
          r.zq = (z) => {
            const u = normCdf(z);
            return a + span * (u < fc ? Math.sqrt(u * fc) : 1 - Math.sqrt((1 - u) * (1 - fc)));
          };
        }
      }
  }

  const order = rows.map((_, i) => i).sort((a, b) => Math.abs(rows[b].expected) - Math.abs(rows[a].expected));
  const trackedIdx = order.slice(0, MAX_TRACKED_ROWS);
  const slot = new Int32Array(rows.length).fill(-1);
  trackedIdx.forEach((ri, k) => (slot[ri] = k));
  const labels = trackedIdx.map((ri) => rows[ri].label);
  const trackFactor = latent && rhoB > 0;
  if (trackFactor) labels.push(FACTOR_LABEL);

  const G = new Float64Array(S.groups);
  const G2 = new Float64Array(S.groups);
  const nRows = rows.length;

  const engine: Engine = {
    labels,
    clips: new Map(),
    fixedClips: S.clampedShare > 0 ? { probability: S.clampedShare } : undefined,
    run(n, rng, tick) {
      const samples = new Float64Array(n);
      const series = labels.map(() => new Float64Array(n));
      const fSeries = trackFactor ? series[series.length - 1] : null;
      for (let t = 0; t < n; t++) {
        let M = 0;
        let M2 = 0;
        if (latent) {
          M = rng.normal();
          if (grouped) for (let g = 0; g < G.length; g++) G[g] = rng.normal();
          if (sizeLatent) {
            if (sizeShared) {
              M2 = M;
              if (grouped) G2.set(G);
            } else {
              M2 = rng.normal();
              if (grouped) for (let g = 0; g < G2.length; g++) G2[g] = rng.normal();
            }
          }
        }
        let total = 0;
        for (let j = 0; j < nRows; j++) {
          const r = rows[j];
          let occurs: boolean;
          if (r.p >= 1) occurs = true;
          else if (r.p <= 0) occurs = false;
          else if (latent) {
            const z = sb * M + (r.group >= 0 ? sg * G[r.group] : 0) + se * rng.normal();
            occurs = z < r.thr;
          } else occurs = rng.next() < r.p;
          let contrib = 0;
          if (occurs) {
            if (r.kind === "amount") {
              if (!noise) contrib = r.amount;
              else if (noise.sigma === 0) contrib = r.amount * noise.mult;
              else {
                const z = sizeLatent ? sb * M2 + (r.group >= 0 ? sg * G2[r.group] : 0) + se * rng.normal() : rng.normal();
                contrib = r.amount * Math.exp(noise.mu + noise.sigma * z);
              }
            } else if (r.kind === "threePoint") {
              let x: number;
              if (sizeLatent && r.zq) x = r.zq(sb * M2 + (r.group >= 0 ? sg * G2[r.group] : 0) + se * rng.normal());
              else x = pert ? samplePert(r.a, r.m, r.b, rng) : sampleTriangular(r.a, r.m, r.b, rng);
              contrib = x * bias;
            } else contrib = r.amount;
          }
          total += contrib;
          const k = slot[j];
          if (k >= 0) series[k][t] = contrib;
        }
        samples[t] = total;
        if (fSeries) fSeries[t] = M;
        tick(t + 1);
      }
      return { samples, series };
    },
    atRho: (rho) => rowsEngine(m, ds, S, rho),
  };
  if (latent && rhoOverride === undefined) {
    // copy.md results.drivers.shared; the strengths (rhoB, rhoW) stay in the spec for "More details".
    const what = threePoint ? "Tasks" : S.hasProbability ? "Deals" : "Items";
    engine.dependenceNote = `${what}${grouped && rhoW > rhoB ? `, especially those with the same ${m.dependence.groupColumn},` : ""} move together, so they share credit for the result.`;
  }
  return engine;
}

/** Analytic expected total of a rows model: Σ E[base]·p with the v2 widening, bias, discount, window and slip. */
export function expectedRowsTotal(m: RowsModel | CanonicalRowsModel, ds: Dataset): number {
  const canon = migrateSpec({
    version: 2,
    template: "uncertain-amount-rollup",
    title: "",
    explanation: "",
    assumptions: [],
    model: m as RowsModel,
    output: { label: "", unit: "number" },
    trials: 1,
    seed: 1,
    parameters: [],
    context: { asOf: "2000-01-01", hints: [] },
    // Full v2 shape (prep/context/autoTrials are becoming required, contract §4). The rows here are already prepared
    // by the caller; prep only feeds migrateSpec, which keeps v1 behaviour for duplicates.
    prep: { ...defaultPrep(), duplicates: "keep" },
    autoTrials: false,
  }).model as CanonicalRowsModel;
  return setupRows(canon, ds).rows.reduce((s, r) => s + r.expected, 0);
}

// =====================================================================================================================
// variables model (§3.6, §4.6–4.7, §5.2)
// =====================================================================================================================

interface SeriesState {
  fit: SeriesFit;
  /** Draws its residual time position from the shared τ (§4.7); false = independent τ or a copula member. */
  shared: boolean;
  /** Sorted scaled innovations (for the copula inverse ECDF). */
  sortedInnov?: Float64Array;
  sdU: number;
}

interface VarsSetup {
  ids: string[];
  fn: (vars: Record<string, number>) => number;
  horizon: number;
  empirical: EmpiricalSource;
  series: (SeriesState | null)[];
  samplers: (((rng: Rng) => TrialParams) | null)[];
  drift: Float64Array[]; // per input, per period multiplier (1 = none)
  levelF: Float64Array[];
  levelD: Float64Array[];
  bootstrap: Float64Array[] | null;
  useRow: boolean[];
  /** Copula member ids (in input order) from the spec's matrix / strength. */
  copulaIdx: number[];
  copulaSpearman: number[][] | null;
  repairNote?: string;
  notes: string[];
}

function seriesFutureDays(ds: Dataset, timeColumn: string, grain: string, h: number): number[] | null {
  let last: ReturnType<typeof parseTimeValue> = null;
  for (const r of ds.rows) {
    const v = r[timeColumn];
    const p = v === null || v === undefined ? null : parseTimeValue(v);
    if (p && (!last || p.day > last.day)) last = p;
  }
  if (!last) return null;
  const out: number[] = [];
  for (let j = 1; j <= h; j++) {
    let ms: number;
    if (grain === "month") ms = Date.UTC(last.year, last.month + j, 1);
    else if (grain === "quarter") ms = Date.UTC(last.year, last.month + 3 * j, 1);
    else if (grain === "year") ms = Date.UTC(last.year + j, 0, 1);
    else if (grain === "week") ms = (last.day + 7 * j) * 86_400_000;
    else ms = (last.day + j) * 86_400_000;
    out.push(Math.floor(ms / 86_400_000));
  }
  return out;
}

function setupVariables(spec: CanonicalSpec, m: CanonicalVariablesModel, ds: Dataset, empiricalOpt?: EmpiricalSource): VarsSetup {
  const inputs = m.inputs;
  if (inputs.length === 0) throw new Error("This model has no inputs.");
  const ids = inputs.map((x) => x.id);
  const fn = compileExpression(m.expression, ids);
  const horizon = Math.max(1, Math.floor(Number.isFinite(m.horizon) ? m.horizon : 1));
  const empirical = empiricalOpt ?? datasetSource(ds);
  const notes: string[] = [];
  for (const inp of inputs) if (inp.dist.type === "empirical") {
    const v = empirical(inp.dist.column);
    if (!v || v.length === 0) throw new Error(`Column '${inp.dist.column}' has no numbers to resample.`);
  }

  // ---- series inputs (§4) ----
  const ts = m.timeSeries;
  const dep = m.dependence;
  const explicitIndependent = dep.method === "independent" && dep.source === "user";
  const series: (SeriesState | null)[] = inputs.map((inp) => {
    if (!ts || !inp.column || !ts.series.includes(inp.id)) return null;
    const fit = analyzeSeries(ds, ts.timeColumn, inp.column, {
      granularity: ts.granularity,
      trend: ts.trend,
      seasonality: ts.seasonality,
      residuals: ts.residuals,
      horizon,
    });
    const u = fit.innovations;
    let s = 0;
    for (const v of u) s += v * v;
    const sdU = u.length ? Math.sqrt(s / u.length) * fit.scale : 0;
    return { fit, shared: !explicitIndependent, sdU };
  });

  // ---- parameter uncertainty (§3.6): auto = on when n < 30 ----
  const samplers = inputs.map((inp, k) => {
    if (series[k] || !inp.column) return null;
    const d = inp.dist;
    if (d.type === "constant" || d.type === "studentT") return null;
    const n = empirical(inp.column).length;
    const on = m.paramUncertainty === "on" ? n >= 2 : m.paramUncertainty === "auto" ? n >= 2 && n < 30 : false;
    if (!on) return null;
    if (d.type === "empirical" && d.column !== inp.column) return createParamSampler(d, empirical(d.column).length, { seed: (spec.seed | 0) + 101 * (k + 1) });
    return createParamSampler(d, n, { seed: (spec.seed | 0) + 101 * (k + 1) });
  });

  // ---- drift / level (knob + hints, §4.6, §11) ----
  const ppy = ts ? periodsPerYear(ts.granularity) : NaN;
  const futureDays = ts ? seriesFutureDays(ds, ts.timeColumn, ts.granularity, horizon) : null;
  const ones = () => new Float64Array(horizon).fill(1);
  const drift = inputs.map(() => ones());
  const levelF = inputs.map(() => ones());
  const levelD = inputs.map(() => new Float64Array(horizon));
  const fromIndex = (from?: string): number => {
    if (!from || !futureDays) return 0;
    const d0 = boundDay(from, false);
    if (d0 === null) return 0;
    const j = futureDays.findIndex((d) => d >= d0);
    return j < 0 ? horizon : j;
  };
  const applyDrift = (k: number, rate: number, from?: string) => {
    if (!Number.isFinite(rate) || rate === 0 || !(ppy > 0)) return;
    const j0 = fromIndex(from);
    for (let j = j0; j < horizon; j++) drift[k][j] *= Math.pow(1 + rate, (j - j0 + 1) / ppy);
  };
  const knobDrift = ts?.drift;
  inputs.forEach((_, k) => {
    if (series[k] && knobDrift !== undefined) applyDrift(k, knobDrift);
  });
  for (const h of activeHints(spec)) {
    if (h.kind === "drift") {
      inputs.forEach((inp, k) => {
        if (h.column ? inp.column === h.column : series[k] !== null && knobDrift === undefined) applyDrift(k, h.ratePerYear, h.from);
      });
    } else if (h.kind === "level") {
      inputs.forEach((inp, k) => {
        if (inp.column !== h.column) return;
        const j0 = fromIndex(h.from);
        for (let j = j0; j < horizon; j++) {
          if (h.factor !== undefined && Number.isFinite(h.factor)) levelF[k][j] *= h.factor;
          if (h.delta !== undefined && Number.isFinite(h.delta)) levelD[k][j] += h.delta;
        }
      });
    }
  }

  // ---- bootstrapRows (v1 semantics for inputs that follow their data) ----
  let bootstrap: Float64Array[] | null = null;
  const useRow = inputs.map((inp, k) => {
    if (dep.method !== "bootstrapRows" || series[k] || !inp.column) return false;
    // An input the user pinned to another shape is drawn from it, not from the rows (fixes audit PP-2).
    if (inp.dist.type !== "empirical" && inp.fitMode !== undefined && inp.fitMode !== "auto") return false;
    return true;
  });
  if (dep.method === "bootstrapRows" && useRow.some(Boolean)) {
    bootstrap = [];
    for (const r of ds.rows) {
      const vals = new Float64Array(inputs.length).fill(NaN);
      let any = false;
      inputs.forEach((inp, k) => {
        if (!useRow[k]) return;
        const v = cell(r, inp.column);
        if (v !== null) {
          vals[k] = v;
          any = true;
        }
      });
      if (any) bootstrap.push(vals);
    }
    if (bootstrap.length === 0) throw new Error("No usable rows to resample for this model.");
    const pinned = inputs.filter((inp, k) => !useRow[k] && inp.column && !series[k]);
    if (pinned.length) notes.push(`${pinned.map((i) => i.label || i.id).join(", ")} ${pinned.length === 1 ? "uses" : "use"} the shape you chose, so ${pinned.length === 1 ? "it varies" : "they vary"} on ${pinned.length === 1 ? "its" : "their"} own instead of replaying your past rows.`);
  }

  // ---- Gaussian copula members (§5.2) ----
  let copulaIdx: number[] = [];
  let copulaSpearman: number[][] | null = null;
  if (dep.method === "copula") {
    const strength = dep.strength !== undefined && Number.isFinite(dep.strength) ? dep.strength : undefined;
    const matIds = dep.matrix?.ids ?? [];
    const members = matIds.length ? matIds.map((id) => ids.indexOf(id)).filter((k) => k >= 0) : strength !== undefined ? ids.map((_, k) => k) : [];
    copulaIdx = [...new Set(members)].sort((a, b) => a - b);
    if (copulaIdx.length >= 2) {
      copulaSpearman = copulaIdx.map((ki, i) =>
        copulaIdx.map((kj, j) => {
          if (i === j) return 1;
          if (strength !== undefined) return Math.max(-0.95, Math.min(0.95, strength));
          const a = matIds.indexOf(ids[ki]);
          const b = matIds.indexOf(ids[kj]);
          const v = dep.matrix!.spearman[a]?.[b];
          return Number.isFinite(v) ? v : 0;
        }),
      );
      for (const k of copulaIdx) if (series[k]) series[k]!.shared = false;
    } else copulaIdx = [];
    if (copulaIdx.length === 0) notes.push("No inputs were linked, so each one varies on its own.");
  }
  for (const k of copulaIdx) {
    const s = series[k];
    if (s && s.fit.residualMethod !== "normal") s.sortedInnov = Float64Array.from(s.fit.innovations.map((u) => u * s.fit.scale)).sort();
  }
  return { ids, fn, horizon, empirical, series, samplers, drift, levelF, levelD, bootstrap, useRow, copulaIdx, copulaSpearman, notes };
}

/** Cholesky factor of the copula's Pearson matrix from Spearman entries (nearest correlation matrix first, §5.2.1). */
function copulaFactor(spearmanM: number[][]): { L: number[][]; maxChange: number } {
  const R = spearmanM.map((row, i) => row.map((v, j) => (i === j ? 1 : spearmanToPearson(v))));
  const near = nearestCorrelation(R);
  return { L: cholesky(near.matrix), maxChange: near.maxChange };
}

/** Correlation of the trend-coefficient draws across series that share τ: the Pearson correlation of their residuals. */
function residualCorrelation(fits: SeriesFit[]): number[][] {
  const k = fits.length;
  const R: number[][] = fits.map((_, i) => fits.map((__, j) => (i === j ? 1 : 0)));
  for (let i = 0; i < k; i++)
    for (let j = i + 1; j < k; j++) {
      const a = fits[i];
      const b = fits[j];
      // align on the calendar index t (the same time column, so equal t = the same period when both start together)
      const offA = a.t.length ? a.t[0] : 0;
      const offB = b.t.length ? b.t[0] : 0;
      const mapB = new Map<number, number>();
      b.t.forEach((t, idx) => mapB.set(t + offB, idx));
      const xs: number[] = [];
      const ys: number[] = [];
      a.t.forEach((t, idx) => {
        const jb = mapB.get(t + offA);
        if (jb !== undefined) {
          xs.push(a.residuals[idx]);
          ys.push(b.residuals[jb]);
        }
      });
      const r = xs.length >= 3 ? pearson(xs, ys) : 0;
      R[i][j] = R[j][i] = Math.max(-0.999, Math.min(0.999, r));
    }
  return R;
}

function variablesEngine(spec: CanonicalSpec, m: CanonicalVariablesModel, ds: Dataset, empiricalOpt?: EmpiricalSource, setup?: VarsSetup, override?: number, recordPeriods = false): Engine {
  const S = setup ?? setupVariables(spec, m, ds, empiricalOpt);
  const inputs = m.inputs;
  const { ids, fn, horizon, empirical, series, samplers, drift, levelF, levelD, bootstrap, useRow } = S;
  const nIn = inputs.length;
  const agg = m.aggregate;
  const clips = new Map<string, [number, number]>();
  const notes = [...S.notes];

  // copula (possibly at a stress override)
  let copIdx = S.copulaIdx;
  let L: number[][] | null = null;
  if (override !== undefined && S.copulaIdx.length >= 2) {
    if (override > 0) L = copulaFactor(S.copulaIdx.map((_, i) => S.copulaIdx.map((__, j) => (i === j ? 1 : override)))).L;
    else copIdx = [];
  } else if (S.copulaSpearman) {
    const f = copulaFactor(S.copulaSpearman);
    L = f.L;
    if (f.maxChange > 0.05) notes.push('The links between your inputs didn\'t fit together, so we adjusted them slightly. See "How inputs behave".');
  }
  const copPos = new Int32Array(nIn).fill(-1);
  copIdx.forEach((k, i) => (copPos[k] = i));
  const nCop = copIdx.length;
  const eps = new Float64Array(nCop);
  const zc = new Float64Array(nCop);

  // series groups
  const sIdx: number[] = [];
  inputs.forEach((_, k) => {
    if (series[k]) sIdx.push(k);
  });
  const sharedIdx = sIdx.filter((k) => series[k]!.shared && copPos[k] < 0);
  const anyArShared = sharedIdx.some((k) => (series[k]!.fit.ar1 ?? 0) !== 0);
  // β draws correlated across the series that share τ (same design → Cov(β̂ᵢ, β̂ⱼ) = ρᵢⱼ σᵢσⱼ (XᵀX)⁻¹)
  let betaL: number[][] | null = null;
  if (sharedIdx.length >= 2) {
    const R = residualCorrelation(sharedIdx.map((k) => series[k]!.fit));
    betaL = cholesky(nearestCorrelation(R).matrix);
  }
  const betaPos = new Int32Array(nIn).fill(-1);
  sharedIdx.forEach((k, i) => (betaPos[k] = i));
  const betaChol = sIdx.map(() => null as null | { l11: number; l21: number; l22: number });
  const cholOf = (fit: SeriesFit) => {
    const C = fit.covariance;
    const l11 = Math.sqrt(Math.max(0, C[0][0]));
    if (fit.coefficients.length === 1) return { l11, l21: 0, l22: 0 };
    const l21 = l11 > 0 ? C[1][0] / l11 : 0;
    return { l11, l21, l22: Math.sqrt(Math.max(0, C[1][1] - l21 * l21)) };
  };
  sIdx.forEach((k, i) => (betaChol[i] = cholOf(series[k]!.fit)));
  const sPos = new Int32Array(nIn).fill(-1);
  sIdx.forEach((k, i) => (sPos[k] = i));
  const trendUnc = m.timeSeries?.trendUncertainty !== false;

  const labels = inputs.map((inp) => inp.label || inp.id);
  const roundK = inputs.map((inp) => inp.round === true);
  const isLog = inputs.map((_, k) => series[k]?.fit.trend === "loglinear");
  let note = notes.length ? notes.join(" ") : undefined;
  const linked = nCop >= 2 || sharedIdx.length >= 2 || (bootstrap !== null && useRow.filter(Boolean).length >= 2);
  if (linked && override === undefined) note = ["Your inputs move together, so they share credit for the result.", ...notes].join(" ");

  const engine: Engine = {
    labels,
    clips,
    dependenceNote: note,
    run(n, rng, tick) {
      const samples = new Float64Array(n);
      const sums = inputs.map(() => new Float64Array(n));
      const periods = recordPeriods ? Array.from({ length: horizon }, () => new Float64Array(n)) : undefined;
      const vars: Record<string, number> = {};
      const acc = new Float64Array(nIn);
      const trialDist: (TrialParams | null)[] = new Array(nIn).fill(null);
      const betas: number[][] = sIdx.map(() => [0, 0]);
      const prevE = new Float64Array(nIn);
      const wz = new Float64Array(sharedIdx.length * 2);
      let rejHits = new Float64Array(nIn);
      for (let t = 0; t < n; t++) {
        // ---- per-trial draws: parameters and trend coefficients ----
        for (let k = 0; k < nIn; k++) trialDist[k] = samplers[k] ? samplers[k]!(rng) : null;
        if (trendUnc && sIdx.length) {
          // correlated standard normals for the shared group, independent for the rest
          if (betaL) {
            for (let c = 0; c < 2; c++) {
              const raw = sharedIdx.map(() => rng.normal());
              for (let i = 0; i < sharedIdx.length; i++) {
                let s = 0;
                for (let j = 0; j <= i; j++) s += betaL[i][j] * raw[j];
                wz[i * 2 + c] = s;
              }
            }
          }
          sIdx.forEach((k, i) => {
            const fit = series[k]!.fit;
            const bp = betaPos[k];
            if (bp >= 0 && betaL) {
              const ch = betaChol[i]!;
              const z1 = wz[bp * 2];
              const z2 = wz[bp * 2 + 1];
              betas[i][0] = fit.coefficients[0] + ch.l11 * z1;
              betas[i][1] = fit.coefficients.length > 1 ? fit.coefficients[1] + ch.l21 * z1 + ch.l22 * z2 : 0;
            } else {
              const b = drawTrendCoefficients(fit, rng);
              betas[i][0] = b[0];
              betas[i][1] = b[1] ?? 0;
            }
          });
        } else
          sIdx.forEach((k, i) => {
            const c = series[k]!.fit.coefficients;
            betas[i][0] = c[0];
            betas[i][1] = c[1] ?? 0;
          });
        for (const k of sIdx) prevE[k] = series[k]!.fit.lastResidual;

        acc.fill(0);
        let out = agg === "min" ? Infinity : agg === "max" ? -Infinity : 0;
        for (let j = 0; j < horizon; j++) {
          // shared residual time position τ for this period (§4.7)
          const tauU = sharedIdx.length ? rng.next() : 0;
          if (nCop) {
            for (let i = 0; i < nCop; i++) eps[i] = rng.normal();
            for (let i = 0; i < nCop; i++) {
              let s = 0;
              const row = L ? L[i] : null;
              if (row) for (let q = 0; q <= i; q++) s += row[q] * eps[q];
              else s = eps[i];
              zc[i] = s;
            }
          }
          const brow = bootstrap ? bootstrap[Math.floor(rng.next() * bootstrap.length)] : null;
          for (let k = 0; k < nIn; k++) {
            let x: number;
            const st = series[k];
            if (st) {
              const fit = st.fit;
              const phi = fit.ar1 ?? 0;
              const u = fit.innovations;
              const nu = u.length;
              const drawShock = (): number => {
                if (nu === 0) return 0;
                const cp = copPos[k];
                if (cp >= 0) {
                  if (fit.residualMethod === "normal" || !st.sortedInnov) return st.sdU * zc[cp];
                  const uu = normCdf(zc[cp]);
                  const sv = st.sortedInnov;
                  return sv[Math.min(sv.length - 1, Math.max(0, Math.ceil(uu * sv.length) - 1))];
                }
                if (fit.residualMethod === "normal") return st.sdU * rng.normal();
                let idx: number;
                if (st.shared && sharedIdx.length >= 2) {
                  // positions 0..n−1 of the observed residuals; AR(1) innovation i belongs to position i + 1
                  const nPos = fit.residuals.length;
                  if (anyArShared) {
                    const pos = 1 + Math.floor(tauU * (nPos - 1));
                    idx = phi !== 0 ? pos - 1 : pos;
                  } else idx = Math.floor(tauU * nPos);
                  idx = Math.min(nu - 1, Math.max(0, idx));
                } else idx = Math.floor(rng.next() * nu);
                return u[idx] * fit.scale;
              };
              const tt = fit.lastT + 1 + j;
              const bi = sPos[k];
              const lvl = seriesLevel(fit, tt, betas[bi]);
              let e = phi * prevE[k] + drawShock();
              let v = isLog[k] ? Math.exp(lvl + e) : lvl + e;
              if (fit.nonNegative && v < 0) {
                rejHits[k]++;
                for (let tries = 0; tries < 20 && v < 0 && nu > 0; tries++) {
                  e = phi * prevE[k] + (fit.residualMethod === "normal" ? st.sdU * rng.normal() : u[Math.floor(rng.next() * nu)] * fit.scale);
                  v = lvl + e;
                }
                if (v < 0) v = 0;
              }
              prevE[k] = e;
              x = v;
            } else {
              const rv = brow && useRow[k] ? brow[k] : NaN;
              if (!Number.isNaN(rv)) x = rv;
              else {
                const tp = trialDist[k];
                const d = tp ? tp.dist : inputs[k].dist;
                const cp = copPos[k];
                if (tp?.cumWeights) {
                  const sorted = empirical((d as Extract<Distribution, { type: "empirical" }>).column);
                  const w = tp.cumWeights;
                  let i: number;
                  if (cp >= 0) {
                    const uu = normCdf(zc[cp]);
                    let lo = 0;
                    let hi = w.length - 1;
                    while (lo < hi) {
                      const mid = (lo + hi) >>> 1;
                      if (w[mid] < uu) lo = mid + 1;
                      else hi = mid;
                    }
                    i = lo;
                  } else i = sampleIndexByWeight(w, rng);
                  x = sorted[Math.min(sorted.length - 1, i)];
                } else if (cp >= 0) x = zQuantile(d, empirical, tp ? 129 : 1025)(zc[cp]); // per-trial bank entries: a coarse table
                else x = sampleDistribution(d, rng, empirical);
              }
            }
            if (drift[k][j] !== 1) x *= drift[k][j];
            if (levelF[k][j] !== 1 || levelD[k][j] !== 0) x = x * levelF[k][j] + levelD[k][j];
            if (roundK[k]) x = Math.round(x);
            acc[k] += x;
            vars[ids[k]] = x;
          }
          const y = fn(vars);
          if (!Number.isFinite(y)) throw new Error(`The formula '${m.expression}' produced a non-number (for example dividing by zero). Check the inputs.`);
          if (periods) periods[j][t] = y;
          if (agg === "sum" || agg === "mean") out += y;
          else if (agg === "last") out = y;
          else if (agg === "min") {
            if (y < out) out = y;
          } else if (y > out) out = y;
        }
        samples[t] = agg === "mean" ? out / horizon : out;
        for (let k = 0; k < nIn; k++) sums[k][t] = acc[k] / horizon;
        tick(t + 1);
      }
      for (const k of sIdx) if (series[k]!.fit.nonNegative) addClip(clips, ids[k], rejHits[k], n * horizon);
      rejHits = new Float64Array(nIn);
      return { samples, series: sums, ...(periods ? { periods } : {}) };
    },
  };
  if (S.copulaIdx.length >= 2) engine.atRho = (rho) => variablesEngine(spec, m, ds, empiricalOpt, S, rho, recordPeriods);
  return engine;
}

// =====================================================================================================================
// compound: lead-time demand (§6, ADR 0005)
// =====================================================================================================================

interface CompoundRun extends RunOut {
  lead: Float64Array;
}

function compoundEngine(spec: CanonicalSpec, m: CompoundModel, ds: Dataset, empiricalOpt?: EmpiricalSource): Engine & { service: true } {
  const empirical = empiricalOpt ?? datasetSource(ds);
  const D = m.demand;
  const LT = m.leadTime;
  for (const inp of [D, LT]) if (inp.dist.type === "empirical") {
    const v = empirical(inp.dist.column);
    if (!v || v.length === 0) throw new Error(`Column '${inp.dist.column}' has no numbers to resample.`);
  }
  const review = m.reviewPeriod !== undefined && Number.isFinite(m.reviewPeriod) && m.reviewPeriod > 0 ? m.reviewPeriod : 0;
  const notes: string[] = [];

  // demand history in time order (block / ar1)
  let history: Float64Array | null = null;
  let method = m.dailyMethod;
  if (method !== "iid") {
    if (!D.column) {
      notes.push("Daily demand has no column to replay, so each day varies on its own.");
      method = "iid";
    } else {
      const pts: { key: number; v: number; i: number }[] = [];
      ds.rows.forEach((r, i) => {
        const v = cell(r, D.column);
        if (v === null) return;
        let key = i;
        if (m.timeColumn) {
          const raw = r[m.timeColumn];
          const tp = raw === null || raw === undefined ? null : parseTimeValue(raw);
          const kn = toNumber(raw as CellValue);
          key = tp ? tp.day : kn !== null ? kn : i;
        }
        pts.push({ key, v, i });
      });
      pts.sort((a, b) => a.key - b.key || a.i - b.i);
      history = Float64Array.from(pts.map((p) => p.v));
      if (history.length < 2) {
        notes.push("There's too little demand history to replay, so each day varies on its own.");
        method = "iid";
        history = null;
      }
      if (method === "block" && !m.timeColumn) notes.push("There is no date column, so the rows are taken as consecutive days in file order.");
    }
  }
  // AR(1) on ln(1 + D)
  let ar: { mu: number; phi: number; innov: Float64Array; last: number } | null = null;
  if (method === "ar1" && history) {
    const y = Array.from(history, (v) => Math.log1p(Math.max(0, v)));
    const n = y.length;
    const mu = y.reduce((a, b) => a + b, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      den += (y[i] - mu) ** 2;
      if (i > 0) num += (y[i] - mu) * (y[i - 1] - mu);
    }
    const phi = den > 0 ? Math.max(-0.95, Math.min(0.95, num / den)) : 0;
    const innov = new Float64Array(n - 1);
    let im = 0;
    for (let i = 1; i < n; i++) {
      innov[i - 1] = y[i] - mu - phi * (y[i - 1] - mu);
      im += innov[i - 1];
    }
    im /= n - 1;
    const sc = Math.sqrt((n - 1) / Math.max(1, n - 3));
    for (let i = 0; i < innov.length; i++) innov[i] = (innov[i] - im) * sc;
    ar = { mu, phi, innov, last: y[n - 1] };
  }

  const nOf = (inp: VariableInput) => (inp.column ? empirical(inp.column).length : 0);
  const puOn = (inp: VariableInput) => {
    const d = inp.dist;
    if (d.type === "constant" || d.type === "studentT" || !inp.column) return false;
    const n = nOf(inp);
    return m.paramUncertainty === "on" ? n >= 2 : m.paramUncertainty === "auto" ? n >= 2 && n < 30 : false;
  };
  const dSampler = method === "iid" && puOn(D) ? createParamSampler(D.dist, D.dist.type === "empirical" ? empirical(D.dist.column).length : nOf(D), { seed: (spec.seed | 0) + 211 }) : null;
  const lSampler = puOn(LT) ? createParamSampler(LT.dist, LT.dist.type === "empirical" ? empirical(LT.dist.column).length : nOf(LT), { seed: (spec.seed | 0) + 307 }) : null;
  const roundL = LT.round !== false; // lead time counts whole days unless the spec says otherwise
  const roundD = D.round === true;
  const clips = new Map<string, [number, number]>();
  if (m.dependence && m.dependence.method !== "independent")
    notes.push("Lead time and daily demand vary independently of each other. We can't link them yet.");

  const drawFrom = (tp: TrialParams | null, d: Distribution, rng: Rng): number => {
    if (tp?.cumWeights && d.type === "empirical") {
      const sorted = empirical(d.column);
      return sorted[Math.min(sorted.length - 1, sampleIndexByWeight(tp.cumWeights, rng))];
    }
    return sampleDistribution(tp ? tp.dist : d, rng, empirical);
  };

  const engine = {
    service: true as const,
    labels: [LT.label || "Lead time", D.label || "Daily demand"],
    clips,
    dependenceNote: notes.length ? notes.join(" ") : undefined,
    run(n: number, rng: Rng, tick: (i: number) => void): CompoundRun {
      const samples = new Float64Array(n);
      const lead = new Float64Array(n);
      const perDay = new Float64Array(n);
      let negL = 0;
      let negD = 0;
      let dDraws = 0;
      for (let t = 0; t < n; t++) {
        const lp = lSampler ? lSampler(rng) : null;
        let L = drawFrom(lp, LT.dist, rng);
        if (roundL) L = Math.round(L);
        if (L < 0) {
          L = 0;
          negL++;
        }
        const total = L + review;
        const whole = Math.floor(total);
        const frac = total - whole;
        const days = whole + (frac > 0 ? 1 : 0);
        let X = 0;
        if (method === "block" && history) {
          const H = history.length;
          let pos = Math.floor(rng.next() * H);
          for (let d = 0; d < days; d++) {
            const v = history[pos];
            X += d < whole ? v : v * frac;
            pos = pos + 1 === H ? 0 : pos + 1; // circular block bootstrap
          }
        } else if (method === "ar1" && ar) {
          let prev = ar.last - ar.mu;
          for (let d = 0; d < days; d++) {
            const e = ar.phi * prev + ar.innov[Math.floor(rng.next() * ar.innov.length)];
            prev = e;
            const v = Math.max(0, Math.expm1(ar.mu + e));
            X += d < whole ? v : v * frac;
          }
        } else {
          const dp = dSampler ? dSampler(rng) : null;
          for (let d = 0; d < days; d++) {
            let v = drawFrom(dp, D.dist, rng);
            if (roundD) v = Math.round(v);
            if (v < 0) {
              v = 0;
              negD++;
            }
            X += d < whole ? v : v * frac;
          }
          dDraws += days;
        }
        samples[t] = X;
        lead[t] = L;
        perDay[t] = total > 0 ? X / total : 0;
        tick(t + 1);
      }
      addClip(clips, LT.id, negL, n);
      if (dDraws) addClip(clips, D.id, negD, dDraws);
      return { samples, series: [lead, perDay], lead };
    },
  };
  return engine;
}

// =====================================================================================================================
// entry points
// =====================================================================================================================

function buildEngine(canon: CanonicalSpec, dataset: Dataset, empirical?: EmpiricalSource, recordPeriods = false): Engine {
  const m = canon.model;
  if (m.kind === "rows") return rowsEngine(m, dataset);
  if (m.kind === "compound") return compoundEngine(canon, m, dataset, empirical);
  return variablesEngine(canon, m, dataset, empirical, undefined, undefined, recordPeriods);
}

function stressPoint(engine: Engine, rho: number, seed: number, target: CanonicalSpec["target"]): StressPoint {
  const e = engine.atRho!(rho);
  const out = e.run(STRESS_TRIALS, createRng(seed), () => {});
  const s = summarize(out.samples);
  const p = target && Number.isFinite(target.value) ? targetShare(out.samples, target) : undefined;
  return { rho, ...(p !== undefined ? { p } : {}), p5: s.p5, p95: s.p95, sd: s.sd };
}

/** Stress-band thresholds (copy.md §8.2, confirmed in robust-modeling.md §5.3a). */
export const STRESS_VERDICT = {
  /** P(target) between the two lines differs by at least this (absolute, 5 points). */
  points: 0.05,
  /** …or, for a rare event (both chances under 10% or both over 90%), at least 2 points and a doubling of the tail. */
  rarePoints: 0.02,
  rareRatio: 2,
  /** P5–P95 widths differ by at least this factor (larger ÷ smaller ≥ 1.2). */
  widthRatio: 1.2,
} as const;

export interface StressVerdict {
  /** copy.md `stress.verdict.small` / `stress.verdict.large`. */
  verdict: "small" | "large";
  /** |P(target) strong − P(target) independent|, when there is a target. */
  pointsApart?: number;
  /** larger ÷ smaller P5–P95 width of the two lines (1 = identical). */
  widthRatio: number;
}

/**
 * Does "how much things move together" matter for this answer? "large" when the two stress lines' P(target) differ by
 * ≥ 5 points (≥ 2 points and a doubled tail for rare events), or their 9-in-10 ranges differ in width by ≥ 20%.
 * Both lines use the same random numbers (common random numbers), so the comparison is far less noisy than two
 * independent 2,000-trial runs.
 */
export function stressVerdict(stress: { independent: StressPoint; strong: StressPoint }): StressVerdict {
  const { independent: a, strong: b } = stress;
  const wa = a.p95 - a.p5;
  const wb = b.p95 - b.p5;
  const lo = Math.min(wa, wb);
  const hi = Math.max(wa, wb);
  const widthRatio = hi <= 0 ? 1 : lo <= 0 ? Infinity : hi / lo;
  const EPS = 1e-9; // thresholds are inclusive; guard 0.45 − 0.4 = 0.04999…
  let large = widthRatio >= STRESS_VERDICT.widthRatio - EPS;
  let pointsApart: number | undefined;
  if (a.p !== undefined && b.p !== undefined) {
    pointsApart = Math.abs(b.p - a.p);
    if (pointsApart >= STRESS_VERDICT.points - EPS) large = true;
    const rareLow = a.p < 0.1 && b.p < 0.1;
    const rareHigh = a.p > 0.9 && b.p > 0.9;
    if ((rareLow || rareHigh) && pointsApart >= STRESS_VERDICT.rarePoints - EPS) {
      const qa = rareLow ? a.p : 1 - a.p;
      const qb = rareLow ? b.p : 1 - b.p;
      const qlo = Math.min(qa, qb);
      if (qlo <= 0 || Math.max(qa, qb) / qlo >= STRESS_VERDICT.rareRatio - EPS) large = true;
    }
  }
  return { verdict: large ? "large" : "small", ...(pointsApart !== undefined ? { pointsApart } : {}), widthRatio };
}

export function simulate(spec: ModelSpec | CanonicalSpec, dataset: Dataset, onProgress?: ProgressFn, opts: SimulateOptions = {}): SimulationResult {
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  const canon = migrateSpec(spec);
  const trials = clampTrials(canon.trials);
  const seed = Number.isFinite(canon.seed) ? canon.seed : 1;
  const rng = createRng(seed);
  const engine = buildEngine(canon, dataset, opts.empirical);
  const target = canon.target && Number.isFinite(canon.target.value) ? canon.target : undefined;
  const doStress = opts.stress !== false && !!engine.atRho;
  const auto = canon.autoTrials && !!target;
  const share = doStress || auto ? 0.9 : 1;

  let lastSent = -1;
  const step = Math.max(1, Math.ceil(trials / 20));
  const tick = onProgress
    ? (i: number) => {
        if (i > 0 && i % step === 0 && i < trials && i !== lastSent) {
          lastSent = i;
          onProgress((i / trials) * share);
        }
      }
    : () => {};
  let run = engine.run(trials, rng, tick);

  // ---- auto-trials (§8.2): extend until the P(target) half-width ≤ δ, up to the cap ----
  let extended = false;
  const delta = V2_DEFAULTS.convergenceHalfWidth;
  const cap = Math.max(trials, V2_DEFAULTS.maxTrials);
  if (auto) {
    for (let iter = 0; iter < 4; iter++) {
      const n = run.samples.length;
      const p = targetShare(run.samples, target!);
      const half = Z975 * Math.sqrt((p * (1 - p)) / n);
      if (!(half > delta) || n >= cap) break;
      const want = Math.min(cap, Math.max(trialsNeeded(p, delta), Math.ceil(n * 1.1)));
      if (want <= n) break;
      run = concatRuns(run, engine.run(want - n, rng, () => {}));
      extended = true;
      onProgress?.(0.9 * share + 0.05);
    }
  }
  const samples = run.samples;
  const N = samples.length;
  const stats = summarize(samples);
  const sorted = Float64Array.from(samples).sort();
  const hist = histogram(samples, sorted);

  let probability: number | undefined;
  let probabilityCI: [number, number] | undefined;
  let seP: number | undefined;
  let trialsForOnePt: number | undefined;
  if (target) {
    probability = targetShare(samples, target);
    probabilityCI = wilsonInterval(probability, N);
    seP = Math.sqrt((probability * (1 - probability)) / N);
    trialsForOnePt = trialsNeeded(probability, delta);
  }
  const converged = probability === undefined ? true : Z975 * (seP as number) <= delta;

  const percentileCI = {
    p5: percentileInterval(sorted, 0.05),
    p50: percentileInterval(sorted, 0.5),
    p95: percentileInterval(sorted, 0.95),
  };
  const sensitivity = sensitivityOf(engine.labels, run.series, samples);

  let stress: SimulationResult["stress"];
  if (doStress) {
    // Common random numbers: both lines replay the same stream, so their difference is the effect of ρ, not noise.
    const band = {
      independent: stressPoint(engine, V2_DEFAULTS.stressRho.independent, seed + 7919, target),
      strong: stressPoint(engine, V2_DEFAULTS.stressRho.strong, seed + 7919, target),
    };
    stress = { ...band, verdict: stressVerdict(band).verdict };
  }

  const clipped: Record<string, number> = { ...(engine.fixedClips ?? {}) };
  for (const [id, [hits, draws]] of engine.clips) if (draws > 0 && hits > 0) clipped[id] = hits / draws;

  let serviceMetrics: SimulationResult["serviceMetrics"];
  if (canon.model.kind === "compound") {
    const m = canon.model;
    const alpha = Math.min(0.999, Math.max(0.5, Number.isFinite(m.serviceTarget) ? m.serviceTarget : V2_DEFAULTS.serviceTarget));
    const rop = inverseEcdf(sorted, alpha);
    const stock = target ? target.value : rop;
    let short = 0;
    let within = 0;
    for (let i = 0; i < N; i++) {
      const x = samples[i];
      if (x > stock) short += x - stock;
      else within++;
    }
    const esc = short / N;
    const q = m.orderQuantity;
    serviceMetrics = {
      serviceTarget: alpha,
      cycleServiceLevel: within / N,
      expectedShort: esc,
      ...(q !== undefined && Number.isFinite(q) && q > 0 ? { fillRate: Math.max(0, 1 - esc / q) } : {}),
      reorderPoint: rop,
      reorderPointCI: percentileInterval(sorted, alpha),
      safetyStock: rop - stats.mean,
      safetyStockNormal: normQuantile(alpha) * stats.sd,
    };
  }

  onProgress?.(1);
  const end = typeof performance !== "undefined" ? performance.now() : Date.now();
  return {
    trials: N,
    samples,
    stats,
    probability,
    histogram: hist,
    sensitivity,
    durationMs: end - start,
    ...(probabilityCI ? { probabilityCI } : {}),
    percentileCI,
    convergence: {
      seMean: stats.se,
      ...(seP !== undefined ? { seP } : {}),
      ...(trialsForOnePt !== undefined ? { trialsForOnePt } : {}),
      converged,
      extended,
    },
    ...(serviceMetrics ? { serviceMetrics } : {}),
    ...(stress ? { stress } : {}),
    ...(Object.keys(clipped).length ? { clipped } : {}),
    ...(engine.dependenceNote ? { dependenceNote: engine.dependenceNote } : {}),
  };
}

/**
 * Per-period simulation for validation (§8.1): the per-period expression values of a variables model and the
 * aggregated output, without stress or auto-trials. Engine-internal (validate.ts).
 */
export function simulatePeriods(
  spec: ModelSpec | CanonicalSpec,
  dataset: Dataset,
  opts: { trials?: number; seed?: number; empirical?: EmpiricalSource } = {},
): { periods: Float64Array[]; total: Float64Array } {
  const canon = migrateSpec(spec);
  if (canon.model.kind !== "variables") throw new Error("simulatePeriods needs a variables model.");
  const engine = buildEngine(canon, dataset, opts.empirical, true);
  const n = clampTrials(opts.trials ?? canon.trials);
  const out = engine.run(n, createRng(opts.seed ?? canon.seed), () => {});
  return { periods: out.periods ?? [], total: out.samples };
}
