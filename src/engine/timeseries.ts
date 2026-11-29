/**
 * Time-series structure for period projections (robust-modeling.md §4): time axis and grain, horizon, trend (AICc +
 * slope test + holdout cross-check), seasonality (F-test, James–Stein shrinkage), residual model (iid or AR(1)
 * bootstrap), flow vs stock. Pure and deterministic; never imports src/data.
 */
import type { CellValue, Dataset, Granularity, SeriesSummary, Trend } from "./types";
import type { Rng } from "./rng";
import { betaI } from "./distributions";

type Grain = Exclude<Granularity, "irregular">;

// ---------------------------------------------------------------------------------------------------------------------
// Time axis (§4.1)
// ---------------------------------------------------------------------------------------------------------------------

const DAY_MS = 86_400_000;

/** A parsed time value: UTC day number plus calendar parts. */
interface TimePoint {
  day: number; // days since 1970-01-01 (UTC)
  year: number;
  month: number; // 0–11
}

function fromUtc(ms: number): TimePoint | null {
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return { day: Math.floor(ms / DAY_MS), year: d.getUTCFullYear(), month: d.getUTCMonth() };
}

/**
 * Parse a date-like cell: ISO dates (YYYY-MM-DD, YYYY-MM-DDThh…), YYYY-MM, YYYY/MM, YYYY-Qn, "Qn YYYY", a bare year
 * (string or integer 1800–2200) and anything Date.parse understands. Returns null for other values (plain period
 * indexes are handled separately).
 */
