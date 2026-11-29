/**
 * Model validation (robust-modeling.md §8). Owner: statistician. Pure; never imports src/data.
 *
 *  validateModel   period projections: holdout backtest on the last h_val periods (plus rolling origins when the
 *                  history allows), refitting the series structure and every auto-fitted input on the training part
 *                  only; MAPE (WAPE near zero), MASE, 80/95% coverage, PIT of the total, naive and v1-iid baselines.
 *                  Rows models: calibration from history (Brier of recorded probabilities against outcomes; bias and
 *                  [low, high] coverage against actuals).
 *  gradeModel      the §8.4 grade table (worst condition wins), with plain-words reasons, worst first.
 *  trialsForHalfWidth  N* = ⌈1.96² p(1 − p)/δ²⌉.
 */
import type {
  CanonicalSpec,
  CanonicalVariablesModel,
  CellValue,
  CriticFinding,
  Dataset,
  FitReport,
  ModelSpec,
  SimulationResult,
  ValidationReport,
  VariableInput,
} from "./types";
import { migrateSpec } from "./migrate";
import { simulatePeriods } from "./simulate";
import { compileExpression } from "./expression";
import { fitInput } from "./fit";
import { analyzeSeries, parseTimeValue, seasonalPeriod } from "./timeseries";

export type Validation = Omit<ValidationReport, "grade" | "reasons">;

const Z975 = 1.959963984540054;
/** Rolling-origin runs use fewer trials than the main holdout (they only feed the pooled MAPE / MASE). */
const ROLLING_TRIALS = 2_000;

/** Trials needed for a ±delta 95% half-width on a probability p (§8.2). trialsForHalfWidth(0.3, 0.01) = 8,068. */
export function trialsForHalfWidth(p: number, delta: number): number {
  if (!(delta > 0) || !Number.isFinite(p)) return NaN;
  const q = Math.min(1, Math.max(0, p));
  return Math.ceil((1.96 * 1.96 * q * (1 - q)) / (delta * delta));
}

function toNum(v: CellValue | undefined): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).trim().replace(/[\s,$€£¥%]/g, "");
  if (s === "" || !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return null;
  return Number(s);
}

const GRAIN_WORD: Record<string, string> = { day: "day", week: "week", month: "month", quarter: "quarter", year: "year" };

function periodKey(v: CellValue | undefined, grain: string): number | null {
  if (v === null || v === undefined) return null;
  const p = parseTimeValue(v);
  if (p) {
    switch (grain) {
      case "month":
        return p.year * 12 + p.month;
      case "quarter":
        return p.year * 4 + Math.floor(p.month / 3);
      case "year":
        return p.year;
      case "week":
        return Math.floor((p.day + 3) / 7);
      default:
        return p.day;
    }
  }
  return toNum(v);
}

function sortedCopy(x: ArrayLike<number>): Float64Array {
  return Float64Array.from(x).sort();
}

