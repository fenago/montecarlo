/**
 * Column profiling: inferred type, stats and role hints per column, so a model can be
 * proposed from field structure. Pure; no React, no DOM.
 */
import type { CellValue, Granularity, ColumnProfile, ColumnSetting, ColumnType, Dataset, NumericStats, RoleHint, Unit } from "../engine/types";
import { dateOrdinal, detectGrain, parseDateParts } from "./dates";
import { columnFormat, parseNumber } from "./parse";
import { fitSeries, scanOutliers } from "./robust";

const THRESHOLD = 0.9;

/** Lowercase snake_case tokens: "mostLikely Days" → ["most", "likely", "days"]. */
export function nameTokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const has = (tokens: string[], re: RegExp) => tokens.some((t) => re.test(t));

const PROB_RE = /^(prob|probability|probabilities|pct_win|chance|chances|likelihood|win|winrate|odds|rate|p)$|^prob/;
const LOW_RE = /^(min|minimum|low|lowest|optimistic|best|floor)$/;
const MODE_RE = /^(likely|mode|modal|expected|base|baseline|typical|realistic|nominal)$/;
const HIGH_RE = /^(max|maximum|high|highest|pessimistic|worst|ceiling)$/;
const MONEY_RE = /^(amount|amt|value|revenue|revenues|cost|costs|expense|expenses|price|prices|sales|budget|budgets|profit|profits|income|spend|arr|mrr|acv|tcv|deal|fee|fees|salary|payment|balance|margin|usd|eur|gbp|dollars)$/;
const PERIOD_RE = /^(month|week|day|date|period|year|quarter|yr|qtr|dt|timestamp|time)$/;
const DURATION_RE = /^(days|hours|hrs|weeks|months|minutes|mins|duration|lead|leadtime|cycle|elapsed|effort)$/;
const QUANTITY_RE = /^(demand|demanded|units|unit|qty|quantity|volume|count|orders|customers|users|headcount|stock|inventory|sold)$/;
const STRONG_PROB_RE = /^(prob|probability|probabilities|chance|chances|likelihood)$|^prob/;
const OUTCOME_NAME_RE = /^(outcome|outcomes|result|results|won|lost|win|closed|converted|success|status|hit|churned|defaulted)$/;
const OUTCOME_VOCAB = new Set(["won", "lost", "win", "loss", "closed won", "closed lost", "closed-won", "closed-lost", "success", "failure"]);
const OUTCOME_WEAK_VOCAB = new Set(["yes", "no", "true", "false", "y", "n"]);
const GROUP_RE = /^(stage|group|segment|region|industry|sector|team|category|type|owner|department|dept|channel|tier|class|territory|vertical|country|area|division|rep)$/;
const ACTUAL_RE = /^(actual|actuals|realized|realised)$/;
const LABEL_RE = /^(name|deal|task|item|title|label|project|product|sku|account|customer|opportunity|description|activity|milestone|step|id|risk|line|component|feature)$/;