export function parseTimeValue(v: CellValue): TimePoint | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") {
    if (Number.isInteger(v) && v >= 1800 && v <= 2200) return fromUtc(Date.UTC(v, 0, 1));
    return null;
  }
  const s = String(v).trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return fromUtc(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  m = /^(\d{4})[-/](\d{1,2})$/.exec(s);
  if (m) return fromUtc(Date.UTC(+m[1], +m[2] - 1, 1));
  m = /^(\d{4})\s*-?\s*Q([1-4])$/i.exec(s);
  if (m) return fromUtc(Date.UTC(+m[1], (+m[2] - 1) * 3, 1));
  m = /^Q([1-4])\s*[- ]?\s*(\d{4})$/i.exec(s);
  if (m) return fromUtc(Date.UTC(+m[2], (+m[1] - 1) * 3, 1));
  m = /^(\d{4})$/.exec(s);
  if (m) return fromUtc(Date.UTC(+m[1], 0, 1));
  if (/^-?\d+(\.\d+)?$/.test(s)) return null; // a plain number is not a date
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms); // Date.parse of a non-ISO string is local time: keep the calendar date the user wrote
  return fromUtc(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

/** Calendar period index of a time point at a grain (months since 1970 for month, etc.). */
function periodIndex(p: TimePoint, g: Grain): number {
  switch (g) {
    case "day":
      return p.day;
    case "week":
      return Math.floor((p.day + 3) / 7); // weeks starting Monday (1970-01-01 was a Thursday)
    case "month":
      return (p.year - 1970) * 12 + p.month;
    case "quarter":
      return (p.year - 1970) * 4 + Math.floor(p.month / 3);
    case "year":
      return p.year;
  }
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return NaN;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

function grainFromDelta(d: number): Granularity {
  if (d === 1) return "day";
  if (d >= 6 && d <= 8) return "week";
  if (d >= 28 && d <= 31) return "month";
  if (d >= 89 && d <= 92) return "quarter";
  if (d >= 365 && d <= 366) return "year";
  return "irregular";
}

/**
 * Grain of a time column from the median spacing (§4.1 table), whether it is regular (every period present once) and
 * how many periods are missing. A plain integer index (1, 2, 3 …; not years) has no calendar grain: it returns
 * `irregular` with `regular` = evenly spaced and `calendar: false` (ADR 0006), and the caller must ask for (or assume
 * and state) the grain. Dates return `calendar: true`.
 */
export function detectGranularity(values: CellValue[]): { granularity: Granularity; regular: boolean; missingPeriods: number; calendar?: boolean } {
  const present = values.filter((v) => v !== null && v !== undefined && String(v).trim() !== "");
  const pts = present.map(parseTimeValue);
  if (present.length > 0 && pts.every((p) => p === null)) {
    // Period index column.
    const nums = present.map((v) => Number(v)).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
    if (nums.length < 2) return { granularity: "irregular", regular: false, missingPeriods: 0, calendar: false };
    const uniq = [...new Set(nums)];
    const steps = uniq.slice(1).map((x, i) => x - uniq[i]);
    const step = median(steps);
    const missing = step > 0 ? Math.round((uniq[uniq.length - 1] - uniq[0]) / step) + 1 - uniq.length : 0;
    return { granularity: "irregular", regular: missing === 0 && uniq.length === nums.length && steps.every((s) => s === step), missingPeriods: Math.max(0, missing), calendar: false };
  }
  const ok = pts.filter((p): p is TimePoint => p !== null).sort((a, b) => a.day - b.day);
  if (ok.length < 2) return { granularity: "irregular", regular: false, missingPeriods: 0, calendar: true };
  const deltas: number[] = [];
  for (let i = 1; i < ok.length; i++) if (ok[i].day !== ok[i - 1].day) deltas.push(ok[i].day - ok[i - 1].day);
  if (deltas.length === 0) return { granularity: "irregular", regular: false, missingPeriods: 0, calendar: true };
  let g = grainFromDelta(median(deltas));
  if (g === "irregular") {
    // Gaps can push the median off the table: accept the grain of the smallest spacing when every step is a whole
    // number of those periods and most steps are exactly one.
    const g2 = grainFromDelta(Math.min(...deltas));
    if (g2 !== "irregular") {
      const steps = ok.slice(1).map((p, i) => periodIndex(p, g2) - periodIndex(ok[i], g2)).filter((d) => d !== 0);
      if (steps.every((d) => d >= 1) && steps.filter((d) => d === 1).length >= 0.5 * steps.length) g = g2;
    }
  }
  if (g === "irregular") return { granularity: g, regular: false, missingPeriods: 0, calendar: true };
  const idx = ok.map((p) => periodIndex(p, g));
  const uniq = [...new Set(idx)];
  const expected = uniq[uniq.length - 1] - uniq[0] + 1;
  const missing = expected - uniq.length;
  const dupes = idx.length - uniq.length;
  return { granularity: g, regular: missing === 0 && dupes === 0, missingPeriods: missing, calendar: true };
}

// ---------------------------------------------------------------------------------------------------------------------
// Grain helpers (§4.2, §4.4)
// ---------------------------------------------------------------------------------------------------------------------

/** Periods per year, for annual drift (1 + g)^(j / periodsPerYear). Irregular → NaN (no calendar grain). */
export function periodsPerYear(g: Granularity): number {
  switch (g) {
    case "day":
      return 365.25;
    case "week":
      return 365.25 / 7;
    case "month":
      return 12;
    case "quarter":
      return 4;
    case "year":
      return 1;
    default:
      return NaN;
  }
}

/** Seasonal period m: month 12, quarter 4, week 52, day 7; year and irregular have none (1). */
export function seasonalPeriod(g: Granularity): number {
  return g === "month" ? 12 : g === "quarter" ? 4 : g === "week" ? 52 : g === "day" ? 7 : 1;
}

/** One cycle, the default horizon: 12 months, 4 quarters, 52 weeks, 7 days, 1 year. */
function defaultCycle(g: Granularity): number {
  return g === "year" || g === "irregular" ? 1 : seasonalPeriod(g);
}

// ---------------------------------------------------------------------------------------------------------------------
// Horizon (§4.2)
// ---------------------------------------------------------------------------------------------------------------------

type HUnit = "day" | "week" | "fortnight" | "month" | "quarter" | "half" | "year";
const UNIT_RE = "(days?|weeks?|fortnights?|months?|quarters?|years?|yrs?)";
const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  eighteen: 18,
  twenty: 20,
  thirty: 30,
  "twenty-four": 24,
  "thirty-six": 36,
  couple: 2,
  "a couple of": 2,
  few: 3,
  "a few": 3,
};
const NUM_RE = "(\\d+(?:\\.\\d+)?|a couple of|a few|couple of|few|twenty-four|thirty-six|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|eighteen|twenty|thirty)";

function unitOf(word: string): HUnit {
  const w = word.toLowerCase();
  if (w.startsWith("day")) return "day";
  if (w.startsWith("fortnight")) return "fortnight";
  if (w.startsWith("week")) return "week";
  if (w.startsWith("month")) return "month";
  if (w.startsWith("quarter")) return "quarter";
  return "year";
}

/** Unit length: calendar units in months, day units in days (exact within a family). */
function unitLength(u: HUnit | Grain): { months?: number; days?: number } {
  switch (u) {
    case "day":
      return { days: 1 };
    case "week":
      return { days: 7 };
    case "fortnight":
      return { days: 14 };
    case "month":
      return { months: 1 };
    case "quarter":
      return { months: 3 };
    case "half":
      return { months: 6 };
    case "year":
      return { months: 12 };
  }
}
const DAYS_PER_MONTH = 365.25 / 12;

/**
 * Periods of grain g covered by N units: h = N·len(unit)/len(g), exact within a family (months/quarters/years, or
 * days/weeks). Across families (a quarter in days, a year in weeks) calendar units don't divide evenly, so a small
 * overhang (< 1/3 of a period) is dropped and a larger one rounds up: a quarter = 91 days, a year = 52 weeks, 45 days =
 * 2 months. Always ≥ 1.
 */
function convertUnits(N: number, unit: HUnit, g: Grain): number {
  const a = unitLength(unit);
  const b = unitLength(g);
  let x: number;
  if (a.months !== undefined && b.months !== undefined) x = (N * a.months) / b.months;
  else if (a.days !== undefined && b.days !== undefined) x = (N * a.days) / b.days;
  else {
    const da = a.days ?? a.months! * DAYS_PER_MONTH;
    const db = b.days ?? b.months! * DAYS_PER_MONTH;
    x = (N * da) / db;
    const frac = x - Math.floor(x);
    if (x >= 1 && frac < 1 / 3) return Math.floor(x);
  }
  const r = Math.round(x);
  return Math.max(1, Math.abs(x - r) < 1e-9 ? r : Math.ceil(x));
}

/**
 * Horizon in periods of grain g from the question (§4.2). Recognises "next N <unit>", "next <unit>" (N = 1),
 * "N <unit>(s)", "N-<unit>", "in/within/over/for a <unit>", "half a year", number words. Without a horizon:
 * one cycle (12 / 4 / 52 / 7; 1 for yearly) with source "default", which the proposer states as an assumption.
 */
export function parseHorizon(question: string, granularity: Granularity): { periods: number; source: "question" | "default"; phrase?: string } {
  const q = ` ${question.toLowerCase().replace(/\s+/g, " ")} `;
  const g: Grain = granularity === "irregular" ? "month" : granularity;
  const def = { periods: defaultCycle(granularity), source: "default" as const };
  const hit = (N: number, unit: HUnit, phrase: string) => {
    if (granularity === "irregular") return { periods: Math.max(1, Math.ceil(N)), source: "question" as const, phrase: phrase.trim() };
    return { periods: convertUnits(N, unit, g), source: "question" as const, phrase: phrase.trim() };
  };
  const num = (w: string) => (/^\d/.test(w) ? Number(w) : NUMBER_WORDS[w.trim()] ?? NaN);

  let m = /\b(half a year|half-year|half year|six months? ahead)\b/.exec(q);
  if (m && /half/.test(m[1])) return hit(6, "month", m[0]);
  // "next 3 months", "the coming two quarters", "following 10 days"
  m = new RegExp(`\\b(?:next|coming|following|upcoming)\\s+${NUM_RE}\\s*-?\\s*${UNIT_RE}\\b`).exec(q);
  if (m) return hit(num(m[1]), unitOf(m[2]), m[0]);
  // bare unit after next: "next month", "next quarter"
  m = new RegExp(`\\b(?:next|coming|following|upcoming)\\s+${UNIT_RE}\\b`).exec(q);
  if (m) return hit(1, unitOf(m[1]), m[0]);
  // "in a year", "within a month", "over a quarter"
  m = new RegExp(`\\b(?:in|within|over|for|during)\\s+(?:the\\s+)?(a|an|one)\\s+${UNIT_RE}\\b`).exec(q);
  if (m) return hit(1, unitOf(m[2]), m[0]);
  // "12 months", "6-week", "over 3 quarters", "two years"
  m = new RegExp(`(?:^|[^\\w.])${NUM_RE}\\s*-?\\s*${UNIT_RE}\\b`).exec(q);
  if (m) {
    const N = num(m[1]);
    if (Number.isFinite(N) && N > 0) return hit(N, unitOf(m[2]), m[0]);
  }
  return def;
}

// ---------------------------------------------------------------------------------------------------------------------
// Flow vs stock (§4.9)
// ---------------------------------------------------------------------------------------------------------------------

const STOCK_TOKENS = new Set(["balance", "balances", "headcount", "inventory", "stock", "level", "levels", "subscribers", "arr", "mrr", "cash"]);

/** Split a column name into lower-case tokens (snake, kebab, spaces, camelCase). */
function tokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * "stock" (aggregate with `last`) when the column name contains a stock word (balance, headcount, inventory, stock,
 * level, subscribers, ARR, MRR, cash; matched as whole tokens so "arrivals" or "stockouts" don't count) or the question
 * asks for a value "at the end of" a period; otherwise "flow" (aggregate with `sum`). "By the end of" is a flow, like
 * "by March": "by" sets the horizon, not the aggregation (contract.md §7.8).
 */
export function flowOrStock(column: string, question: string): "flow" | "stock" {
  if (tokens(column).some((t) => STOCK_TOKENS.has(t))) return "stock";
  if (/\b(at the end of|end-of-|closing|ending)\b/i.test(question)) return "stock";
  return "flow";
}

// ---------------------------------------------------------------------------------------------------------------------
// Series analysis (§4.3–4.5)
// ---------------------------------------------------------------------------------------------------------------------

export interface AnalyzeOptions {
  granularity?: Granularity;
  trend?: "auto" | Trend;
  seasonality?: "auto" | "on" | "off";
  residuals?: "bootstrap" | "normal";
  horizon?: number;
}

/** The fitted structure of one series. Coefficients and residuals are on the log scale when trend = loglinear. */
export interface SeriesFit extends SeriesSummary {
  granularity: Granularity;
  /** Trend coefficients [a] (none) or [a, b] (linear / loglinear) in y (or ln y) = a + b·t. */
  coefficients: number[];
  /** s²(XᵀX)⁻¹ for the coefficients (draw β* ~ N(β̂, covariance) per trial, §4.6). */
  covariance: number[][];
  /** Final residuals e_t (after trend and season), in time order. */
  residuals: number[];
  /** Centred innovations to bootstrap: AR(1) u_t = e_t − φ e_{t−1} (length n − 1), else the centred residuals. */
  innovations: number[];
  /** Seasonal period m (1 = no seasonality possible). seasonalFactors[j] applies to t ≡ j (mod m). */
  period: number;
  /** Calendar position of t = 0 within the season (0 = January for monthly data), for display. */
  seasonStart?: number;
  seasonalF?: number;
  lastResidual: number;
  /** √(n/(n − p)): undoes the shrinkage of OLS residuals. Multiply bootstrapped innovations by it. */
  scale: number;
  /** Residual sd s (√(RSS/(n − p))), for residuals = "normal". */
  sigma: number;
  residualMethod: "bootstrap" | "normal";
  /** t index of the last observation (t runs over calendar periods from the first one, so gaps keep their spacing). */
  lastT: number;
  /** Observed (t, y) after sorting and aggregation. */
  t: number[];
  y: number[];
  /** AICc of each trend candidate on the original scale (log model includes the −Σ ln y Jacobian). */
  trendAicc: Partial<Record<Trend, number>>;
  /** Observed values are all ≥ 0 (draws are kept non-negative by rejection, §4.6). */
  nonNegative: boolean;
  warnings: string[];
}

function num(v: CellValue): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const x = Number(v.replace(/[,$€£¥\s]/g, ""));
    return Number.isFinite(x) ? x : null;
  }
  return null;
}