function q7(sorted: Float64Array, q: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const h = (n - 1) * q;
  const lo = Math.floor(h);
  const hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n === 0 ? NaN : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

function aggregateOf(ys: number[], agg: CanonicalVariablesModel["aggregate"]): number {
  if (ys.length === 0) return NaN;
  switch (agg) {
    case "sum":
      return ys.reduce((a, b) => a + b, 0);
    case "mean":
      return ys.reduce((a, b) => a + b, 0) / ys.length;
    case "last":
      return ys[ys.length - 1];
    case "min":
      return Math.min(...ys);
    case "max":
      return Math.max(...ys);
  }
}

interface OriginResult {
  actual: number[];
  median: number[];
  in80: boolean[];
  in95: boolean[];
  naive: number;
  iid: number;
  denom: number;
  pit: number;
}

/** Refit an auto-fitted (non-series) input on the training rows only, so the holdout does not see the future. */
function refitInput(inp: VariableInput, train: Dataset, seriesIds: string[]): VariableInput {
  if (!inp.column || seriesIds.includes(inp.id)) return inp;
  const mode = inp.fitMode;
  if (mode === undefined || mode === "manual") return inp;
  if (inp.dist.type === "empirical") return inp; // replays the (training) column by construction
  const vals: number[] = [];
  for (const r of train.rows) {
    const v = toNum(r[inp.column]);
    if (v !== null) vals.push(v);
  }
  const rep = fitInput(vals, { id: inp.id, label: inp.label, column: inp.column, family: mode });
  return rep.dist ? { ...inp, dist: rep.dist } : inp;
}

/** Holdout backtest of a period projection (§8.1). */
function holdout(canon: CanonicalSpec, m: CanonicalVariablesModel, ds: Dataset, trials: number, seed: number): Validation {
  const ts = m.timeSeries!;
  const grain = ts.granularity;
  const word = m.periodLabel || GRAIN_WORD[grain] || "period";
  const ids = m.inputs.map((i) => i.id);
  const missingCol = m.inputs.filter((i) => !i.column);
  if (missingCol.length)
    return { holdoutSkipped: `${missingCol.map((i) => i.label || i.id).join(", ")} ${missingCol.length === 1 ? "isn't" : "aren't"} in your data, so past results can't be recomputed to test the forecast.` };
  const fn = compileExpression(m.expression, ids);

  // periods in time order, one row each (prepared data has duplicate periods folded; the first row wins otherwise)
  const byKey = new Map<number, Record<string, CellValue>>();
  for (const r of ds.rows) {
    const k = periodKey(r[ts.timeColumn], grain);
    if (k === null) continue;
    if (!byKey.has(k)) byKey.set(k, r);
  }
  const keys = [...byKey.keys()].sort((a, b) => a - b);
  const n = keys.length;
  const h = Math.max(1, Math.floor(m.horizon));
  const hVal = Math.min(h, Math.max(3, Math.floor(n / 4)));
  if (n - hVal < 8)
    return { holdoutSkipped: `Only ${n} ${word}s of history: testing needs at least ${hVal + 8} (${hVal} to hold back and 8 to fit on).` };

  const outputAt = (k: number): number => {
    const r = byKey.get(k)!;
    const vars: Record<string, number> = {};
    for (const inp of m.inputs) {
      const v = toNum(r[inp.column!]);
      if (v === null) return NaN;
      vars[inp.id] = v;
    }
    const y = fn(vars);
    return Number.isFinite(y) ? y : NaN;
  };
  const y = keys.map(outputAt);

  const origins = n - hVal >= 24 ? Math.max(1, Math.min(6, n - hVal - 18)) : 1;
  const results: OriginResult[] = [];
  for (let r = 0; r < origins; r++) {
    const nTrain = n - hVal - r;
    const cutoff = keys[nTrain - 1];
    const trainRows = ds.rows.filter((row) => {
      const k = periodKey(row[ts.timeColumn], grain);
      return k !== null && k <= cutoff;
    });
    const train: Dataset = { ...ds, rows: trainRows };
    const inputs = m.inputs.map((inp) => refitInput(inp, train, ts.series));
    const spec: CanonicalSpec = { ...canon, model: { ...m, inputs, horizon: hVal }, target: undefined, autoTrials: false };
    const sim = simulatePeriods(spec, train, { trials: r === 0 ? trials : Math.min(trials, ROLLING_TRIALS), seed: seed + r });
    const testKeys = keys.slice(nTrain, nTrain + hVal);
    const actual: number[] = [];
    const med: number[] = [];
    const in80: boolean[] = [];
    const in95: boolean[] = [];
    testKeys.forEach((k, j) => {
      const a = y[nTrain + j];
      if (!Number.isFinite(a) || !sim.periods[j]) return;
      const s = sortedCopy(sim.periods[j]);
      actual.push(a);
      med.push(q7(s, 0.5));
      in80.push(a >= q7(s, 0.1) && a <= q7(s, 0.9));
      in95.push(a >= q7(s, 0.025) && a <= q7(s, 0.975));
      void k;
    });
    // naive baselines on the training outputs
    const yTrain = y.slice(0, nTrain).filter(Number.isFinite);
    let season = 1;
    for (const id of ts.series) {
      const inp = m.inputs.find((i) => i.id === id);
      if (!inp?.column) continue;
      const fit = analyzeSeries(train, ts.timeColumn, inp.column, { granularity: grain, trend: ts.trend, seasonality: ts.seasonality, residuals: ts.residuals, horizon: hVal });
      if (fit.seasonality) season = seasonalPeriod(grain);
    }
    if (season >= yTrain.length) season = 1;
    let dsum = 0;
    let dn = 0;
    for (let i = season; i < yTrain.length; i++) {
      dsum += Math.abs(yTrain[i] - yTrain[i - season]);
      dn++;
    }
    const denom = dn ? dsum / dn : NaN;
    // PIT of the total (aggregate per the spec)
    const totalActual = aggregateOf(testKeys.map((_, j) => y[nTrain + j]), m.aggregate);
    let below = 0;
    let ties = 0;
    for (let i = 0; i < sim.total.length; i++) {
      if (sim.total[i] < totalActual) below++;
      else if (sim.total[i] === totalActual) ties++;
    }
    results.push({
      actual,
      median: med,
      in80,
      in95,
      naive: yTrain[yTrain.length - 1],
      iid: median(yTrain),
      denom,
      pit: sim.total.length ? (below + 0.5 * ties) / sim.total.length : NaN,
    });
  }

  // pooled point metrics over every origin
  const all = results.flatMap((o) => o.actual.map((a, j) => ({ a, med: o.median[j], naive: o.naive, iid: o.iid })));
  const meanAbs = all.reduce((s, p) => s + Math.abs(p.a), 0) / Math.max(1, all.length);
  const useWape = all.some((p) => Math.abs(p.a) < 0.05 * meanAbs);
  const pct = (f: (p: (typeof all)[number]) => number): { mape: number; wape: number } => {
    let mapeSum = 0;
    let errSum = 0;
    let absSum = 0;
    for (const p of all) {
      const e = Math.abs(p.a - f(p));
      errSum += e;
      absSum += Math.abs(p.a);
      mapeSum += p.a !== 0 ? e / Math.abs(p.a) : 0;
    }
    return { mape: all.length ? mapeSum / all.length : NaN, wape: absSum > 0 ? errSum / absSum : NaN };
  };
  const mase = (pick: (o: OriginResult, j: number) => number): number => {
    const vals = results
      .filter((o) => o.actual.length && o.denom > 0)
      .map((o) => o.actual.reduce((s, a, j) => s + Math.abs(a - pick(o, j)), 0) / o.actual.length / o.denom);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN;
  };
  const model = pct((p) => p.med);
  const naive = pct((p) => p.naive);
  const iid = pct((p) => p.iid);
  const main = results[0];
  const H = main.actual.length;
  const hits80 = main.in80.filter(Boolean).length;
  const coverage80 = H ? hits80 / H : NaN;
  const coverage95 = H ? main.in95.filter(Boolean).length / H : NaN;
  const pit = main.pit;
  const baseNaive = mase((o) => o.naive);
  const hv = holdoutVerdict({ hVal, periodLabel: word, mape: 0, mase: mase((o, j) => o.median[j]), coverage80, coverage95, hits80, pitTotal: pit, verdict: "asExpected", baselines: { naive: { mape: 0, mase: baseNaive }, iid: { mape: 0, mase: NaN } } });
  // The contract's 3-value verdict, from the same rule as the grade (holdoutVerdict): a total outside the simulated
  // range or coverage below the band → tooNarrow.
  const verdict: "asExpected" | "tooNarrow" | "tooWide" =
    hv.totalOutside || hv.coverage === "tooNarrow" || hv.coverage === "farTooNarrow" ? "tooNarrow" : hv.coverage === "tooWide" ? "tooWide" : "asExpected";
  return {
    holdout: {
      hVal,
      periodLabel: word,
      mape: useWape ? model.wape : model.mape,
      ...(useWape ? { wape: model.wape } : {}),
      mase: mase((o, j) => o.median[j]),
      coverage80,
      coverage95,
      hits80,
      pitTotal: pit,
      verdict,
      ...(origins > 1 ? { rollingOrigins: origins } : {}),
      baselines: {
        naive: { mape: useWape ? naive.wape : naive.mape, mase: baseNaive },
        iid: { mape: useWape ? iid.wape : iid.mape, mase: mase((o) => o.iid) },
      },
    },
  };
}

const OUTCOME_NAME = /^(outcome|won|win|result|status|closed[_ ]?won|is[_ ]?won|deal[_ ]?won)$/i;
function outcomeValue(v: CellValue | undefined): 0 | 1 | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v === 1 ? 1 : v === 0 ? 0 : null;
  const s = String(v).trim().toLowerCase();
  if (/^(won|win|yes|y|true|1|closed won|closed-won)$/.test(s)) return 1;
  if (/^(lost|loss|no|n|false|0|closed lost|closed-lost)$/.test(s)) return 0;
  return null;
}