// ---------- dates ----------

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december";
const DATE_PATTERNS = [
  /^\d{4}-\d{1,2}(-\d{1,2})?([ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/, // ISO / YYYY-MM
  /^\d{4}\/\d{1,2}(\/\d{1,2})?$/,
  /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/, // M/D/YYYY, D.M.YYYY
  new RegExp(`^(${MONTHS})\\.?[ -]?(\\d{1,2},? )?\\d{2,4}$`, "i"), // Jan 2024, Jan 5, 2024
  new RegExp(`^\\d{1,2}[ -](${MONTHS})\\.?[ -]\\d{2,4}$`, "i"), // 5 Jan 2024
  /^\d{4}[- ]?(Q[1-4]|W\d{1,2})$/i, // 2024-Q1, 2024W05
  /^Q[1-4][ -]?\d{4}$/i,
];

export function looksLikeDate(v: string): boolean {
  const s = v.trim();
  if (!DATE_PATTERNS.some((re) => re.test(s))) return false;
  const iso = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(s);
  if (iso) {
    const m = +iso[2];
    const d = iso[3] ? +iso[3] : 1;
    return m >= 1 && m <= 12 && d >= 1 && d <= 31;
  }
  return true;
}

// ---------- stats ----------

function quantileSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Numeric stats: sample sd (n−1), linear-interpolated quantiles, adjusted sample skewness (Excel SKEW; 0 if sd = 0 or n < 3). */
export function numericStats(values: number[]): NumericStats {
  const n = values.length;
  const sorted = [...values].sort((a, b) => a - b);
  const mean = n ? values.reduce((a, b) => a + b, 0) / n : NaN;
  let m2 = 0;
  let m3 = 0;
  for (const v of values) {
    const d = v - mean;
    m2 += d * d;
    m3 += d * d * d;
  }
  const sd = n > 1 ? Math.sqrt(m2 / (n - 1)) : 0;
  let skew = 0;
  if (n > 2 && sd > 0 && m2 > 0) {
    const g1 = m3 / n / Math.pow(m2 / n, 1.5);
    skew = (Math.sqrt(n * (n - 1)) / (n - 2)) * g1;
  }
  return {
    count: n,
    min: n ? sorted[0] : NaN,
    max: n ? sorted[n - 1] : NaN,
    mean,
    sd,
    p5: quantileSorted(sorted, 0.05),
    p25: quantileSorted(sorted, 0.25),
    p50: quantileSorted(sorted, 0.5),
    p75: quantileSorted(sorted, 0.75),
    p95: quantileSorted(sorted, 0.95),
    skew,
  };
}

/** Finite numeric values of a column (numbers, or strings that parse as numbers); blanks/text skipped. */
export function numericValues(ds: Dataset, column: string): number[] {
  const out: number[] = [];
  for (const r of ds.rows) {
    const v = r[column];
    const n = typeof v === "number" ? v : parseNumber(v);
    if (n !== null && Number.isFinite(n)) out.push(n);
  }
  return out;
}

const PLACEHOLDER_RE = /^(na|n\/a|n\.a\.?|#n\/a|nan|null|nil|none|missing|unknown|-|--|—|–|\?)$/i;
/** True for blanks, whitespace, NaN and common "no value" placeholders (NA, N/A, null, -, ...). Shared with prepare. */
export const isMissing = (v: CellValue | undefined): boolean =>
  v === null ||
  v === undefined ||
  (typeof v === "number" && !Number.isFinite(v)) ||
  (typeof v === "string" && (v.trim() === "" || PLACEHOLDER_RE.test(v.trim())));
const isEmpty = isMissing;

/** Seasonal period by time grain; shared with prepare so profile and report use the same series fit. */
export const SEASON: Partial<Record<Granularity, number>> = { month: 12, quarter: 4, day: 7 };

// ---------- profile ----------

function profileColumn(ds: Dataset, col: string): ColumnProfile {
  const values = ds.rows.map((r) => r[col]).filter((v): v is string | number => !isEmpty(v));
  const count = values.length;
  const missing = ds.rows.length - count;
  const sample = values.slice(0, 5);
  const distinctSet = new Set(values.map((v) => String(v)));
  const distinct = distinctSet.size;
  const tokens = nameTokens(col);
  const fmt = columnFormat(ds, col);

  const nums = values.map((v) => (typeof v === "number" ? v : parseNumber(v))).filter((v): v is number => v !== null && Number.isFinite(v));
  const isNumeric = count > 0 && nums.length / count >= THRESHOLD;

  let type: ColumnType;
  let numeric: NumericStats | undefined;
  const roles: RoleHint[] = [];
  const add = (r: RoleHint) => {
    if (!roles.includes(r)) roles.push(r);
  };

  let discrete = false;
  let nonNumeric: number | undefined;
  let robustOutliers: number | undefined;
  let scaleMix: ColumnProfile["scaleMix"];
  let granularity: ColumnProfile["granularity"];
  let regular: boolean | undefined;
  let calendar: boolean | undefined;
  let unit: Unit | undefined;

  if (isNumeric) {
    numeric = numericStats(nums);
    nonNumeric = count - nums.length;
    const probName = has(tokens, PROB_RE);
    const strongProb = has(tokens, STRONG_PROB_RE);
    const pctName = has(tokens, /^(pct|percent|percentage)$/);
    const moneyName = has(tokens, MONEY_RE);
    // Per-value scale rule (§2.3): one stray "70" in a 0–1 column must not change the column's role.
    const mix = { fractions: 0, percents: 0, invalid: 0 };
    for (const v of nums) {
      if (v >= 0 && v <= 1) mix.fractions++;
      else if (v > 1 && v <= 100) mix.percents++;
      else mix.invalid++;
    }
    const nn = nums.length;
    const binary = nn > 0 && nums.every((v) => v === 0 || v === 1) && new Set(nums).size <= 2;
    const outcomeNum = binary && !strongProb && (probName || has(tokens, OUTCOME_NAME_RE));
    const fracOk = nn > 0 && mix.fractions / nn >= THRESHOLD;
    const pctOk = nn > 0 && mix.percents / nn >= THRESHOLD && (strongProb || pctName);
    const probLike = probName && !outcomeNum && (fracOk || pctOk);
    if (probName && !outcomeNum) scaleMix = mix;
    if (probLike) type = "probability";
    else if (fmt?.currency || (moneyName && !fmt?.percent)) type = "currency";
    else if (fmt?.percent || (pctName && numeric.min >= 0 && numeric.max <= 100)) type = "percent";
    else type = "number";

    if (probLike) add("probability");
    if (outcomeNum) add("outcome");
    if (has(tokens, LOW_RE)) add("low");
    if (has(tokens, MODE_RE) || (tokens.includes("most") && tokens.includes("likely"))) add("mode");
    if (has(tokens, HIGH_RE)) add("high");
    if (type === "currency" && !roles.includes("probability")) add("amount");
    if (has(tokens, ACTUAL_RE)) add("actual");
    if (has(tokens, DURATION_RE)) add("duration");
    if (has(tokens, QUANTITY_RE) && !roles.includes("amount")) add("quantity");
    const intRange = Number.isInteger(numeric.min) && Number.isInteger(numeric.max);
    if (has(tokens, PERIOD_RE) && !roles.includes("duration") && intRange) add("period");

    discrete =
      type === "number" && !roles.includes("amount") && nums.every((v) => Number.isInteger(v)) && new Set(nums).size <= 30;
    if (type !== "probability" && !roles.includes("period") && !roles.includes("outcome"))
      robustOutliers = scanOutliers(nums).flags.length;
    unit =
      type === "currency" ? "currency" : type === "percent" || type === "probability" ? "percent"
      : roles.includes("duration") ? "days" : roles.includes("quantity") ? "units" : "number";
    if (roles.includes("period") && intRange && numeric.min >= 1900 && numeric.max <= 2100 && new Set(nums).size === nn) {
      const g = detectGrain(nums.map((y) => dateOrdinal({ y, m: 1, d: 1, grain: "day" })));
      granularity = g.granularity;
      regular = g.regular;
      calendar = true;
    } else if (roles.includes("period") && intRange && nums.length >= 3 && new Set(nums).size === nums.length) {
      // Period index (1, 2, 3 …): evenly spaced, no calendar grain (contract §7).
      const s = [...nums].sort((a, b) => a - b);
      granularity = "irregular";
      regular = s.every((x, i) => i === 0 || x - s[i - 1] === s[1] - s[0]);
      calendar = false;
    }
  } else {
    const strings = values.map(String);
    const dateCount = strings.filter(looksLikeDate).length;
    if (count > 0 && dateCount / count >= THRESHOLD) {
      type = "date";
      add("period");
      const ords = strings.map((x) => parseDateParts(x)).filter((p) => p !== null).map((p) => dateOrdinal(p));
      if (ords.length >= 3) {
        const g = detectGrain(ords);
        granularity = g.granularity;
        regular = g.regular;
      }
      calendar = true;
    } else if (count > 0 && distinct === count && count > 3) {
      type = "id";
    } else if (distinct <= Math.max(12, Math.ceil(0.05 * count))) {
      type = "category";
    } else {
      type = "text";
    }
    if (type !== "date") {
      const lower = [...distinctSet].map((x) => x.trim().toLowerCase());
      const outcomeCat =
        (type === "category" || type === "text") &&
        distinct >= 2 &&
        distinct <= 3 &&
        (lower.every((x) => OUTCOME_VOCAB.has(x)) ||
          (lower.every((x) => OUTCOME_VOCAB.has(x) || OUTCOME_WEAK_VOCAB.has(x)) && has(tokens, OUTCOME_NAME_RE)));
      if (outcomeCat) add("outcome");
      else if (type === "category" && distinct >= 2 && (count / distinct >= 3 || (has(tokens, GROUP_RE) && count / distinct >= 2))) add("group");
      if (type === "id" || has(tokens, LABEL_RE)) add("label");
      if (has(tokens, PERIOD_RE)) add("period");
    }
  }

  let topValues: ColumnProfile["topValues"];
  if (!isNumeric) {
    const counts = new Map<string, number>();
    for (const v of values) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
    topValues = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 10)
      .map(([value, c]) => ({ value, count: c }));
  }

  const prof: ColumnProfile = { name: col, type, count, missing, distinct, numeric, topValues, roles, sample, discrete: false };
  if (isNumeric) {
    prof.discrete = discrete;
    prof.nonNumeric = nonNumeric;
    if (robustOutliers !== undefined) prof.robustOutliers = robustOutliers;
    if (scaleMix) prof.scaleMix = scaleMix;
    prof.unit = unit;
  } else {
    prof.discrete = false;
  }
  if (granularity) prof.granularity = granularity;
  if (regular !== undefined) prof.regular = regular;
  if (calendar !== undefined) prof.calendar = calendar;
  return prof;
}

/** Profile every column of a dataset (same order as ds.columns). */
export function profileDataset(ds: Dataset): ColumnProfile[] {
  const profiles = ds.columns.map((c) => profileColumn(ds, c));
  // ensure some column names the rows: fall back to the first non-numeric, non-date column
  if (!profiles.some((p) => p.roles.includes("label"))) {
    const first = profiles.find((p) => p.type === "id" || p.type === "text" || p.type === "category");
    if (first) first.roles.push("label");
  }
  applySeriesOutliers(ds, profiles);
  return profiles;
}

/**
 * For a dated series (a unique, complete date column, >= 8 points) outliers are judged on the residuals after
 * trend and seasonality, exactly as `prepare` does, so growth is not an outlier and the counts agree.
 */
function applySeriesOutliers(ds: Dataset, profiles: ColumnProfile[]): void {
  const t = profiles.find((p) => p.type === "date" && p.count === ds.rows.length && p.distinct === p.count && p.count >= 8);
  if (!t) return;
  const key = (v: CellValue | undefined): number => {
    if (typeof v === "number") return v;
    const d = parseDateParts(v);
    if (d) return dateOrdinal(d);
    const n = parseNumber(v);
    return n ?? NaN;
  };
  const pts = ds.rows.map((r, i) => ({ i, k: key(r[t.name]) })).filter((x) => Number.isFinite(x.k));
  if (pts.length < 3 || new Set(pts.map((x) => x.k)).size !== pts.length) return;
  const order = pts.sort((a, b) => a.k - b.k).map((x) => x.i);
  const period = t.granularity ? SEASON[t.granularity] : undefined;
  for (const p of profiles) {
    if (p.robustOutliers === undefined || p === t) continue;
    const y = order.map((i) => {
      const v = ds.rows[i][p.name];
      if (isMissing(v)) return null;
      const n = typeof v === "number" ? v : parseNumber(v);
      return n !== null && Number.isFinite(n) ? n : null;
    });
    const { residuals } = fitSeries(y, period);
    p.robustOutliers = scanOutliers(residuals.filter((r): r is number => r !== null)).flags.length;
  }
}

/**
 * Starting settings for "Your columns": role = best guess, unit = inferred, include off for id/text columns
 * (except the one column that names the rows, so the proposer keeps its label).
 */
export function defaultColumnSettings(profiles: ColumnProfile[]): ColumnSetting[] {
  const labelName = profiles.find((p) => p.roles.includes("label") && (p.type === "id" || p.type === "text" || p.type === "category"))?.name;
  return profiles.map((p) => ({
    name: p.name,
    role: p.roles[0],
    unit: p.unit,
    include: !(p.type === "id" || p.type === "text") || p.name === labelName,
  }));
}

/**
 * Apply the user's column settings: excluded columns are removed, the chosen role moves to the front of `roles`
 * (other hints stay behind it), `unit` is set. A setting with no role leaves the roles untouched.
 * Profiles without a setting pass through unchanged. Input is not mutated.
 */
export function applyColumnSettings(profiles: ColumnProfile[], settings: ColumnSetting[]): ColumnProfile[] {
  const by = new Map(settings.map((s) => [s.name, s]));
  const out: ColumnProfile[] = [];
  for (const p of profiles) {
    const s = by.get(p.name);
    if (!s) {
      out.push(p);
      continue;
    }
    if (!s.include) continue;
    const roles = s.role ? [s.role, ...p.roles.filter((r) => r !== s.role)] : [...p.roles];
    out.push({ ...p, roles, unit: s.unit ?? p.unit });
  }
  return out;
}