interface Ols {
  coef: number[];
  fitted: number[];
  rss: number;
  /** (XᵀX)⁻¹ */
  xtxInv: number[][];
}

/** OLS of y on [1] or [1, t]. */
function olsTrend(t: number[], y: number[], slope: boolean): Ols {
  const n = y.length;
  if (!slope) {
    const a = y.reduce((s, v) => s + v, 0) / n;
    const fitted = y.map(() => a);
    return { coef: [a], fitted, rss: y.reduce((s, v) => s + (v - a) ** 2, 0), xtxInv: [[1 / n]] };
  }
  let st = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    st += t[i];
    sy += y[i];
  }
  const mt = st / n;
  const my = sy / n;
  let stt = 0;
  let sty = 0;
  for (let i = 0; i < n; i++) {
    stt += (t[i] - mt) ** 2;
    sty += (t[i] - mt) * (y[i] - my);
  }
  const b = stt > 0 ? sty / stt : 0;
  const a = my - b * mt;
  const fitted = t.map((ti) => a + b * ti);
  let rss = 0;
  for (let i = 0; i < n; i++) rss += (y[i] - fitted[i]) ** 2;
  // (XᵀX)⁻¹ for X = [1, t]
  const sumT2 = stt + n * mt * mt;
  const det = n * sumT2 - st * st;
  const xtxInv = det > 0 ? [[sumT2 / det, -st / det], [-st / det, n / det]] : [[1 / n, 0], [0, 0]];
  return { coef: [a, b], fitted, rss, xtxInv };
}