/** Rows models: calibration against history (§8.3). */
function rowsCalibration(m: Extract<CanonicalSpec["model"], { kind: "rows" }>, ds: Dataset): Validation {
  const cal: NonNullable<ValidationReport["calibration"]> = {};
  if (m.probabilityColumn) {
    const oc = ds.columns.find((c) => OUTCOME_NAME.test(c) && c !== m.probabilityColumn);
    if (oc) {
      let s = 0;
      let k = 0;
      for (const r of ds.rows) {
        const o = outcomeValue(r[oc]);
        let p = toNum(r[m.probabilityColumn]);
        if (o === null || p === null) continue;
        if (p > 1 && p <= 100) p /= 100;
        p = Math.min(1, Math.max(0, p));
        s += (p - o) ** 2;
        k++;
      }
      if (k >= 10) cal.brier = s / k;
    }
  }
  if (m.actualColumn) {
    const three = Boolean(m.lowColumn && m.modeColumn && m.highColumn);
    let ls = 0;
    let k = 0;
    let inside = 0;
    let kr = 0;
    for (const r of ds.rows) {
      const a = toNum(r[m.actualColumn]);
      if (a === null) continue;
      const base = toNum(r[three ? m.modeColumn! : (m.amountColumn ?? "")]);
      if (base !== null && base > 0 && a > 0) {
        ls += Math.log(a / base);
        k++;
      }
      if (three) {
        let lo = toNum(r[m.lowColumn!]);
        let hi = toNum(r[m.highColumn!]);
        if (lo !== null && hi !== null) {
          if (lo > hi) [lo, hi] = [hi, lo];
          kr++;
          if (a >= lo && a <= hi) inside++;
        }
      }
    }
    if (k >= 3) cal.bias = Math.exp(ls / k); // geometric-mean ratio actual ÷ estimate (1.2 = 20% over)
    if (kr >= 3) cal.rangeCoverage = inside / kr;
  }
  const out: Validation = { holdoutSkipped: "Each row is a separate item rather than a period in time, so there is no past period to test the forecast against." };
  if (Object.keys(cal).length) out.calibration = cal;
  return out;
}

