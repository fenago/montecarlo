import type { CellValue, Dataset, ModelSpec, ProgressFn, RowsModel, SimulationResult, SummaryStats, VariablesModel } from "./types";
import { createRng, type Rng } from "./rng";
import { samplePert, sampleDistribution, sampleTriangular } from "./distributions";
import { compileExpression } from "./expression";

export const MIN_TRIALS = 100;
export const MAX_TRIALS = 200_000;
const MAX_TRACKED_ROWS = 12;
const SENSITIVITY_SUBSAMPLE = 20_000;
const HIST_BINS = 40;

// ---------- helpers ----------

/** Local numeric coercion (src/data may not exist yet): numbers pass, strings like "$1,200", "45%", "(300)" parse. */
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
  if (!Number.isFinite(n)) return 10_000;
  return Math.min(MAX_TRIALS, Math.max(MIN_TRIALS, Math.round(n)));
}

function makeProgress(trials: number, onProgress?: ProgressFn): (i: number) => void {
  if (!onProgress) return () => {};
  const step = Math.max(1, Math.ceil(trials / 20));
  return (i: number) => {
    if (i > 0 && i % step === 0 && i < trials) onProgress(i / trials);
  };
}

// ---------- statistics ----------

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

function sensitivityOf(series: { label: string; values: Float64Array }[], output: Float64Array): { label: string; rho: number }[] {
  const n = Math.min(output.length, SENSITIVITY_SUBSAMPLE); // trials are iid, so the first n are a random subsample
  const y = output.subarray(0, n);
  const out: { label: string; rho: number }[] = [];
  for (const s of series) {
    const x = s.values.subarray(0, n);
    let constant = true;
    for (let i = 1; i < n; i++) if (x[i] !== x[0]) { constant = false; break; }
    if (constant) continue; // a fixed input cannot drive the result
    const rho = spearman(x, y);
    if (Number.isFinite(rho)) out.push({ label: s.label, rho });
  }
  out.sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho));
  return out;
}

// ---------- rows model ----------

interface PreparedRow {
  label: string;
  kind: "amount" | "threePoint" | "constant";
  amount: number; // amount, or the constant for a degenerate three-point
  low: number;
  mode: number;
  high: number;
  p: number; // occurrence probability after normalisation, multiplier and clamping (1 when no probability column)
  expected: number;
}

function prepareRows(m: RowsModel, ds: Dataset): PreparedRow[] {
  const threePoint = Boolean(m.lowColumn && m.highColumn && m.modeColumn);
  if (!threePoint && !m.amountColumn) throw new Error("This model needs an amount column, or low / most-likely / high columns.");

  // Probabilities recorded as 0–100 are normalised per column: if any value exceeds 1, divide all by 100.
  let probScale = 1;
  if (m.probabilityColumn) {
    let max = -Infinity;
    for (const r of ds.rows) {
      const v = cell(r, m.probabilityColumn);
      if (v !== null && v > max) max = v;
    }
    if (max > 1) probScale = 0.01;
  }
  const mult = Number.isFinite(m.probabilityMultiplier) ? m.probabilityMultiplier : 1;

  const out: PreparedRow[] = [];
  ds.rows.forEach((r, i) => {
    let p = 1;
    if (m.probabilityColumn) {
      const raw = cell(r, m.probabilityColumn);
      if (raw === null) return;
      p = Math.min(1, Math.max(0, raw * probScale * mult));
    }
    const labelRaw = m.labelColumn ? r[m.labelColumn] : null;
    const label = labelRaw !== null && labelRaw !== undefined && String(labelRaw).trim() !== "" ? String(labelRaw) : `Row ${i + 1}`;

    if (threePoint) {
      let low = cell(r, m.lowColumn);
      let high = cell(r, m.highColumn);
      const modeRaw = cell(r, m.modeColumn);
      if (low === null || high === null || modeRaw === null) return;
      if (low > high) [low, high] = [high, low];
      const mode = Math.min(high, Math.max(low, modeRaw));
      if (low === high) {
        out.push({ label, kind: "constant", amount: low, low, mode, high, p, expected: low * p });
        return;
      }
      const mean = m.threePointShape === "triangular" ? (low + mode + high) / 3 : (low + 4 * mode + high) / 6;
      out.push({ label, kind: "threePoint", amount: 0, low, mode, high, p, expected: mean * p });
    } else {
      const amount = cell(r, m.amountColumn);
      if (amount === null) return;
      out.push({ label, kind: "amount", amount, low: 0, mode: 0, high: 0, p, expected: amount * p });
    }
  });
  return out;
}