function aicc(rss: number, n: number, k: number, jacobian = 0): number {
  const s2 = Math.max(rss / n, 1e-300);
  const ll = -0.5 * n * (Math.log(2 * Math.PI * s2) + 1) + jacobian;
  return -2 * ll + 2 * k + (n - k - 1 > 0 ? (2 * k * (k + 1)) / (n - k - 1) : Infinity);
}

/** Upper-tail p-value of F(d1, d2). */
export function fPValue(F: number, d1: number, d2: number): number {
  if (!(F > 0)) return 1;
  return betaI(d2 / 2, d1 / 2, d2 / (d2 + d1 * F));
}

/** Seasonal effects (sum to zero) of residuals r by position (t − t0) mod m, from the position means. */
function seasonalEffects(t: number[], r: number[], m: number): { effects: number[]; fitted: number[]; rss: number; rss0: number; counts: number[] } {
  const sums = new Array<number>(m).fill(0);
  const counts = new Array<number>(m).fill(0);
  const pos = t.map((ti) => ((ti % m) + m) % m);
  for (let i = 0; i < r.length; i++) {
    sums[pos[i]] += r[i];
    counts[pos[i]]++;
  }
  const means = sums.map((s, j) => (counts[j] ? s / counts[j] : 0));
  const present = means.filter((_, j) => counts[j] > 0);
  const grand = present.reduce((a, b) => a + b, 0) / Math.max(1, present.length);
  const effects = means.map((mu, j) => (counts[j] ? mu - grand : 0));
  const rbar = r.reduce((a, b) => a + b, 0) / r.length;
  const fitted = pos.map((j) => means[j]);
  let rss = 0;
  let rss0 = 0;
  for (let i = 0; i < r.length; i++) {
    rss += (r[i] - fitted[i]) ** 2;
    rss0 += (r[i] - rbar) ** 2;
  }
  return { effects, fitted, rss, rss0, counts };
}

function lag1(e: number[]): number {
  const n = e.length;
  if (n < 3) return 0;
  const mean = e.reduce((a, b) => a + b, 0) / n;
  let num0 = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    den += (e[i] - mean) ** 2;
    if (i > 0) num0 += (e[i] - mean) * (e[i - 1] - mean);
  }
  return den > 0 ? num0 / den : 0;
}

const GRAIN_WORD: Record<Granularity, string> = { day: "day", week: "week", month: "month", quarter: "quarter", year: "year", irregular: "period" };
const SEASON_WORD: Record<Granularity, string> = {
  day: "day-of-week",
  week: "week-of-year",
  month: "month-of-year",
  quarter: "quarter-of-year",
  year: "seasonal",
  irregular: "seasonal",
};

function fmtNum(x: number): string {
  const a = Math.abs(x);
  if (a >= 100) return Math.round(x).toLocaleString("en-US");
  if (a >= 1) return (Math.round(x * 10) / 10).toString();
  return Number(x.toPrecision(2)).toString();
}
/** What one seasonal factor is called ("measure each month separately"), and the cycle it repeats over. */
const SEASON_UNIT: Record<Granularity, string> = { day: "day of the week", week: "week", month: "month", quarter: "quarter", year: "season", irregular: "season" };
const CYCLE_WORD: Record<Granularity, string> = { day: "week", week: "year", month: "year", quarter: "year", year: "cycle", irregular: "cycle" };
const TREND_WORDS: Record<Trend, string> = { none: "no trend", linear: "a straight-line trend", loglinear: "steady percentage growth" };

interface TrendFit {
  trend: Trend;
  ols: Ols;
  yWork: number[]; // y or ln y
  aicc: number;
  tStat?: number;
  k: number; // trend coefficients
}