/**
 * Validate a model against its own history (§8.1, §8.3). `prepared` is the dataset after prepareForSpec. Holdouts
 * run only for period projections with series inputs; 5,000 trials (seeded) for the main holdout.
 */
export function validateModel(spec: ModelSpec | CanonicalSpec, prepared: Dataset, opts: { trials?: number; seed?: number } = {}): Validation {
  const canon = migrateSpec(spec);
  const m = canon.model;
  const trials = Math.max(200, Math.round(opts.trials ?? 5_000));
  const seed = opts.seed ?? (Number.isFinite(canon.seed) ? canon.seed : 1);
  if (m.kind === "rows") return rowsCalibration(m, prepared);
  if (m.kind === "compound")
    return { holdoutSkipped: "Lead-time demand is checked against the daily history it replays, not with a held-back period." };
  if (!m.timeSeries || m.timeSeries.series.length === 0)
    return { holdoutSkipped: "Your rows aren't treated as a time series, so there is no past period to test the forecast against." };
  return holdout(canon, m, prepared, trials, seed);
}

// =====================================================================================================================
// grade (§8.4)
// =====================================================================================================================

type Reason = { ok: boolean; text: string; level: "C" | "B" | "A" };
type Holdout = NonNullable<ValidationReport["holdout"]>;

