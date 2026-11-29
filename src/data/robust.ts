/**
 * Robust statistics shared by profile.ts and prepare.ts (docs/research/robust-modeling.md §2.2). Pure; no React, no DOM.
 * Kept separate so profile.ts and prepare.ts do not import each other.
 */

export function quantileSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function median(values: number[]): number {
  return quantileSorted([...values].sort((a, b) => a - b), 0.5);
}

/** Adjusted sample skewness (Excel SKEW); 0 when undefined. */
export function skewness(values: number[]): number {
  const n = values.length;
  if (n < 3) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  let m2 = 0;
  let m3 = 0;
  for (const v of values) {
    const d = v - mean;
    m2 += d * d;
    m3 += d * d * d;
  }
  if (m2 <= 0) return 0;
  const g1 = m3 / n / Math.pow(m2 / n, 1.5);
  return (Math.sqrt(n * (n - 1)) / (n - 2)) * g1;
}

/** Iglewicz–Hoaglin modified z: 0.6745 (x − median) / MAD. When MAD = 0 every z is 0 (use tukeyFences instead). */
export function robustZ(values: number[]): number[] {
  if (values.length === 0) return [];
  const med = median(values);
  const mad = median(values.map((v) => Math.abs(v - med)));
  if (!(mad > 0)) return values.map(() => 0);
  return values.map((v) => (0.6745 * (v - med)) / mad);
}

/** [Q1 − k·IQR, Q3 + k·IQR] with linear-interpolated quartiles. k = 1.5 mild, 3 extreme. */
export function tukeyFences(values: number[], k: number): [number, number] {
  const s = [...values].sort((a, b) => a - b);
  const q1 = quantileSorted(s, 0.25);
  const q3 = quantileSorted(s, 0.75);
  const iqr = q3 - q1;
  return [q1 - k * iqr, q3 + k * iqr];
}

export interface OutlierFlag {
  /** Index into the values passed in. */
  index: number;
  z: number;
  /** Outside the k = 3 Tukey fences (on the detection scale). */
  extreme: boolean;
}

export interface OutlierScan {
  flags: OutlierFlag[];
  /** k = 3 fences on the ORIGINAL scale (used by "cap"). */
  fence: [number, number];
  log: boolean;
}

const MIN_N = 6;

/**
 * Default detector: robust z > 3.5; MAD = 0 → Tukey 1.5 fences (nothing if IQR = 0 too); positive, right-skewed
 * columns (skew > 1 and a clearly longer upper quartile) are judged on ln x so a long tail is not an outlier.
 * The quartile check (Bowley > 0.1) keeps a bulk-symmetric column with one huge value on the raw scale.
 */
export function scanOutliers(values: number[]): OutlierScan {
  const none: OutlierScan = { flags: [], fence: [-Infinity, Infinity], log: false };
  if (values.length < MIN_N) return none;
  const sorted = [...values].sort((a, b) => a - b);
  const q1 = quantileSorted(sorted, 0.25);
  const q2 = quantileSorted(sorted, 0.5);
  const q3 = quantileSorted(sorted, 0.75);
  const bowley = q3 > q1 ? (q3 + q1 - 2 * q2) / (q3 - q1) : 0;
  const log = sorted[0] > 0 && skewness(values) > 1 && bowley > 0.1;
  const xs = log ? values.map(Math.log) : values;
  const med = median(xs);
  const mad = median(xs.map((v) => Math.abs(v - med)));
  const [lo3, hi3] = tukeyFences(xs, 3);
  const back = (v: number) => (log ? Math.exp(v) : v);
  const fence: [number, number] = [back(lo3), back(hi3)];
  const flags: OutlierFlag[] = [];
  if (mad > 0) {
    xs.forEach((x, index) => {
      const z = (0.6745 * (x - med)) / mad;
      if (Math.abs(z) > 3.5) flags.push({ index, z, extreme: x < lo3 || x > hi3 });
    });
  } else {
    const [lo, hi] = tukeyFences(xs, 1.5);
    const iqr = quantileSorted([...xs].sort((a, b) => a - b), 0.75) - quantileSorted([...xs].sort((a, b) => a - b), 0.25);
    if (!(iqr > 0)) return { flags, fence, log };
    xs.forEach((x, index) => {
      if (x < lo || x > hi) flags.push({ index, z: (x - med) / (iqr / 1.349), extreme: x < lo3 || x > hi3 });
    });
  }
  return { flags, fence, log };
}

export interface SeriesFit {
  /** Fitted trend (+ seasonal) value at each position; defined for every index. */
  fitted: number[];
  /** y − fitted where y is present, else null. */
  residuals: (number | null)[];
}

/**
 * Linear trend (two passes, the second without first-pass outliers) plus per-season medians when there are
 * at least two full cycles. Positions are the row order after sorting by time.
 */
export function fitSeries(y: (number | null)[], period?: number): SeriesFit {
  const n = y.length;
  const pts: number[] = [];
  y.forEach((v, i) => v !== null && pts.push(i));
  const ols = (use: number[]) => {
    const m = use.length;
    const mx = use.reduce((a, b) => a + b, 0) / m;
    const my = use.reduce((a, i) => a + (y[i] as number), 0) / m;
    let sxx = 0;
    let sxy = 0;
    for (const i of use) {
      sxx += (i - mx) ** 2;
      sxy += (i - mx) * ((y[i] as number) - my);
    }
    const b = sxx > 0 ? sxy / sxx : 0;
    return { a: my - b * mx, b };
  };
  let line = pts.length >= 2 ? ols(pts) : { a: pts.length ? (y[pts[0]] as number) : 0, b: 0 };
  if (pts.length >= 4) {
    const res = pts.map((i) => (y[i] as number) - (line.a + line.b * i));
    const z = robustZ(res);
    const keep = pts.filter((_, k) => Math.abs(z[k]) <= 3.5);
    if (keep.length >= 3 && keep.length < pts.length) line = ols(keep);
  }
  const season: number[] = period && period >= 2 && pts.length >= 2 * period ? new Array(period).fill(0) : [];
  if (season.length) {
    for (let s = 0; s < period!; s++) {
      const r = pts.filter((i) => i % period! === s).map((i) => (y[i] as number) - (line.a + line.b * i));
      season[s] = r.length >= 2 ? median(r) : 0;
    }
    const avg = season.reduce((a, b) => a + b, 0) / season.length;
    for (let s = 0; s < season.length; s++) season[s] -= avg;
  }
  const fitted = Array.from({ length: n }, (_, i) => line.a + line.b * i + (season.length ? season[i % period!] : 0));
  const residuals = y.map((v, i) => (v === null ? null : v - fitted[i]));
  return { fitted, residuals };
}