function fitTrend(trend: Trend, t: number[], y: number[]): TrendFit | null {
  const n = y.length;
  if (trend === "loglinear" && !y.every((v) => v > 0)) return null;
  const yWork = trend === "loglinear" ? y.map(Math.log) : y;
  const ols = olsTrend(t, yWork, trend !== "none");
  const k = trend === "none" ? 1 : 2;
  const jac = trend === "loglinear" ? -yWork.reduce((a, b) => a + b, 0) : 0;
  const a = aicc(ols.rss, n, k + 1, jac);
  let tStat: number | undefined;
  if (k === 2 && n > 2) {
    const s2 = ols.rss / (n - 2);
    const se = Math.sqrt(s2 * ols.xtxInv[1][1]);
    tStat = se > 0 ? ols.coef[1] / se : ols.coef[1] === 0 ? 0 : Infinity * Math.sign(ols.coef[1]);
  }
  return { trend, ols, yWork, aicc: a, tStat, k };
}

/** Holdout MAE of a trend candidate (trend only), fitted on the first n − hVal points. */
function holdoutMae(trend: Trend, t: number[], y: number[], hVal: number): number {
  const nTr = y.length - hVal;
  const f = fitTrend(trend, t.slice(0, nTr), y.slice(0, nTr));
  if (!f) return Infinity;
  let mae = 0;
  for (let i = nTr; i < y.length; i++) {
    const lvl = f.ols.coef[0] + (f.ols.coef[1] ?? 0) * t[i];
    mae += Math.abs(y[i] - (trend === "loglinear" ? Math.exp(lvl) : lvl));
  }
  return mae / hVal;
}

/**
 * t-statistic of c in y = a + b·t + c·t² (t centred). Constant % growth (y = A·e^{bt}, A > 0) is convex whatever the
 * sign of b, so a log-linear trend is only preferred over a significant straight line when c > 0 is clearly significant
 * (t > 3: 0.3% false positives on a straight line with n = 36; 3% monthly growth gives t ≥ 7).
 */
function convexityT(t: number[], y: number[]): number {
  const n = y.length;
  if (n < 5) return 0;
  const mt = t.reduce((a, b) => a + b, 0) / n;
  const X = t.map((ti) => [1, ti - mt, (ti - mt) ** 2]);
  const A = [0, 1, 2].map((i) => [0, 1, 2].map((j) => X.reduce((s, r) => s + r[i] * r[j], 0)));
  const bvec = [0, 1, 2].map((i) => X.reduce((s, r, k) => s + r[i] * y[k], 0));
  const inv = invert3(A);
  if (!inv) return 0;
  const coef = inv.map((row) => row.reduce((s, v, j) => s + v * bvec[j], 0));
  let rss = 0;
  for (let k = 0; k < n; k++) rss += (y[k] - (coef[0] + coef[1] * X[k][1] + coef[2] * X[k][2])) ** 2;
  const se = Math.sqrt((rss / (n - 3)) * inv[2][2]);
  return se > 0 ? coef[2] / se : 0;
}

function invert3(A: number[][]): number[][] | null {
  const [[a, b, c], [d, e, f], [g, h, i]] = A;
  const C = [
    [e * i - f * h, -(b * i - c * h), b * f - c * e],
    [-(d * i - f * g), a * i - c * g, -(a * f - c * d)],
    [d * h - e * g, -(a * h - b * g), a * e - b * d],
  ];
  const det = a * C[0][0] + b * C[1][0] + c * C[2][0];
  if (!(Math.abs(det) > 1e-300)) return null;
  return C.map((row) => row.map((v) => v / det));
}

/** Growth rates y_t / y_{t−1} − 1 have a coefficient of variation < 1 ("revenue-like" steady growth). */
function revenueLike(y: number[]): boolean {
  if (!y.every((v) => v > 0) || y.length < 3) return false;
  const g = y.slice(1).map((v, i) => v / y[i] - 1);
  const mean = g.reduce((a, b) => a + b, 0) / g.length;
  const sd = Math.sqrt(g.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, g.length - 1));
  return mean !== 0 && sd / Math.abs(mean) < 1;
}

/**
 * Fit the structure of one series (§4.3–4.5): rows with both a time and a number are sorted by time (duplicate periods
 * aggregated: sum for flows, last for stocks), t = calendar period index from the first observation.
 */