/** Number of held-back points behind coverage80 (hits80 / coverage80; hVal when nothing was caught). */
function heldBack(ho: Pick<Holdout, "coverage80" | "hits80" | "hVal">): number {
  return ho.coverage80 > 0 ? Math.round(ho.hits80 / ho.coverage80) : ho.hVal;
}

/** Half-width of the binomial 95% band around the nominal 80% for H held-back points (§8.1). */
function coverageBand(H: number): number {
  return Z975 * Math.sqrt((0.8 * 0.2) / Math.max(1, H));
}

/**
 * "Better than same as last period" (§8.4): the model's MASE is below the naive last-value forecast's MASE on the same
 * held-back periods. (MASE's scale is the in-sample one-step naive error, so for multi-step horizons even the naive
 * forecast itself scores above 1; comparing with 1 would fail almost every multi-period model. §13.2.)
 */
function beatsNaive(ho: Pick<Holdout, "mase" | "baselines">): boolean {
  const ref = ho.baselines.naive.mase;
  return Number.isFinite(ho.mase) && (Number.isFinite(ref) ? ho.mase < ref : ho.mase < 1);
}

/** The one holdout verdict the grade, its reasons and the UI's validation line all read (robust-modeling.md §8.4a). */
export interface HoldoutVerdict {
  /**
   * Coverage of the 80% range, judged against the binomial 95% band around 80% for this many held-back points:
   * `asExpected` inside the band · `tooNarrow` below it · `farTooNarrow` below it and under 50% · `tooWide` every
   * point caught and above the band (only possible from 16 points).
   */
  coverage: "asExpected" | "tooNarrow" | "farTooNarrow" | "tooWide";
  /** The actual held-back total fell outside 90% of the simulated totals (PIT < 0.05 or > 0.95). */
  totalOutside: false | "below" | "above";
  /** MASE below the naive "same as last period" forecast's MASE. */
  beatsNaive: boolean;
  /** Coverage as expected, the total inside, and beats naive: the holdout counts as passed (grade A possible). */
  passed: boolean;
  /** "6 of 9" */
  hits: string;
  heldBack: number;
  /** copy.md key of the validation line (§5.2; `quality.reason.outsideAll` when the total fell outside). */
  lineKey: "validation.result.asExpected" | "validation.result.tooNarrow" | "validation.result.tooWide" | "quality.reason.outsideAll";
  /** The validation line in plain words (copy.md §5.2), consistent with the grade reasons. */
  line: string;
}