function runRows(m: RowsModel, ds: Dataset, trials: number, rng: Rng, onProgress?: ProgressFn) {
  const rows = prepareRows(m, ds);
  const cv = m.amountCv !== undefined && Number.isFinite(m.amountCv) && m.amountCv > 0 ? m.amountCv : 0;
  const pert = m.threePointShape !== "triangular";

  // Track the rows with the largest |expected contribution| for sensitivity.
  const order = rows.map((_, i) => i).sort((a, b) => Math.abs(rows[b].expected) - Math.abs(rows[a].expected));
  const trackedIdx = order.slice(0, MAX_TRACKED_ROWS);
  const slot = new Int32Array(rows.length).fill(-1);
  trackedIdx.forEach((ri, k) => (slot[ri] = k));
  const tracked = trackedIdx.map((ri) => ({ label: rows[ri].label, values: new Float64Array(trials) }));

  const samples = new Float64Array(trials);
  const tick = makeProgress(trials, onProgress);
  const nRows = rows.length;
  for (let t = 0; t < trials; t++) {
    let total = 0;
    for (let j = 0; j < nRows; j++) {
      const r = rows[j];
      let contrib = 0;
      if (r.p >= 1 || (r.p > 0 && rng.next() < r.p)) {
        if (r.kind === "amount") contrib = cv > 0 ? r.amount * Math.max(0, 1 + cv * rng.normal()) : r.amount;
        else if (r.kind === "threePoint")
          contrib = pert ? samplePert(r.low, r.mode, r.high, rng) : sampleTriangular(r.low, r.mode, r.high, rng);
        else contrib = r.amount;
      }
      total += contrib;
      const k = slot[j];
      if (k >= 0) tracked[k].values[t] = contrib;
    }
    samples[t] = total;
    tick(t + 1);
  }
  return { samples, series: tracked };
}

// ---------- variables model ----------