export function analyzeSeries(ds: Dataset, timeColumn: string, valueColumn: string, opts: AnalyzeOptions = {}): SeriesFit {
  const warnings: string[] = [];
  const detected = detectGranularity(ds.rows.map((r) => r[timeColumn] ?? null));
  const granularity: Granularity = opts.granularity ?? detected.granularity;
  const word = GRAIN_WORD[granularity];

  // ---- extract, sort, aggregate duplicates, index ----
  type P = { key: number; y: number; order: number };
  const pts: P[] = [];
  ds.rows.forEach((r, order) => {
    const yv = num(r[valueColumn] ?? null);
    if (yv === null) return;
    const tv = r[timeColumn] ?? null;
    const tp = parseTimeValue(tv);
    let key: number;
    if (tp && granularity !== "irregular") key = periodIndex(tp, granularity);
    else if (tp) key = tp.day;
    else {
      const k = num(tv);
      if (k === null) return;
      key = k;
    }
    pts.push({ key, y: yv, order });
  });
  pts.sort((a, b) => a.key - b.key || a.order - b.order);
  const kind = flowOrStock(valueColumn, "");
  const keys: number[] = [];
  const y: number[] = [];
  let dupes = 0;
  for (const p of pts) {
    if (keys.length && keys[keys.length - 1] === p.key) {
      dupes++;
      y[y.length - 1] = kind === "stock" ? p.y : y[y.length - 1] + p.y;
    } else {
      keys.push(p.key);
      y.push(p.y);
    }
  }
  if (dupes) warnings.push(`${dupes} repeated ${word}${dupes === 1 ? "" : "s"} in ${valueColumn} were combined (${kind === "stock" ? "last value" : "summed"}).`);
  const n = y.length;
  // t from calendar periods (irregular / index: from the sorted order, spacing preserved when evenly stepped)
  let t: number[];
  if (granularity === "irregular") t = keys.map((_, i) => i);
  else t = keys.map((k) => k - keys[0]);
  const gaps = n > 0 ? t[n - 1] + 1 - n : 0;
  if (gaps > 0) warnings.push(`${gaps} ${word}${gaps === 1 ? " is" : "s are"} missing from ${valueColumn}; they keep their place on the time axis.`);
  if (granularity === "irregular") warnings.push(`The dates in ${timeColumn} are not evenly spaced, so the projection treats each row as one step.`);

  const m = seasonalPeriod(granularity);
  let seasonStart: number | undefined;
  if (pts.length && granularity !== "irregular") {
    const tp = parseTimeValue(ds.rows[pts[0].order][timeColumn] ?? null);
    if (tp) seasonStart = ((periodIndex(tp, granularity) % m) + m) % m;
    if (granularity === "month" && tp) seasonStart = tp.month;
    if (granularity === "quarter" && tp) seasonStart = Math.floor(tp.month / 3);
  }

  if (n < 3) {
    const level = n ? y.reduce((a, b) => a + b, 0) / n : 0;
    return {
      trend: "none",
      slopePerPeriod: 0,
      seasonality: false,
      n,
      reason: `Only ${n} ${word}${n === 1 ? "" : "s"} of ${valueColumn}: too few to find a pattern.`,
      granularity,
      coefficients: [level],
      covariance: [[0]],
      residuals: y.map((v) => v - level),
      innovations: y.map((v) => v - level),
      period: m,
      ...(seasonStart !== undefined ? { seasonStart } : {}),
      lastResidual: n ? y[n - 1] - level : 0,
      scale: 1,
      sigma: 0,
      residualMethod: opts.residuals ?? "bootstrap",
      lastT: n ? t[n - 1] : -1,
      t,
      y,
      trendAicc: {},
      nonNegative: y.every((v) => v >= 0),
      warnings: [...warnings, `${valueColumn} needs at least 3 ${word}s.`],
    };
  }

  // ---- trend (§4.3) ----
  const cands: TrendFit[] = (["none", "linear", "loglinear"] as Trend[]).map((tr) => fitTrend(tr, t, y)).filter((c): c is TrendFit => c !== null);
  const trendAicc: Partial<Record<Trend, number>> = {};
  for (const c of cands) trendAicc[c.trend] = c.aicc;
  const none = cands.find((c) => c.trend === "none")!;
  const want = opts.trend ?? "auto";
  let chosen: TrendFit;
  let trendWhy = "";
  if (want !== "auto") {
    const c = cands.find((x) => x.trend === want);
    if (!c) {
      warnings.push(`A % growth trend needs every value of ${valueColumn} to be above zero, so a straight-line trend is used.`);
      chosen = cands.find((x) => x.trend === "linear")!;
    } else chosen = c;
    if (n < 8 && chosen.trend !== "none") warnings.push(`Only ${n} ${word}s: a trend this short is a guess.`);
    trendWhy = "you chose it";
  } else if (n < 8) {
    chosen = none;
    warnings.push(`Only ${n} ${word}s of ${valueColumn}: at least 8 are needed to test for a trend, so none is used.`);
  } else {
    const trended = cands.filter((c) => c.trend !== "none");
    let significant = trended.filter((c) => none.aicc - c.aicc > 2 && Math.abs(c.tStat ?? 0) > 2);
    // A straight line and constant % growth look alike over a short range; only take the log model over a significant
    // line when the data are measurably convex (otherwise ΔAICc and a short holdout pick between them by noise).
    if (significant.some((c) => c.trend === "linear") && significant.some((c) => c.trend === "loglinear") && !(convexityT(t, y) > 3)) {
      const lin = significant.find((c) => c.trend === "linear")!;
      const log = significant.find((c) => c.trend === "loglinear")!;
      if (log.aicc < lin.aicc - 2 || !revenueLike(y)) significant = significant.filter((c) => c.trend !== "loglinear");
    }
    if (significant.length === 0) chosen = none;
    else {
      const best = significant.reduce((a, b) => (b.aicc < a.aicc ? b : a));
      const lin = significant.find((c) => c.trend === "linear");
      const log = significant.find((c) => c.trend === "loglinear");
      if (lin && log && Math.abs(lin.aicc - log.aicc) <= 2) chosen = revenueLike(y) ? log : lin;
      else chosen = best;
    }
    // Holdout cross-check (n ≥ 24): switch only to a candidate that is itself admissible (none, or a significant trend).
    // A short holdout can't overturn a strong in-sample slope (|t| ≥ 3): it may still swap one trend form for another,
    // but not drop the trend (monthly_financials expenses on 27 months, t = 6.5, lost its trend to the 6 months after
    // a one-off spike; see robust-modeling.md §13.2).
    if (n >= 24) {
      const hVal = Math.max(1, Math.min(opts.horizon ?? defaultCycle(granularity), Math.floor(n / 4)));
      const strongTrend = chosen.trend !== "none" && Math.abs(chosen.tStat ?? 0) >= 3;
      const admissible = strongTrend ? significant : [none, ...significant];
      const maes = new Map(admissible.map((c) => [c.trend, holdoutMae(c.trend, t, y, hVal)] as const));
      const mine = maes.get(chosen.trend)!;
      let winner = chosen;
      for (const c of admissible) if (maes.get(c.trend)! * 1.2 < mine && maes.get(c.trend)! < maes.get(winner.trend)!) winner = c;
      if (winner !== chosen) {
        trendWhy = `it forecast your last ${hVal} ${word}s clearly better than ${TREND_WORDS[chosen.trend]} did`;
        chosen = winner;
      }
    }
  }

  // ---- seasonality (§4.4) ----
  const trendResid = chosen.yWork.map((v, i) => v - chosen.ols.fitted[i]);
  const seasonWant = opts.seasonality ?? "auto";
  let seasonality = false;
  let seasonalFactors: number[] | undefined;
  let seasonalP: number | undefined;
  let seasonalF: number | undefined;
  let seasonFitted: number[] = new Array<number>(n).fill(0);
  let seasonWhy = "";
  const enoughCycles = m > 1 && n >= 2 * m;
  if (m > 1 && seasonWant !== "off") {
    if (!enoughCycles) {
      if (seasonWant === "on") warnings.push(`A repeating ${SEASON_WORD[granularity]} pattern needs 2 full ${CYCLE_WORD[granularity]}s (${2 * m} ${word}s) of history; ${valueColumn} has ${n}, so we don't use one.`);
    } else {
      const se = seasonalEffects(t, trendResid, m);
      const d1 = se.counts.filter((c) => c > 0).length - 1;
      const d2 = n - chosen.k - (d1 + 1);
      if (d1 > 0 && d2 > 0 && se.rss > 0) {
        const F = (se.rss0 - se.rss) / d1 / (se.rss / d2);
        const p = fPValue(F, d1, d2);
        seasonalF = F;
        seasonalP = p;
        const aiccWith = aicc(se.rss, n, chosen.k + d1 + 1, chosen.trend === "loglinear" ? -chosen.yWork.reduce((a, b) => a + b, 0) : 0);
        const keep = seasonWant === "on" || (p < 0.05 && aiccWith < chosen.aicc);
        if (keep) {
          const shrink = Math.max(0, 1 - 1 / F);
          seasonality = shrink > 0;
          seasonalFactors = se.effects.map((e) => e * shrink);
          seasonFitted = t.map((ti) => seasonalFactors![((ti % m) + m) % m]);
          seasonWhy = `A ${SEASON_WORD[granularity]} pattern is clear, so we use it, toned down a little to allow for chance.`;
          if (!seasonality) seasonWhy = `The ${SEASON_WORD[granularity]} pattern is too weak to use.`;
        } else if (p < 0.05) {
          // significant on its own, but the m − 1 extra factors don't pay for themselves in AICc at this n
          seasonWhy = `There may be a ${SEASON_WORD[granularity]} pattern, but there's too little history to measure each ${SEASON_UNIT[granularity]} separately, so we don't use it.`;
        } else seasonWhy = `The ${SEASON_WORD[granularity]} pattern is too weak to use.`;
      }
    }
  }

  // ---- residuals (§4.5) ----
  const resid = trendResid.map((r, i) => r - seasonFitted[i]);
  const rmean = resid.reduce((a, b) => a + b, 0) / n;
  const r1 = lag1(resid);
  const useAr = n >= 8 && Math.abs(r1) > 2 / Math.sqrt(n);
  const phi = useAr ? Math.max(-0.95, Math.min(0.95, r1)) : 0;
  let innov: number[];
  if (useAr) innov = resid.slice(1).map((e, i) => e - phi * resid[i]);
  else innov = resid.slice();
  const imean = innov.reduce((a, b) => a + b, 0) / innov.length;
  innov = innov.map((u) => u - imean);
  const pCount = chosen.k + (seasonality ? m - 1 : 0) + (useAr ? 1 : 0);
  const dfRes = Math.max(1, n - pCount);
  const scale = Math.sqrt(n / dfRes);
  const rss = resid.reduce((a, e) => a + (e - rmean) ** 2, 0);
  const sigma = Math.sqrt(rss / dfRes);
  const s2Trend = rss / Math.max(1, n - chosen.k - (seasonality ? m - 1 : 0));
  const covariance = chosen.ols.xtxInv.map((row) => row.map((v) => v * s2Trend));

  // ---- summary ----
  const b = chosen.ols.coef[1] ?? 0;
  const slopePerPeriod = chosen.trend === "loglinear" ? Math.expm1(b) : chosen.trend === "linear" ? b : 0;
  let reason: string;
  const span = `${n} ${word}s`;
  if (chosen.trend === "loglinear")
    reason = `${slopePerPeriod >= 0 ? "Grows" : "Shrinks"} about ${fmtNum(Math.abs(slopePerPeriod) * 100)}% a ${word} (clear in your ${span}).`;
  else if (chosen.trend === "linear") reason = `${b >= 0 ? "Rises" : "Falls"} about ${fmtNum(Math.abs(b))} a ${word} (clear in your ${span}).`;
  else reason = `No clear trend in your ${span}, so we project around the average.`;
  if (trendWhy && want === "auto") reason += ` We chose this because ${trendWhy}.`;
  if (seasonWhy) reason += ` ${seasonWhy}`;
  if (useAr)
    reason += phi > 0
      ? ` Good and bad ${word}s come in streaks, so the next few ${word}s start from where the latest one left off.`
      : ` A high ${word} tends to be followed by a low one, and the other way round, so we allow for that.`;

  return {
    trend: chosen.trend,
    slopePerPeriod,
    ...(chosen.tStat !== undefined ? { tStat: chosen.tStat } : {}),
    seasonality,
    ...(seasonalFactors && seasonality ? { seasonalFactors } : {}),
    ...(seasonalP !== undefined ? { seasonalP } : {}),
    ...(useAr ? { ar1: phi } : {}),
    n,
    reason,
    granularity,
    coefficients: chosen.ols.coef.slice(),
    covariance,
    residuals: resid,
    innovations: innov,
    period: m,
    ...(seasonStart !== undefined ? { seasonStart } : {}),
    ...(seasonalF !== undefined ? { seasonalF } : {}),
    lastResidual: resid[n - 1],
    scale,
    sigma,
    residualMethod: opts.residuals ?? "bootstrap",
    lastT: t[n - 1],
    t,
    y,
    trendAicc,
    nonNegative: y.every((v) => v >= 0),
    warnings,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Simulation helpers (§4.5, §4.6) — used by simulate.ts in wave 2
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Future residuals e_{n+1..n+h} (§4.5): AR(1) chain from e_n with bootstrapped innovations u*·scale (or N(0, s_u²)
 * when residualMethod = "normal"); iid bootstrap otherwise. `tau[j]` (optional) is a shared innovation index for
 * period j, so several series drawn with the same tau keep their contemporaneous correlation (§4.7).
 */
export function simulateResiduals(fit: SeriesFit, h: number, rng: Rng, opts: { tau?: ArrayLike<number>; out?: Float64Array } = {}): Float64Array {
  const out = opts.out ?? new Float64Array(h);
  const u = fit.innovations;
  const k = u.length;
  const phi = fit.ar1 ?? 0;
  let sdU = 0;
  if (fit.residualMethod === "normal" && k > 0) {
    let s = 0;
    for (const v of u) s += v * v;
    sdU = Math.sqrt(s / k) * fit.scale;
  }
  let prev = fit.lastResidual;
  for (let j = 0; j < h; j++) {
    let shock = 0;
    if (k > 0) {
      if (fit.residualMethod === "normal") shock = sdU * rng.normal();
      else {
        const idx = opts.tau ? Math.min(k - 1, Math.max(0, Math.floor(opts.tau[j]))) : Math.floor(rng.next() * k);
        shock = u[idx] * fit.scale;
      }
    }
    const e = phi !== 0 ? phi * prev + shock : shock;
    out[j] = e;
    prev = e;
  }
  return out;
}

/** β* ~ N(β̂, Σ) for 1 or 2 coefficients (Cholesky by hand). */
export function drawTrendCoefficients(fit: SeriesFit, rng: Rng): number[] {
  const c = fit.coefficients;
  const S = fit.covariance;
  if (c.length === 1) return [c[0] + Math.sqrt(Math.max(0, S[0][0])) * rng.normal()];
  const l11 = Math.sqrt(Math.max(0, S[0][0]));
  const l21 = l11 > 0 ? S[1][0] / l11 : 0;
  const l22 = Math.sqrt(Math.max(0, S[1][1] - l21 * l21));
  const z1 = rng.normal();
  const z2 = rng.normal();
  return [c[0] + l11 * z1, c[1] + l21 * z1 + l22 * z2];
}

/** Level at period t (log scale for loglinear): a + b·t + season(t). */
export function seriesLevel(fit: SeriesFit, t: number, beta: number[] = fit.coefficients): number {
  const trend = beta[0] + (beta.length > 1 ? beta[1] * t : 0);
  const m = fit.period;
  const s = fit.seasonality && fit.seasonalFactors ? fit.seasonalFactors[((t % m) + m) % m] : 0;
  return trend + s;
}

/**
 * One simulated future path y_{n+1..n+h} (§4.6): β* drawn when trendUncertainty, residuals per simulateResiduals,
 * exp(·) for loglinear, non-negative series kept ≥ 0 by redrawing the residual path's period (≤ 20 tries, then clamp).
 * Returns the number of clamped periods in `clamped`.
 */
export function projectSeries(
  fit: SeriesFit,
  h: number,
  rng: Rng,
  opts: { trendUncertainty?: boolean; tau?: ArrayLike<number>; out?: Float64Array } = {},
): { path: Float64Array; rejected: number; clamped: number } {
  const path = opts.out ?? new Float64Array(h);
  const beta = opts.trendUncertainty === false ? fit.coefficients : drawTrendCoefficients(fit, rng);
  const e = simulateResiduals(fit, h, rng, { tau: opts.tau });
  const log = fit.trend === "loglinear";
  let rejected = 0;
  let clamped = 0;
  for (let j = 0; j < h; j++) {
    const t = fit.lastT + 1 + j;
    const lvl = seriesLevel(fit, t, beta);
    let v = log ? Math.exp(lvl + e[j]) : lvl + e[j];
    if (fit.nonNegative && v < 0) {
      let tries = 0;
      const k = fit.innovations.length;
      while (v < 0 && tries < 20 && k > 0) {
        tries++;
        rejected++;
        const prev = j > 0 ? e[j - 1] : fit.lastResidual;
        const shock = fit.innovations[Math.floor(rng.next() * k)] * fit.scale;
        e[j] = (fit.ar1 ?? 0) * prev + shock;
        v = lvl + e[j];
      }
      if (v < 0) {
        v = 0;
        clamped++;
      }
    }
    path[j] = v;
  }
  return { path, rejected, clamped };
}