export function holdoutVerdict(ho: Holdout): HoldoutVerdict {
  const H = heldBack(ho);
  const band = coverageBand(H);
  const pit = ho.pitTotal;
  const totalOutside: HoldoutVerdict["totalOutside"] = pit < 0.05 ? "below" : pit > 0.95 ? "above" : false;
  const coverage: HoldoutVerdict["coverage"] =
    ho.coverage80 < 0.8 - band ? (ho.coverage80 < 0.5 ? "farTooNarrow" : "tooNarrow") : ho.coverage80 > 0.8 + band && ho.hits80 >= H ? "tooWide" : "asExpected";
  const naiveOk = beatsNaive(ho);
  const per = `${ho.periodLabel}s`;
  const hits = `${ho.hits80} of ${H}`;
  let lineKey: HoldoutVerdict["lineKey"];
  let line: string;
  if (totalOutside) {
    lineKey = "quality.reason.outsideAll";
    line = `When we tested on your last ${ho.hVal} ${per}, the real total landed outside almost every simulated future.`;
  } else if (coverage === "tooNarrow" || coverage === "farTooNarrow") {
    lineKey = "validation.result.tooNarrow";
    line = `Tested on your last ${ho.hVal} ${per}: the likely range caught only ${hits} actual values. The real range is probably wider.`;
  } else if (coverage === "tooWide") {
    lineKey = "validation.result.tooWide";
    line = `Tested on your last ${ho.hVal} ${per}: the likely range caught all ${H}, and was much wider than needed. The real range is probably narrower.`;
  } else {
    lineKey = "validation.result.asExpected";
    line = `Tested on your last ${ho.hVal} ${per}: the likely range (8 in 10) caught ${hits} actual values. That's about what we'd expect.`;
  }
  return { coverage, totalOutside, beatsNaive: naiveOk, passed: coverage === "asExpected" && !totalOutside && naiveOk, hits, heldBack: H, lineKey, line };
}

/** A Brier score below a coin flip's 0.25 counts as calibrated outcome history (§8.4). */
const BRIER_COIN = 0.25;

const pct0 = (x: number) => `${Math.round(x * 100)}%`;

/**
 * The numbers behind the reasons, for "More details" only (copy.md §5.1 `quality.details.*`): MASE against naive, the
 * Brier score, coverage and the PIT of the total. Never in primary copy.
 */
export function qualityDetails(validation: Validation): string[] {
  const out: string[] = [];
  const ho = validation.holdout;
  if (ho) {
    const v = holdoutVerdict(ho);
    out.push(`Accuracy score (MASE): ${ho.mase.toFixed(2)}, vs ${ho.baselines.naive.mase.toFixed(2)} for 'same as last ${ho.periodLabel}'`);
    out.push(`80% range caught ${v.hits} held-back ${ho.periodLabel}s (${pct0(ho.coverage80)}); 95% range caught ${pct0(ho.coverage95)}`);
    out.push(`The real held-back total was above ${pct0(ho.pitTotal)} of simulated totals`);
    out.push(`Typical error: ${pct0(ho.mape)}${ho.wape !== undefined ? " (WAPE)" : " (MAPE)"}, vs ${pct0(ho.baselines.naive.mape)} for 'same as last ${ho.periodLabel}' and ${pct0(ho.baselines.iid.mape)} for replaying past ${ho.periodLabel}s`);
  }
  const brier = validation.calibration?.brier;
  if (brier !== undefined) out.push(`Calibration score (Brier): ${brier.toFixed(3)}; 0.25 is a coin flip`);
  return out;
}

/**
 * The model-quality grade (§8.4): the worst triggered level wins; A needs a passed holdout or calibrated outcome
 * history. Critic findings contribute through `caps`. "Key input" = |sensitivity ρ| ≥ 0.3 (matched on FitReport
 * label or id); without sensitivity every fitted input counts as key. Reasons follow copy.md §5.1 `quality.reason.*`;
 * the numbers behind them are in `details` (`qualityDetails`).
 */