function runVariables(m: VariablesModel, ds: Dataset, trials: number, rng: Rng, onProgress?: ProgressFn) {
  const inputs = m.inputs;
  if (inputs.length === 0) throw new Error("This model has no inputs.");
  const ids = inputs.map((x) => x.id);
  const fn = compileExpression(m.expression, ids);
  const horizon = Math.max(1, Math.floor(Number.isFinite(m.horizon) ? m.horizon : 1));

  // Column caches for empirical sampling.
  const columnCache = new Map<string, number[]>();
  const columnValues = (column: string): number[] => {
    let vals = columnCache.get(column);
    if (!vals) {
      vals = [];
      for (const r of ds.rows) {
        const v = cell(r, column);
        if (v !== null) vals.push(v);
      }
      columnCache.set(column, vals);
    }
    return vals;
  };
  // EmpiricalSource: the column's values sorted ascending (same array object each call, so KDE stats are cached).
  const sortedCache = new Map<string, Float64Array>();
  const empirical = (column: string): Float64Array => {
    let sorted = sortedCache.get(column);
    if (!sorted) {
      const vals = columnValues(column);
      if (vals.length === 0) throw new Error(`Column '${column}' has no numbers to resample.`);
      sorted = Float64Array.from(vals).sort();
      sortedCache.set(column, sorted);
    }
    return sorted;
  };
  // Validate empirical columns up front so the error is immediate and readable.
  for (const inp of inputs) if (inp.dist.type === "empirical") empirical(inp.dist.column);

  // Bootstrap: matrix of row values (NaN = missing) for inputs that have a column.
  const bootstrap = m.sampling === "bootstrapRows";
  let matrix: Float64Array[] = [];
  if (bootstrap) {
    for (const r of ds.rows) {
      const vals = new Float64Array(inputs.length);
      let any = false;
      inputs.forEach((inp, k) => {
        const v = inp.column ? cell(r, inp.column) : null;
        vals[k] = v === null ? NaN : v;
        if (v !== null) any = true;
      });
      if (any) matrix.push(vals);
    }
    if (matrix.length === 0) throw new Error("No usable rows to resample for this model.");
  }

  const nIn = inputs.length;
  const sums = inputs.map(() => new Float64Array(trials));
  const vars: Record<string, number> = {};
  const draws = new Float64Array(nIn);
  const acc = new Float64Array(nIn);
  const samples = new Float64Array(trials);
  const tick = makeProgress(trials, onProgress);
  const agg = m.aggregate;

  for (let t = 0; t < trials; t++) {
    acc.fill(0);
    let out = agg === "min" ? Infinity : agg === "max" ? -Infinity : 0;
    for (let period = 0; period < horizon; period++) {
      const row = bootstrap ? matrix[Math.floor(rng.next() * matrix.length)] : null;
      for (let k = 0; k < nIn; k++) {
        let x = row ? row[k] : NaN;
        if (!row || Number.isNaN(x)) x = sampleDistribution(inputs[k].dist, rng, empirical);
        draws[k] = x;
        acc[k] += x;
        vars[ids[k]] = x;
      }
      const y = fn(vars);
      if (!Number.isFinite(y))
        throw new Error(`The formula '${m.expression}' produced a non-number (for example dividing by zero). Check the inputs.`);
      if (agg === "sum" || agg === "mean") out += y;
      else if (agg === "last") out = y;
      else if (agg === "min") { if (y < out) out = y; }
      else if (y > out) out = y;
    }
    samples[t] = agg === "mean" ? out / horizon : out;
    for (let k = 0; k < nIn; k++) sums[k][t] = acc[k] / horizon;
    tick(t + 1);
  }
  const series = inputs.map((inp, k) => ({ label: inp.label || inp.id, values: sums[k] }));
  return { samples, series };
}

// ---------- entry point ----------

export function simulate(spec: ModelSpec, dataset: Dataset, onProgress?: ProgressFn): SimulationResult {
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  // Contract flip: the compound kind (ADR 0005) is implemented by the statistician in wave 2.
  if (spec.model.kind === "compound") throw new Error("Compound (lead-time demand) models are not yet supported.");
  const trials = clampTrials(spec.trials);
  const rng = createRng(Number.isFinite(spec.seed) ? spec.seed : 1);
  const run = spec.model.kind === "rows" ? runRows(spec.model, dataset, trials, rng, onProgress) : runVariables(spec.model, dataset, trials, rng, onProgress);
  const samples = run.samples;

  const stats = summarize(samples);
  const sorted = Float64Array.from(samples).sort();
  const hist = histogram(samples, sorted);

  let probability: number | undefined;
  if (spec.target && Number.isFinite(spec.target.value)) {
    const v = spec.target.value;
    let c = 0;
    if (spec.target.direction === "below") for (let i = 0; i < trials; i++) { if (samples[i] <= v) c++; }
    else for (let i = 0; i < trials; i++) { if (samples[i] > v) c++; }
    probability = c / trials;
  }

  const sensitivity = sensitivityOf(run.series, samples);
  onProgress?.(1);
  const end = typeof performance !== "undefined" ? performance.now() : Date.now();
  return { trials, samples, stats, probability, histogram: hist, sensitivity, durationMs: end - start };
}

/** Analytic expected total of a rows model (Σ E[base]·p, ignoring the tiny effect of truncating amount noise at 0). Handy for a UI sanity line. */
export function expectedRowsTotal(m: RowsModel, ds: Dataset): number {
  return prepareRows(m, ds).reduce((s, r) => s + r.expected, 0);
}