export function gradeModel(input: {
  validation: Validation;
  fits: FitReport[];
  checks: CriticFinding[];
  sensitivity?: SimulationResult["sensitivity"];
}): Pick<ValidationReport, "grade" | "reasons"> & { details: string[] } {
  const { validation, fits, checks, sensitivity } = input;
  const reasons: Reason[] = [];
  const bad = (level: "C" | "B", text: string) => reasons.push({ ok: false, text, level });
  const good = (text: string) => reasons.push({ ok: true, text, level: "A" });

  const isKey = (f: FitReport): boolean => {
    if (!sensitivity) return true;
    const s = sensitivity.find((x) => x.label === f.label || x.label === f.id || (f.column !== undefined && x.label === f.column));
    return !!s && Math.abs(s.rho) >= 0.3;
  };
  const name = (f: FitReport) => f.column ?? f.label;

  // ---- critic findings ----
  const seen = new Set<string>();
  for (const c of checks) {
    if (!c.caps) continue;
    const text = c.message.split(/(?<=[.!?])\s/)[0];
    if (seen.has(text)) continue;
    seen.add(text);
    bad(c.caps, text);
  }

  // ---- holdout (one verdict: holdoutVerdict) ----
  const ho = validation.holdout;
  let passed = false;
  if (ho) {
    const v = holdoutVerdict(ho);
    const last = `your last ${ho.hVal} ${ho.periodLabel}s`;
    if (v.totalOutside) bad("C", `When we tested on ${last}, the real total landed outside almost every simulated future.`);
    if (v.coverage === "farTooNarrow") bad("C", `Tested on ${last}, the likely range (8 in 10) caught only ${v.hits}. The real range is much wider.`);
    else if (v.coverage === "tooNarrow") bad("B", `Tested on ${last}, the likely range (8 in 10) caught ${v.hits}. The real range may be wider.`);
    if (!v.beatsNaive) bad("B", `On ${last} it was no more accurate than guessing "same as last ${ho.periodLabel}".`);
    if (v.passed) {
      passed = true;
      good(`Tested on ${last}: the likely range caught ${v.hits}, and it beat "same as last ${ho.periodLabel}".`);
    }
  }
  const brier = validation.calibration?.brier;
  if (brier !== undefined) {
    if (brier < BRIER_COIN) {
      passed = true;
      good("Your recorded chances matched past outcomes well.");
    } else bad("B", "Your recorded chances did no better than a coin flip at predicting past outcomes.");
  } else if (!ho) {
    const why = validation.holdoutSkipped;
    bad("B", why ? `We had no history to test the model against: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : "We had no history to test the model against.");
  }

  // ---- inputs ----
  for (const f of fits) {
    const key = isKey(f);
    const fitted = f.source === "data";
    if (!key || !fitted) continue;
    if (f.gof.verdict === "poor" && f.n < 30) bad("C", `The shape for ${name(f)} fits poorly and rests on only ${f.n} values.`);
    if (f.n < 8) bad("C", f.n === 1 ? `${name(f)} drives the result but rests on a single value.` : `${name(f)} drives the result but rests on only ${f.n} values.`);
    else if (f.n < 30) bad("B", `${name(f)} drives the result and rests on ${f.n} values, so its range is uncertain.`);
    if (f.gof.verdict === "fair") bad("B", `The shape for ${name(f)} is only a fair match to your data.`);
  }

  // ---- A conditions ----
  if (!fits.some((f) => f.source === "data" && f.gof.verdict === "poor")) {
    const tested = fits.filter((f) => f.source === "data" && (f.gof.verdict === "good" || f.dist?.type === "empirical"));
    if (tested.length) good(`The shapes match your data well (${tested.map(name).slice(0, 3).join(", ")}).`);
  }

  const failed = reasons.filter((r) => !r.ok);
  const grade: "A" | "B" | "C" = failed.some((r) => r.level === "C") ? "C" : failed.length || !passed ? "B" : "A";
  if (grade === "B" && failed.length === 0) bad("B", "Nothing in your history could confirm the model yet.");
  const order = { C: 0, B: 1, A: 2 };
  const sorted = [...reasons.filter((r) => !r.ok).sort((a, b) => order[a.level] - order[b.level]), ...reasons.filter((r) => r.ok)];
  return { grade, reasons: sorted.map(({ ok, text }) => ({ ok, text })), details: qualityDetails(validation) };
}
