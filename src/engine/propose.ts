/**
 * Heuristic (offline) proposer, contract v2: question + prepared dataset + profiles (+ DataContext, PrepReport) →
 * Proposal { spec, fits, prep, checks, notesUsed, hints }.
 *
 * The judgement calls are a `ProposalChoice` (the same shape Claude returns). `buildProposalFromChoice` turns any
 * choice into a full spec with the v2 machinery, so both engines share it:
 *   fitInput per input (→ FitReport, round) · parseHorizon / windows ("this quarter", "by March") · analyzeSeries for
 *   period projections (TimeSeriesSettings) · estimateDependence (residual correlation) · V2_DEFAULTS (ρ, P5/P95
 *   bounds, amount CV) · resolveHints (notes, chips, Claude) · compound kind for lead-time demand · unit hints.
 * Every default, hint and prep action that matters is written into `assumptions`.
 *
 * Owner: ai-model-proposer. Never imports src/data (the caller passes the prepared dataset and its PrepReport).
 * The matchup paths (heuristic two-team model, and the college-football rating model in ./sports owned by
 * sports-analytics-modeler) are kept exactly as in v1.
 */
import { SPEC_VERSION } from "./types";
import type {
  BoundsMeaning,
  CellValue,
  ColumnProfile,
  CompoundModel,
  ContextHint,
  DataContext,
  Dataset,
  Dependence,
  Distribution,
  FitFamily,
  FitReport,
  Granularity,
  HintEntry,
  ModelSpec,
  NumericStats,
  PrepOptions,
  PrepReport,
  Proposal,
  RowsModel,
  SeriesSummary,
  TemplateId,
  TimeSeriesSettings,
  Truncate,
  Unit,
  VariableInput,
  VariablesModel,
} from "./types";
import { CHOICE_DISTRIBUTIONS, defaultParameters, INPUT_ID_RE, MAX_STRENGTH, type ChoiceHint, type ProposalChoice } from "./spec";
import { cfbChoice, cfbModelForChoice, readCfbMeta } from "./sports/specs";
import { fitInput, suggestRange } from "./fit";
import { analyzeSeries, flowOrStock, parseHorizon, type SeriesFit } from "./timeseries";
import { estimateDependence } from "./dependence";
import { formatPeriod, hintEntry, resolveHints, resolveWindow, timeKey } from "./hints";
import { defaultPrep, defaultTimePrefs, V2_DEFAULTS } from "./migrate";
import { critique } from "./critic";
// The one shared window test (also used by prepare); a pure leaf module with no data-layer dependencies.
import { inWindow } from "../data/dates";

export const DEFAULT_TRIALS = V2_DEFAULTS.trials;
export const DEFAULT_SEED = 42;

type Period = Exclude<Granularity, "irregular">;

// ---------- Question parsing ----------

export interface ParsedQuestion {
  target?: number;
  direction?: "above" | "below";
  /** "next 12 months" → 12; a bare "next month" → 1. */
  horizon?: number;
  /** The period word of the horizon or window ("month"), also without a number ("this quarter"). */
  periodWord?: string;
  /** A calendar window named in the question, resolved against asOf ("this quarter" → end 2026-12-31). */
  window?: { start?: string; end: string; phrase: string };
  /** "stock" when the question asks for a value at a point in time ("at the end of", "closing balance"). */
  aggregateKind?: "flow" | "stock";
  mentioned: string[];
}

const PERIOD_WORDS: Record<string, string> = {
  day: "day",
  days: "day",
  week: "week",
  weeks: "week",
  month: "month",
  months: "month",
  quarter: "quarter",
  quarters: "quarter",
  year: "year",
  years: "year",
};

const ABOVE_RE =
  /\b(more than|greater than|higher than|exceeds?|exceeding|exceeded|above|over|at least|beats?|beating|hits?|hitting|tops?|surpass(?:es)?|reach(?:es)?|or more)\b/g;
const BELOW_RE =
  /\b(within|under|below|less than|fewer than|lower than|at most|no more than|not more than|or less|or fewer)\b/g;
const HORIZON_CUE_RE = /\b(next|coming|following|for|in|across|during|over the)\s*(?:the\s*)?$/;

const STOPWORDS = new Set(
  "the a an and or of to in on at by for with from what whats what's how is are was were be will would could should can we our us my i you your it its this that these those than then more less over under above below within chance likely likelihood risk probability odds percent next total do does did have has had get make makes made if any much many".split(
    " ",
  ),
);

interface NumberMatch {
  value: number;
  index: number;
  end: number;
  unitWord?: string;
  strong: boolean; // currency sign, thousands separator or k/m suffix
  percent: boolean;
}

function findNumbers(q: string): NumberMatch[] {
  const re =
    /(\$|£|€)?\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s?(k|m|mm|bn|b|thousand|million|billion)?\b\s?(%|percent\b|[a-z]+)?/g;
  const out: NumberMatch[] = [];
  for (const m of q.matchAll(re)) {
    const raw = m[2];
    let value = Number(raw.replace(/,/g, ""));
    const suffix = m[3];
    const mult =
      suffix === "k" || suffix === "thousand"
        ? 1e3
        : suffix === "m" || suffix === "mm" || suffix === "million"
          ? 1e6
          : suffix === "b" || suffix === "bn" || suffix === "billion"
            ? 1e9
            : 1;
    value *= mult;
    const word = m[4];
    const percent = word === "%" || word === "percent";
    const strong = Boolean(m[1]) || raw.includes(",") || mult !== 1;
    // Ignore labels like "week 12" / "game 3".
    if (!strong && /\b(week|wk|game|round|season)\s?$/.test(q.slice(Math.max(0, (m.index ?? 0) - 8), (m.index ?? 0) + (m[0].length - m[0].trimStart().length)))) continue;
    // Ignore bare years like 2026.
    if (!strong && !percent && /^(19|20)\d\d$/.test(raw) && !(word && PERIOD_WORDS[word])) continue;
    const index = (m.index ?? 0) + (m[0].length - m[0].trimStart().length);
    out.push({ value, index, end: (m.index ?? 0) + m[0].length, unitWord: word, strong, percent });
  }
  return out;
}

/** Direction phrase ending closest to (before) `pos`; longer phrase wins on ties ("no more than" over "more than"). */
function directionBefore(q: string, pos: number, window = 40): "above" | "below" | undefined {
  const start = Math.max(0, pos - window);
  const slice = q.slice(start, pos);
  let best: { end: number; len: number; dir: "above" | "below" } | undefined;
  for (const [re, dir] of [
    [ABOVE_RE, "above"],
    [BELOW_RE, "below"],
  ] as const) {
    for (const m of slice.matchAll(re)) {
      const end = (m.index ?? 0) + m[0].length;
      const len = m[0].length;
      if (!best || end > best.end || (end === best.end && len > best.len)) best = { end, len, dir };
    }
  }
  return best?.dir;
}

function directionAnywhere(q: string): "above" | "below" | undefined {
  return directionBefore(q, q.length, q.length);
}

function directionAfter(q: string, pos: number): "above" | "below" | undefined {
  const tail = q.slice(pos, pos + 20);
  if (/^\s*(or more|or higher|plus|\+)/.test(tail)) return "above";
  if (/^\s*(or less|or fewer|or lower)/.test(tail)) return "below";
  return undefined;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function parseQuestion(q: string, opts: { asOf?: string } = {}): ParsedQuestion {
  const text = q.toLowerCase().replace(/[’']/g, "'");
  const nums = findNumbers(text);
  const result: ParsedQuestion = { mentioned: [] };

  const targets: NumberMatch[] = [];
  for (const n of nums) {
    const period = n.unitWord ? PERIOD_WORDS[n.unitWord] : undefined;
    if (period && !n.strong && result.horizon === undefined) {
      const before = text.slice(Math.max(0, n.index - 25), n.index);
      const dirBefore = directionBefore(text, n.index, 16);
      const cue = HORIZON_CUE_RE.test(before);
      // "next 12 months" → horizon; "within 120 days" → target; bare "12 months" (no direction) → horizon,
      // except days, which are usually a duration target.
      const isHorizon = cue ? !(dirBefore && /within|under|less than|at most|no more than/.test(before)) : !dirBefore && period !== "day";
      if (isHorizon) {
        result.horizon = Math.max(1, Math.round(n.value));
        result.periodWord = period;
        continue;
      }
    }
    targets.push(n);
  }
  // A bare period word: "next month" → 1 month (audit PP-4); "this quarter" → the period word only.
  if (result.horizon === undefined) {
    const m = /\b(next|coming|following|upcoming|this|current)\s+(day|week|month|quarter|year)\b/.exec(text);
    if (m) {
      result.periodWord = m[2];
      if (!/^(this|current)$/.test(m[1])) result.horizon = 1;
    }
  }
  const pick = targets.find((t) => t.strong) ?? targets.find((t) => !t.percent) ?? targets[0];
  if (pick) {
    result.target = pick.percent ? pick.value / 100 : pick.value;
    result.direction = directionBefore(text, pick.index) ?? directionAfter(text, pick.end) ?? directionAnywhere(text);
  } else {
    result.direction = directionAnywhere(text);
  }
  if (result.direction === undefined) delete result.direction;

  const w = resolveWindow(q, opts.asOf ?? today());
  if (w) result.window = w;
  // "at the end of March", "closing balance": a level at a point in time. "by March" alone stays a flow (contract §7.3).
  if (/\b(at the end of|end[- ]of[- ](?:the[- ])?(?:month|quarter|year) (?:value|balance|level)|closing (?:balance|level|value)|ending (?:balance|level|value))\b/.test(text))
    result.aggregateKind = "stock";

  const seen = new Set<string>();
  for (const tok of text.split(/[^a-z0-9_]+/)) {
    if (tok.length < 3 || STOPWORDS.has(tok) || /^\d/.test(tok) || seen.has(tok)) continue;
    seen.add(tok);
    result.mentioned.push(tok);
  }
  return result;
}

// ---------- Small helpers ----------

function toNum(v: CellValue | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const s = v.replace(/[$£€¥,%\s]/g, "");
    if (s === "") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function numbersOf(ds: Dataset, column: string): number[] {
  const out: number[] = [];
  for (const r of ds.rows) {
    const v = toNum(r[column]);
    if (v !== null) out.push(v);
  }
  return out;
}

/** Round up to a "nice" number: 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10^k. */
export function niceCeil(x: number): number {
  if (!(x > 0)) return 0;
  const mag = 10 ** Math.floor(Math.log10(x));
  for (const s of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (s * mag >= x - 1e-12 * mag) return s * mag;
  return 10 * mag;
}

function round(x: number, sig = 4): number {
  if (x === 0 || !Number.isFinite(x)) return x;
  return Number(x.toPrecision(sig));
}

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function fmtNum(x: number): string {
  if (Math.abs(x) >= 1000) return fmtInt(x);
  return String(Number(x.toPrecision(3)));
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function toInputId(name: string): string {
  let id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!id || !/^[a-z_]/.test(id)) id = `x_${id}`;
  if (["min", "max", "abs"].includes(id)) id = `${id}_value`;
  return id;
}

/** Unit inferred from the profile alone (below the user's setting and a unit hint). */
function inferredUnit(p: ColumnProfile | undefined): Unit {
  if (!p) return "number";
  if (p.unit) return p.unit;
  if (p.type === "currency") return "currency";
  if (p.type === "percent") return "percent";
  if (p.roles.includes("duration")) return "days";
  if (p.roles.includes("quantity")) return "units";
  if (p.roles.includes("amount")) return "currency";
  return "number";
}

function humanize(col: string): string {
  return col.replace(/[_-]+/g, " ").trim();
}

function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);
}

function tokenMatches(a: string, b: string): boolean {
  if (a === b) return true;
  const stem = (s: string) => s.replace(/(ies|es|s)$/, "");
  return stem(a) === stem(b) || (a.length >= 4 && b.startsWith(a)) || (b.length >= 4 && a.startsWith(b));
}

function mentionScore(p: ColumnProfile, mentioned: string[]): number {
  let score = 0;
  for (const t of nameTokens(p.name)) if (mentioned.some((m) => tokenMatches(m, t))) score++;
  return score;
}

function preferMentioned(cands: ColumnProfile[], mentioned: string[]): ColumnProfile | undefined {
  let best: ColumnProfile | undefined;
  let bestScore = 0;
  for (const c of cands) {
    const s = mentionScore(c, mentioned);
    if (s > bestScore) {
      best = c;
      bestScore = s;
    }
  }
  return best ?? cands[0];
}

export function defaultRange(stats: NumericStats): { min: number; max: number } {
  const lo = stats.min < 0 ? -niceCeil(-stats.min * 2) : 0;
  let hi = niceCeil(Math.max(stats.max * 2, stats.mean + 4 * stats.sd, 0));
  if (!(hi > lo)) hi = lo + niceCeil(Math.max(1, Math.abs(lo)));
  return { min: lo, max: hi };
}

// ---------- Dates ----------

function parseIso(s: string): { y: number; m0: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(s);
  return m ? { y: +m[1], m0: +m[2] - 1, d: m[3] ? +m[3] : 1 } : null;
}

/** Periods of grain g after `last` (the last period in the data) up to and including the period holding `end`. */
function periodsUntil(last: string, end: string, g: Period): number {
  const a = parseIso(last);
  const b = parseIso(end);
  if (!a || !b) return 0;
  switch (g) {
    case "year":
      return b.y - a.y;
    case "quarter":
      return b.y * 4 + Math.floor(b.m0 / 3) - (a.y * 4 + Math.floor(a.m0 / 3));
    case "month":
      return b.y * 12 + b.m0 - (a.y * 12 + a.m0);
    default: {
      const days = Math.round((Date.UTC(b.y, b.m0, b.d) - Date.UTC(a.y, a.m0, a.d)) / 86_400_000);
      return g === "week" ? Math.ceil(days / 7) : days;
    }
  }
}

// ---------- Builders (shared with the Netlify function) ----------

export class ProposalBuildError extends Error {}

export interface BuildOptions {
  question?: string;
  /** The user's Data-step context (notes' hints, column settings, prep, time preferences, asOf). */
  context?: DataContext;
  /** The PrepReport of the prepared dataset (copied to the Proposal; the critic reads it). */
  prep?: PrepReport;
  /** Spec-aware prep for the proposal's checks (see `SpecPrep`). Without it the checks read `prep`. */
  specPrep?: SpecPrep;
}

/**
 * The orchestrator's spec-aware prep: `prepareForSpec(raw, migrateSpec(spec))`, i.e. prepare with the spec's
 * `use` (prepUseOf). It knows which columns a rows model requires, so a dropped row carries its expected-value impact
 * and the proposal's C-03 can say what it's worth, exactly as the worker's assess step will. Injected because pure
 * engine modules never call prepare. `profiles` (with the user's column settings) defaults to the proposal's.
 */
export type SpecPrep = (spec: ModelSpec) => { dataset: Dataset; report: PrepReport; profiles?: ColumnProfile[] };

export interface BuiltProposal {
  spec: ModelSpec;
  fits: FitReport[];
  hints: HintEntry[];
  notesUsed: string[];
  prep: PrepReport;
  checks: Proposal["checks"];
}

/** Per-build state: the parsed question, resolved hints and which hints were used. */
interface Build {
  question: string;
  q: ParsedQuestion;
  asOf: string;
  dataset: Dataset;
  profiles: ColumnProfile[];
  ctx: DataContext;
  prep: PrepReport;
  specPrep?: SpecPrep;
  hints: HintEntry[];
  live: HintEntry[];
  used: Set<string>;
  /** Used hints whose effect an assumption line already explains (their own text isn't repeated). */
  explained: Set<string>;
  skipped: Map<string, string>;
}

const PREP_HINTS = new Set<ContextHint["kind"]>(["exclude", "adjust", "outliers", "asOf"]);
/** Prep hints that change the data the model learns from: a one-off taken off or left out is stated in `assumptions` (KAT-11). */
const ONE_OFF_HINTS = new Set<ContextHint["kind"]>(["exclude", "adjust"]);

function emptyPrep(ds: Dataset, profiles: ColumnProfile[]): PrepReport {
  return {
    rowsIn: ds.rows.length,
    rowsUsed: ds.rows.length,
    excluded: [],
    changed: [],
    outliers: [],
    duplicates: [],
    discrete: profiles.filter((p) => p.discrete).map((p) => p.name),
  };
}

function choiceHintEntries(choice: ProposalChoice, evidenceText: string): HintEntry[] {
  const hay = evidenceText.toLowerCase().replace(/\s+/g, " ");
  const out: HintEntry[] = [];
  for (const h of choice.hints ?? []) {
    const ev = h.evidence?.trim();
    if (!ev || !hay.includes(ev.toLowerCase().replace(/\s+/g, " "))) continue; // Claude must quote the user
    const { text, evidence, ...rest } = h as ChoiceHint;
    const core: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rest)) if (v !== null && v !== undefined) core[k] = v;
    if (core.kind === "exclude" || core.kind === "adjust") {
      const w = core.where as { value: unknown };
      if (Array.isArray(w.value)) {
        if (w.value.length !== 2) continue;
        w.value = [w.value[0], w.value[1]];
      }
    }
    out.push(hintEntry(core as unknown as ContextHint, text, "claude", { evidence }));
  }
  return out;
}

function makeBuild(choice: ProposalChoice | null, dataset: Dataset, profiles: ColumnProfile[], opts: BuildOptions): Build {
  const question = opts.question ?? "";
  const ctx0: DataContext = opts.context ?? { notes: "", hints: [], columns: [], prep: defaultPrep(), time: defaultTimePrefs() };
  const claude = choice ? choiceHintEntries(choice, `${ctx0.notes ?? ""}\n${question}`) : [];
  const known = new Set(ctx0.hints.map((h) => h.id));
  const ctx: DataContext = { ...ctx0, hints: [...ctx0.hints, ...claude.filter((h) => !known.has(h.id))] };
  const hints = resolveHints(ctx.hints, dataset, profiles);
  const live = hints.filter((h) => !h.dismissed && h.applied !== false);
  const asOfHint = live.find((h) => h.kind === "asOf") as Extract<HintEntry, { kind: "asOf" }> | undefined;
  const asOf = asOfHint?.date ?? ctx.asOf ?? today();
  const b: Build = {
    question,
    q: parseQuestion(question, { asOf }),
    asOf,
    dataset,
    profiles,
    ctx,
    prep: opts.prep ?? emptyPrep(dataset, profiles),
    ...(opts.specPrep ? { specPrep: opts.specPrep } : {}),
    hints,
    live,
    used: new Set(),
    explained: new Set(),
    skipped: new Map(),
  };
  if (asOfHint) b.used.add(asOfHint.id);
  return b;
}

type HintOf<K extends ContextHint["kind"]> = Extract<HintEntry, { kind: K }>;
function hintsOf<K extends ContextHint["kind"]>(b: Build, kind: K): HintOf<K>[] {
  return b.live.filter((h): h is HintOf<K> => h.kind === kind);
}
const use = (b: Build, h: HintEntry | undefined, explained = false) => {
  if (h) b.used.add(h.id);
  if (h && explained) b.explained.add(h.id);
};
const skip = (b: Build, h: HintEntry, note: string) => {
  if (!b.used.has(h.id)) b.skipped.set(h.id, note);
};

function profileOf(profiles: ColumnProfile[], name: string | null | undefined, field: string, numeric = true): ColumnProfile | undefined {
  if (name === null || name === undefined || name === "") return undefined;
  const p = profiles.find((x) => x.name === name);
  if (!p) throw new ProposalBuildError(`${field}: column "${name}" is not in the data.`);
  if (numeric && !p.numeric) throw new ProposalBuildError(`${field}: column "${name}" has no numbers.`);
  return p;
}

/** The user's ColumnSetting.unit > a unit hint (column, then "all amount-like") > the profile's inferred unit. */
function unitOf(b: Build, p: ColumnProfile | undefined): { unit: Unit; symbol?: string } {
  if (!p) return { unit: "number" };
  const setting = b.ctx.columns.find((c) => c.name === p.name);
  const units = hintsOf(b, "unit");
  const forCol = units.find((h) => h.column === p.name);
  const inferred = inferredUnit(p);
  const generic = units.find(
    (h) =>
      h.column === undefined &&
      ((h.unit === "currency" && (inferred === "currency" || p.roles.includes("amount"))) ||
        (h.unit === "days" && (inferred === "days" || p.roles.includes("duration"))) ||
        (h.unit === "units" && (inferred === "units" || p.roles.includes("quantity")))),
  );
  const hint = forCol ?? generic;
  const unit = setting?.unit ?? hint?.unit ?? inferred;
  if (hint && (!setting?.unit || setting.unit === hint.unit)) use(b, hint);
  const symbol = unit === "currency" ? (setting?.currencySymbol ?? (hint?.unit === "currency" ? hint.currencySymbol : undefined)) : undefined;
  return symbol ? { unit, symbol } : { unit };
}

function timeProfileOf(b: Build): ColumnProfile | undefined {
  const pref = b.ctx.time?.timeColumn;
  if (pref === null) return undefined;
  if (pref) return b.profiles.find((p) => p.name === pref);
  return b.profiles.find((p) => p.type === "date") ?? b.profiles.find((p) => p.roles.includes("period") && p.numeric !== undefined);
}

function grainOf(b: Build, tp: ColumnProfile | undefined): { g: Period; assumed: boolean } {
  const pref = b.ctx.time?.granularity;
  if (pref && pref !== "auto" && pref !== "irregular") return { g: pref, assumed: false };
  if (tp?.granularity && tp.granularity !== "irregular") return { g: tp.granularity, assumed: false };
  if (b.prep.granularity && b.prep.granularity !== "irregular" && (!tp || b.prep.timeColumn === tp.name)) return { g: b.prep.granularity, assumed: false };
  const rm = hintsOf(b, "rowMeaning").find((h) => h.is === "period" && h.period);
  if (rm?.period) {
    use(b, rm);
    return { g: rm.period, assumed: false };
  }
  return { g: "month", assumed: true };
}

function lastPeriod(b: Build, col: string): string | null {
  let last: string | null = null;
  for (const r of b.dataset.rows) {
    const k = timeKey(r[col] ?? null);
    if (k && (last === null || k > last)) last = k;
  }
  return last;
}

function windowOf(b: Build, chosen?: ProposalChoice["window"]): { start?: string; end: string; phrase: string; hint?: HintEntry } | undefined {
  if (chosen?.end) {
    const w = chosen;
    return { ...(w.start ? { start: w.start } : {}), end: w.end, phrase: `${w.start ? `${formatPeriod(w.start)} to ` : "up to "}${formatPeriod(w.end)}` };
  }
  const hint = hintsOf(b, "window")[0];
  if (b.q.window) {
    if (hint) skip(b, hint, "Your question names its own time window, so we used that.");
    return b.q.window;
  }
  if (hint) return { ...(hint.start ? { start: hint.start } : {}), end: hint.end, phrase: hint.text.replace(/\.$/, "").toLowerCase(), hint };
  return undefined;
}

/** Horizon in periods of g: the question's horizon, else periods to the window end ("by March"), else one cycle. */
function horizonOf(b: Build, g: Period, calendarCol: string | undefined, chosen?: ProposalChoice["window"]): { horizon: number; why?: string } {
  const hp = parseHorizon(b.question, g);
  if (hp.source === "question") return { horizon: hp.periods };
  const w = windowOf(b, chosen);
  if (w && calendarCol) {
    const last = lastPeriod(b, calendarCol);
    if (last) {
      const n = periodsUntil(last, w.end, g);
      if (n >= 1) {
        if ("hint" in w) use(b, w.hint);
        return {
          horizon: n,
          why: `You asked about "${w.phrase}"; your data ends in ${formatPeriod(last.slice(0, g === "day" || g === "week" ? 10 : 7))}, so we add up every ${g} from then until ${formatPeriod(w.end)} (${plural(n, g)}).`,
        };
      }
    }
  }
  const cycle = g === "day" ? "week" : "year";
  return { horizon: hp.periods, why: `You didn't say how far ahead, so we used ${plural(hp.periods, g)} (one ${cycle}). Change the horizon if you meant something else.` };
}

/** Does the projected quantity behave like a level (stock → value at the end) rather than a flow (→ total)? */
function isStock(b: Build, columns: string[], kind?: ProposalChoice["aggregateKind"]): { stock: boolean; hint?: HintEntry } {
  for (const c of columns) {
    const h = hintsOf(b, "meaning").find((x) => (x.value === "stock" || x.value === "flow") && (x.column === c || x.column === undefined));
    if (h) return { stock: h.value === "stock", hint: h };
  }
  if (kind) return { stock: kind === "stock" };
  if (b.q.aggregateKind) return { stock: b.q.aggregateKind === "stock" };
  return { stock: columns.length === 1 && flowOrStock(columns[0], "") === "stock" };
}

const FAMILY: Record<(typeof CHOICE_DISTRIBUTIONS)[number], "auto" | FitFamily> = {
  auto: "auto",
  normal: "normal",
  lognormal: "lognormal",
  gamma: "gamma",
  pert: "pert",
  triangular: "triangular",
  uniform: "uniform",
  empirical: "empirical",
  "empirical-smoothed": "empirical-smooth",
};

function fallbackDist(values: number[]): Distribution {
  if (values.length === 0) return { type: "constant", value: 0 };
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return lo === hi ? { type: "constant", value: lo } : { type: "uniform", min: lo, max: hi };
}

const SHAPE_WORDS: Record<string, string> = {
  normal: "a normal curve",
  lognormal: "a right-skewed curve (lognormal)",
  gamma: "a right-skewed curve (gamma)",
  pert: "a low–likely–high shape (PERT)",
  triangular: "a low–likely–high shape (triangular)",
  uniform: "a flat range",
};

function fitLine(f: FitReport, col: string, values: number[]): string {
  const d = f.dist;
  if (!d) return `${col} has too few values to learn a shape from, so we used its observed range; enter a low, likely and high value if you can.`;
  if (d.type === "constant") return `${col} is always ${fmtNum(d.value)}, so it's fixed.`;
  if (d.type === "empirical")
    return d.discrete
      ? `${col} is replayed from your ${f.n} values (whole numbers from ${fmtNum(Math.min(...values))} to ${fmtNum(Math.max(...values))}).`
      : `${col} is replayed from your ${f.n} values${d.smooth ? ", smoothed a little so it can go slightly beyond them" : ""}.`;
  if (d.type === "studentT") return `${col} has only ${f.n} values, so we used a wider range around their average to allow for how little we know.`;
  const rough = f.gof.verdict === "poor" ? " (a rough fit)" : "";
  const rounded = f.round ? ", rounded to whole numbers" : "";
  const pu = f.paramUncertainty && f.n < 30 ? ` With only ${f.n} values, we also allow for uncertainty in its average.` : "";
  return `${col} follows ${SHAPE_WORDS[d.type] ?? "a fitted curve"} fitted to your ${f.n} values${rough}${rounded}.${pu}`;
}

/** Fit one input with fitInput; returns the VariableInput and its FitReport. */
function fitColumn(
  b: Build,
  id: string,
  label: string,
  p: ColumnProfile,
  pref: (typeof CHOICE_DISTRIBUTIONS)[number] = "auto",
  extra: Partial<VariableInput> = {},
): { input: VariableInput; fit: FitReport; line: string } {
  const values = numbersOf(b.dataset, p.name);
  const bh = hintsOf(b, "bounds").filter((h) => h.column === p.name || h.column === undefined);
  let bounds: Truncate | undefined;
  for (const h of bh) {
    bounds = { ...(bounds ?? {}), ...(h.min !== undefined ? { lower: h.min } : {}), ...(h.max !== undefined ? { upper: h.max } : {}) };
    use(b, h);
  }
  const discrete = p.discrete ?? (b.prep.discrete.includes(p.name) || undefined);
  const family = FAMILY[pref] ?? "auto";
  const fit = fitInput(values, {
    id,
    label,
    column: p.name,
    ...(discrete !== undefined ? { discrete } : {}),
    ...(bounds?.lower !== undefined && bounds.lower >= 0 ? { nonNegative: true } : {}),
    family,
    paramUncertainty: V2_DEFAULTS.paramUncertainty,
    ...(bounds ? { bounds } : {}),
    seed: 1,
  });
  const dist = fit.dist ?? fallbackDist(values);
  const isDiscrete = discrete ?? (values.length > 0 && values.every(Number.isInteger) && new Set(values).size <= 30);
  const roundIt = fit.round ?? (isDiscrete && dist.type !== "empirical" && dist.type !== "constant");
  const report: FitReport = roundIt ? { ...fit, round: true } : fit;
  const unit = unitOf(b, p).unit;
  const input: VariableInput = {
    id,
    label,
    column: p.name,
    dist,
    unit,
    fitMode: family === "auto" ? "auto" : family,
    ...(roundIt ? { round: true } : {}),
    range: suggestRange(values),
    ...extra,
  };
  return { input, fit: report, line: fitLine(report, p.name, values) };
}

function seriesSummary(f: SeriesFit): SeriesSummary {
  return {
    trend: f.trend,
    slopePerPeriod: f.slopePerPeriod,
    ...(f.tStat !== undefined ? { tStat: f.tStat } : {}),
    seasonality: f.seasonality,
    ...(f.seasonalFactors ? { seasonalFactors: f.seasonalFactors } : {}),
    ...(f.seasonalP !== undefined ? { seasonalP: f.seasonalP } : {}),
    ...(f.ar1 !== undefined ? { ar1: f.ar1 } : {}),
    n: f.n,
    reason: f.reason,
  };
}

function strengthOf(s: "low" | "medium" | "high" | number): number {
  if (typeof s === "number") return Math.min(MAX_STRENGTH, Math.max(0, s));
  return V2_DEFAULTS.correlationPresets[s];
}

/** The knob the rows-model dependence lines point to (spec.ts strengthKnob). */
const STRENGTH_KNOB = '"How strongly they move together"';

/**
 * The plain assumption line for one projected series. The statistician's `sf.reason` carries p-values and the lag-1
 * correlation; those stay in the fit details (FitReport.series), and the user reads this instead.
 */
function seriesLine(col: string, sf: SeriesFit): string {
  const word = sf.granularity === "irregular" ? "period" : sf.granularity;
  if (sf.n < 3) return `${col}: only ${plural(sf.n, word)} of history, too few to find a pattern, so we project around the average.`;
  const parts: string[] = [];
  if (sf.trend === "loglinear") parts.push(`${col}: ${sf.slopePerPeriod >= 0 ? "up" : "down"} about ${fmtNum(Math.abs(sf.slopePerPeriod) * 100)}% a ${word} in your history, and we carry that forward.`);
  else if (sf.trend === "linear") parts.push(`${col}: ${sf.slopePerPeriod >= 0 ? "up" : "down"} about ${fmtNum(Math.abs(sf.slopePerPeriod))} a ${word} in your history, and we carry that forward.`);
  else parts.push(`${col}: no clear trend in your ${plural(sf.n, word)}, so we project around the average.`);
  const cycle = word === "day" ? "week" : "year";
  if (sf.seasonality) parts.push(`Some ${word}s of the ${cycle} run higher than others, and we repeat that pattern (toned down a little in case some of it is chance).`);
  else if (sf.seasonalP !== undefined) parts.push(`We don't repeat a ${cycle}ly pattern: it isn't clear enough in your history.`);
  if (sf.ar1 !== undefined) parts.push(`${cap(word)}s run in streaks, so the next few ${word}s follow the latest one.`);
  return parts.join(" ");
}

function linkWord(rho: number): string {
  return rho <= 0 ? "not at all" : rho <= 0.2 ? "a little" : rho <= 0.4 ? "moderately" : "strongly";
}

// ---------- rows ----------

const ROWS_TEMPLATES: TemplateId[] = ["weighted-pipeline", "three-point-rollup", "uncertain-amount-rollup"];

function dateColumnOf(profiles: ColumnProfile[]): ColumnProfile | undefined {
  return profiles.find((p) => p.type === "date" && p.calendar !== false);
}

function countInWindow(ds: Dataset, col: string, w: { start?: string; end: string }): number {
  return ds.rows.filter((r) => inWindow(r[col], w)).length;
}

function boundsMeaningOf(b: Build, chosen?: BoundsMeaning | null): { value: BoundsMeaning; hint?: HintEntry } {
  if (chosen) return { value: chosen };
  const h = hintsOf(b, "meaning").find((x) => x.value === "absolute" || x.value === "p5-p95" || x.value === "p10-p90");
  if (h) return { value: h.value as BoundsMeaning, hint: h };
  return { value: V2_DEFAULTS.boundsMeaning };
}

function rowNounFor(b: Build, template: TemplateId, amountCol?: string): string {
  const rm = hintsOf(b, "rowMeaning").find((h) => h.is === "item" && h.noun);
  if (rm?.noun) {
    use(b, rm);
    return rm.noun;
  }
  const hay = `${b.dataset.name} ${b.dataset.columns.join(" ")} ${amountCol ?? ""}`.toLowerCase();
  if (/deal|opportunit|pipeline/.test(hay)) return "deal";
  if (template === "three-point-rollup" || /task|estimate|project/.test(hay)) return "task";
  if (/risk/.test(hay)) return "risk";
  return "item";
}

function buildRows(b: Build, choice: ProposalChoice, assumptions: string[], fits: FitReport[]): RowsModel {
  const { profiles, dataset } = b;
  const c = choice.columns;
  const label = profileOf(profiles, c.label, "columns.label", false);
  const amount = profileOf(profiles, c.amount, "columns.amount");
  const probability = profileOf(profiles, c.probability, "columns.probability");
  const low = profileOf(profiles, c.low, "columns.low");
  const mode = profileOf(profiles, c.mode, "columns.mode");
  const high = profileOf(profiles, c.high, "columns.high");
  if (choice.template === "weighted-pipeline" && (!amount || !probability))
    throw new ProposalBuildError("weighted-pipeline needs an amount column and a probability column.");
  if (choice.template === "three-point-rollup" && (!low || !mode || !high))
    throw new ProposalBuildError("three-point-rollup needs low, mode and high columns.");
  if (choice.template === "uncertain-amount-rollup" && !amount)
    throw new ProposalBuildError("uncertain-amount-rollup needs an amount column.");
  const threePoint = choice.template === "three-point-rollup";
  const noun = rowNounFor(b, choice.template, amount?.name);
  const nouns = `${noun}s`;
  const n = dataset.rows.length;

  // --- dependence (§5.3): template default ρ, a correlate/independent hint, or Claude's choice ---
  const def = V2_DEFAULTS.correlation[choice.template] ?? V2_DEFAULTS.correlationPresets.low;
  let dependence: Dependence = { method: "factor", strength: def, source: "default" };
  let depLine = threePoint
    ? `${cap(nouns)} tend to run over together a little: a bad week for one often hits others. Set ${STRENGTH_KNOB} to 0 to treat every ${noun} as independent.`
    : choice.template === "weighted-pipeline"
      ? `${cap(nouns)} tend to win or lose together a little: a good or bad quarter touches many at once. Set ${STRENGTH_KNOB} to 0 to treat every ${noun} as independent.`
      : `Amounts tend to move together a little, for example with prices. Set ${STRENGTH_KNOB} to 0 to treat every ${noun} as independent.`;
  const indep = hintsOf(b, "independent").find((h) => !h.columns?.length);
  const corr = hintsOf(b, "correlate").find((h) => !h.columns?.length);
  const claudeDep = choice.dependence;
  if (claudeDep && (claudeDep.strength !== null || claudeDep.groupColumn !== null)) {
    const group = claudeDep.groupColumn ? profileOf(profiles, claudeDep.groupColumn, "dependence.groupColumn", false) : undefined;
    const s = claudeDep.strength !== null ? strengthOf(claudeDep.strength) : def;
    dependence = { method: "factor", strength: group ? Math.min(s, def) : s, ...(group ? { groupColumn: group.name, withinGroup: Math.max(s, def) } : {}), source: "default" };
    depLine = group
      ? `${cap(nouns)} in the same ${group.name} move together ${linkWord(Math.max(s, def))}, and all ${nouns} ${linkWord(Math.min(s, def))}.`
      : `${cap(nouns)} move together ${linkWord(s)}.`;
  } else if (indep) {
    use(b, indep, true);
    dependence = { method: "factor", strength: 0, source: "hint" };
    depLine = indep.text;
  } else if (corr) {
    use(b, corr, true);
    const s = strengthOf(corr.strength);
    dependence = corr.group
      ? { method: "factor", strength: Math.min(def, s), groupColumn: corr.group, withinGroup: Math.max(def, s), source: "hint" }
      : { method: "factor", strength: s, source: "hint" };
    depLine = corr.group
      ? `${corr.text.replace(/\.$/, "")}: ${linkWord(Math.max(def, s))} within a ${corr.group}, ${linkWord(Math.min(def, s))} across all ${nouns}.`
      : `${cap(nouns)} move together ${linkWord(s)}, as your notes say.`;
  }

  const model: RowsModel = {
    kind: "rows",
    ...(label ? { labelColumn: label.name } : {}),
    ...(amount && !threePoint ? { amountColumn: amount.name } : {}),
    ...(probability ? { probabilityColumn: probability.name } : {}),
    ...(threePoint ? { lowColumn: low!.name, modeColumn: mode!.name, highColumn: high!.name } : {}),
    threePointShape: "pert",
    probabilityMultiplier: 1,
    dependence,
    boundsMeaning: V2_DEFAULTS.boundsMeaning,
    estimateBias: V2_DEFAULTS.estimateBias,
    amountNoise: { cv: threePoint ? 0 : V2_DEFAULTS.amountCv, discount: 0, source: "assumed" },
  };

  // --- window (§7.1): question > hint; needs a calendar date column ---
  const w = windowOf(b, choice.window);
  const dateCol = dateColumnOf(profiles);
  if (w && dateCol) {
    model.window = { dateColumn: dateCol.name, ...(w.start ? { start: w.start } : {}), end: w.end };
    model.slip = 0;
    if (w.hint) use(b, w.hint, true);
    const k = countInWindow(dataset, dateCol.name, w);
    const asked = w.hint ? "as your notes say" : `you asked about "${w.phrase}", as of ${formatPeriod(b.asOf)}`;
    assumptions.push(
      `${k === n ? `All ${plural(k, noun)}` : `Only the ${plural(k, noun)}`} with a ${dateCol.name} ${w.start ? `from ${formatPeriod(w.start)} ` : ""}up to ${formatPeriod(w.end)} count (${asked})${k === n ? "" : `; the other ${n - k} don't`}. ${cap(nouns)} in the window are assumed not to slip.`,
    );
  } else if (w && w.hint) skip(b, w.hint, "There's no date column to count rows by.");

  // --- three-point: bounds meaning, estimate bias ---
  if (threePoint) {
    const bm = boundsMeaningOf(b, choice.boundsMeaning);
    model.boundsMeaning = bm.value;
    if (bm.hint) use(b, bm.hint, true);
    assumptions.push(
      bm.value === "absolute"
        ? `${low!.name} and ${high!.name} are treated as hard limits that can't be beaten.`
        : `We read ${low!.name} and ${high!.name} as: about 1 in ${bm.value === "p5-p95" ? 20 : 10} lands below the low, and 1 in ${bm.value === "p5-p95" ? 20 : 10} above the high, not hard limits, because estimates usually run too narrow. Switch to hard limits if they truly can't be exceeded.`,
    );
    const bias = hintsOf(b, "bias").find((h) => h.column === undefined || [low!.name, mode!.name, high!.name].includes(h.column));
    if (bias) {
      model.estimateBias = Math.min(1.5, Math.max(0.8, bias.factor));
      use(b, bias, true);
      assumptions.push(`Every estimate is multiplied by ${model.estimateBias} because your notes say they run ${bias.factor > 1 ? "optimistic" : "cautious"}.`);
    }
    fits.push({
      id: "three-point",
      label: `${low!.name} / ${mode!.name} / ${high!.name}`,
      source: "estimates",
      n,
      chosenBecause: `Each ${noun}'s ${low!.name}, ${mode!.name} and ${high!.name} set a smooth PERT curve that leans towards the most likely value.`,
      gof: { verdict: "untested" },
      paramUncertainty: false,
      alternatives: [],
      warnings: [],
    });
  }

  // --- amount noise (§7.1/7.3): from an actuals column when there is one, else assumed ---
  if (amount && !threePoint) {
    const actual = profiles.find((p) => p.roles.includes("actual") && p.numeric && p.name !== amount.name);
    let cvLine = `A ${choice.template === "weighted-pipeline" ? `won ${noun}` : noun} may land about ${Math.round(V2_DEFAULTS.amountCv * 100)}% above or below its ${amount.name} (one typical swing); this spread is our assumption.`;
    if (actual) {
      const ratios = dataset.rows
        .map((r) => {
          const a = toNum(r[actual.name]);
          const e = toNum(r[amount.name]);
          return a !== null && e !== null && e > 0 ? a / e : null;
        })
        .filter((x): x is number => x !== null);
      if (ratios.length >= 8) {
        const m = ratios.reduce((s, x) => s + x, 0) / ratios.length;
        const sd = Math.sqrt(ratios.reduce((s, x) => s + (x - m) ** 2, 0) / (ratios.length - 1));
        if (m > 0) {
          model.actualColumn = actual.name;
          model.amountNoise = { cv: round(Math.min(5, sd / m), 3), discount: round(Math.min(0.9, Math.max(0, 1 - m)), 3), source: "data" };
          cvLine = `How far ${actual.name} landed from ${amount.name} in your ${ratios.length} past ${nouns} sets the swing (about ${Math.round(model.amountNoise.cv * 100)}%).`;
        }
      }
    }
    assumptions.push(cvLine);
    fits.push({
      id: "amount",
      label: amount.name,
      column: amount.name,
      source: model.amountNoise!.source === "data" ? "data" : "assumed",
      n: numbersOf(dataset, amount.name).length,
      chosenBecause: cvLine,
      gof: { verdict: "untested" },
      paramUncertainty: false,
      alternatives: [],
      warnings: [],
    });
  }
  if (probability) {
    assumptions.push(`${probability.name} is taken as recorded; use "Win-chance adjustment" if it feels optimistic.`);
    fits.push({
      id: "probability",
      label: probability.name,
      column: probability.name,
      source: "data",
      n: numbersOf(dataset, probability.name).length,
      chosenBecause: `Each ${noun}'s own ${probability.name} is its chance of happening.`,
      gof: { verdict: "untested" },
      paramUncertainty: false,
      alternatives: [],
      warnings: [],
    });
  }
  assumptions.push(depLine);
  for (const h of [...hintsOf(b, "correlate"), ...hintsOf(b, "independent")]) if (!b.used.has(h.id)) skip(b, h, "Another setting for how rows move together takes priority.");
  return model;
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// ---------- variables ----------

function buildVariables(b: Build, choice: ProposalChoice, assumptions: string[], fits: FitReport[]): VariablesModel {
  const { profiles, dataset } = b;
  if (choice.inputs.length === 0) throw new ProposalBuildError(`${choice.template} needs at least one input.`);
  const fitted = choice.inputs.map((ci, i) => {
    if (!INPUT_ID_RE.test(ci.id)) throw new ProposalBuildError(`inputs.${i}.id: "${ci.id}" must look like lower_snake_case.`);
    const p = profileOf(profiles, ci.column, `inputs.${i}.column`);
    if (!p) throw new ProposalBuildError(`inputs.${i}.column is required.`);
    return { ...fitColumn(b, ci.id, ci.label || humanize(p.name), p, ci.distribution), p };
  });
  const ids = fitted.map((f) => f.input.id);
  if (new Set(ids).size !== ids.length) throw new ProposalBuildError("inputs: every input needs its own id.");
  const expression = (choice.expression ?? ids[0]).trim();
  const used = new Set((expression.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []).filter((t) => ids.includes(t)));
  const inputs = fitted.map((f) => f.input);

  // --- time series (§4) for period projections with a time column ---
  const projection = choice.template === "period-projection";
  const tp = projection ? timeProfileOf(b) : undefined;
  const { g, assumed } = grainOf(b, tp);
  const calendarCol = tp && tp.type === "date" && tp.calendar !== false ? tp.name : undefined;
  const auto = projection ? horizonOf(b, g, calendarCol, choice.window) : { horizon: 1 };
  const horizon = Math.max(1, Math.round(choice.horizon ?? auto.horizon));
  const why = horizon === auto.horizon ? auto.why : undefined;
  let timeSeries: TimeSeriesSettings | undefined;
  const seriesFits = new Map<string, SeriesFit>();
  let detrended = false;
  if (tp) {
    const prefs = b.ctx.time ?? defaultTimePrefs();
    const trendHint = hintsOf(b, "trend")[0];
    const seasonHint = hintsOf(b, "seasonality")[0];
    const trend: TimeSeriesSettings["trend"] =
      prefs.trend !== "auto" ? prefs.trend : choice.timeSeries ? choice.timeSeries.trend : trendHint?.expect === "none" ? "none" : "auto";
    let seasonality: TimeSeriesSettings["seasonality"] =
      prefs.seasonality !== "auto" ? prefs.seasonality : choice.timeSeries ? choice.timeSeries.seasonality : seasonHint && !seasonHint.on ? "off" : "auto";
    const m = g === "month" ? 12 : g === "quarter" ? 4 : g === "week" ? 52 : g === "day" ? 7 : 1;
    if (prefs.seasonality === "auto" && !choice.timeSeries && seasonHint?.on && m > 1 && dataset.rows.length >= 2 * m) seasonality = "on";
    if (trendHint && prefs.trend === "auto" && !choice.timeSeries) use(b, trendHint, trend === "none");
    if (seasonHint && prefs.seasonality === "auto" && !choice.timeSeries) use(b, seasonHint);
    const series = fitted.filter((f) => used.has(f.input.id)).map((f) => f.input.id);
    for (const f of fitted) {
      if (!used.has(f.input.id)) continue;
      try {
        const sf = analyzeSeries(dataset, tp.name, f.p.name, { granularity: calendarCol ? g : tp.granularity ?? "irregular", trend, seasonality, residuals: "bootstrap", horizon });
        seriesFits.set(f.input.id, sf);
        f.fit.series = seriesSummary(sf);
        const forced = trend === "none" ? (prefs.trend === "none" ? "you turned growth off" : "your notes say there's none") : undefined;
        f.line = forced ? `${f.p.name}: growth over time is left out because ${forced}.` : seriesLine(f.p.name, sf);
      } catch {
        /* the series can't be analysed (too short, unparseable dates): simulate refits or falls back */
      }
    }
    detrended = trend !== "none";
    if (series.length) {
      timeSeries = { timeColumn: tp.name, granularity: g, series, trend, seasonality, residuals: "bootstrap", trendUncertainty: true, drift: 0 };
      for (const h of [...hintsOf(b, "drift"), ...hintsOf(b, "level")])
        if (h.column === undefined || fitted.some((f) => series.includes(f.input.id) && f.p.name === h.column)) use(b, h);
      if (assumed) assumptions.push(`We couldn't tell how far apart your rows are, so we assumed each is one month. Set the period in Data preparation if not.`);
    }
  }
  for (const f of fitted) {
    fits.push(f.fit);
    assumptions.push(f.line);
  }

  // --- dependence (§5): measured on the (detrended) history; hints and Claude can override ---
  const colInputs = fitted.filter((f) => used.has(f.input.id));
  let dependence: Dependence = { method: "independent", source: "default" };
  if (new Set(colInputs.map((f) => f.p.name)).size >= 2) {
    const names = colInputs.map((f) => f.p.name);
    const nameList = names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    const indep = hintsOf(b, "independent").find((h) => !h.columns?.length || names.every((n) => h.columns!.includes(n)));
    const corr = hintsOf(b, "correlate").find((h) => !h.group && (!h.columns?.length || names.every((n) => h.columns!.includes(n))));
    if (choice.dependence?.strength !== null && choice.dependence?.strength !== undefined) {
      const s = strengthOf(choice.dependence.strength);
      dependence = s > 0 ? { method: "copula", strength: s, source: "default" } : { method: "independent", source: "default" };
      assumptions.push(s > 0 ? `${nameList} move together ${linkWord(s)}.` : `${nameList} are drawn without a link between them.`);
    } else if (indep) {
      use(b, indep, true);
      dependence = { method: "independent", source: "hint" };
      assumptions.push(indep.text);
    } else if (corr) {
      use(b, corr, true);
      const s = strengthOf(corr.strength);
      dependence = { method: "copula", strength: s, source: "hint" };
      assumptions.push(`${nameList} move together ${linkWord(s)}, as your notes say.`);
    } else {
      const sfs = colInputs.map((f) => seriesFits.get(f.input.id));
      const aligned = sfs.every((s) => s) && sfs.every((s) => s!.residuals.length === sfs[0]!.residuals.length);
      const residuals = aligned ? Object.fromEntries(colInputs.map((f, i) => [f.p.name, sfs[i]!.residuals])) : undefined;
      const est = estimateDependence(dataset, names, residuals ? { residuals } : {});
      const enough = est.pairs.some((r, i) => r.some((v, j) => i !== j && v >= 10));
      const after = residuals && detrended ? " once growth is taken out" : "";
      if (est.material.length) {
        const top = [...est.material].sort((x, y) => Math.abs(y.rho) - Math.abs(x.rho))[0];
        dependence = {
          method: "copula",
          matrix: { ids: colInputs.map((f) => f.input.id), spearman: est.spearman.map((r) => r.map((v) => Math.round(v * 1000) / 1000)) },
          source: "data",
        };
        assumptions.push(
          top.rho >= 0
            ? `${top.a} and ${top.b} rise and fall together in your history${after}, so they're drawn linked.`
            : `When ${top.a} is high, ${top.b} tends to be low in your history${after}, so they're drawn linked.`,
        );
      } else if (enough) {
        dependence = { method: "independent", source: "data" };
        assumptions.push(`${nameList} barely move together in your history${after}, so we don't link them.`);
      } else assumptions.push(`There's too little history to tell whether ${nameList} move together, so we don't link them.`);
    }
  }

  // --- aggregate: flow → sum, stock → last (§4.9) ---
  let aggregate: VariablesModel["aggregate"] = choice.aggregate ?? "sum";
  if (projection) {
    const st = isStock(b, colInputs.map((f) => f.p.name), choice.aggregateKind);
    if (st.hint) use(b, st.hint);
    if (choice.aggregate === null || choice.aggregate === undefined || st.hint || choice.aggregateKind) aggregate = st.stock ? "last" : "sum";
    if (horizon > 1 && !why)
      assumptions.push(aggregate === "last" ? `This is a running balance, like cash or stock on hand, so we report its value at the end of the ${plural(horizon, g)}, not a total.` : `Each simulated future adds up ${plural(horizon, g)}.`);
  }
  if (why) assumptions.push(why);

  return {
    kind: "variables",
    inputs,
    expression,
    horizon,
    ...(projection ? { periodLabel: g } : choice.periodLabel ? { periodLabel: choice.periodLabel } : {}),
    aggregate,
    dependence,
    ...(timeSeries ? { timeSeries } : {}),
    paramUncertainty: V2_DEFAULTS.paramUncertainty,
  };
}

// ---------- compound (lead-time demand, ADR 0005) ----------

/** Daily demand process (§6.2): block replay when days run in streaks (|r₁| > 2/√n), AR(1) when L > n/2, else iid. */
function dailyMethodFor(b: Build, demandCol: string, leadCol: string): { method: CompoundModel["dailyMethod"]; r1: number; timeCol?: string } {
  const tp = b.profiles.find((p) => p.type === "date" && p.calendar !== false);
  const rows = b.dataset.rows
    .map((r, i) => ({ v: toNum(r[demandCol]), k: tp ? timeKey(r[tp.name] ?? null) : null, i }))
    .filter((x): x is { v: number; k: string | null; i: number } => x.v !== null);
  if (tp && rows.every((x) => x.k !== null)) rows.sort((a, c) => (a.k! < c.k! ? -1 : a.k! > c.k! ? 1 : a.i - c.i));
  const xs = rows.map((x) => x.v);
  const n = xs.length;
  let r1 = 0;
  if (n >= 3) {
    const m = xs.reduce((s, x) => s + x, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      den += (xs[i] - m) ** 2;
      if (i > 0) num += (xs[i] - m) * (xs[i - 1] - m);
    }
    r1 = den > 0 ? num / den : 0;
  }
  const leads = numbersOf(b.dataset, leadCol);
  const lMax = leads.length ? Math.max(...leads) : 0;
  const streaky = n >= 10 && Math.abs(r1) > 2 / Math.sqrt(n);
  if (!tp || !streaky || tp.regular === false) return { method: "iid", r1 };
  return { method: lMax > n / 2 ? "ar1" : "block", r1, timeCol: tp.name };
}

/** Normal approximation of the α reorder point from the compound moments (the simulation reports the exact one). */
function approxReorderPoint(demand: number[], lead: number[], alpha: number): number {
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const variance = (xs: number[]) => {
    const m = mean(xs);
    return xs.length > 1 ? xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) : 0;
  };
  const muD = mean(demand);
  const muL = mean(lead);
  const sd = Math.sqrt(muL * variance(demand) + muD * muD * variance(lead));
  const z = alpha >= 0.99 ? 2.326 : alpha >= 0.975 ? 1.96 : alpha >= 0.95 ? 1.645 : 1.282;
  const x = muD * muL + z * sd;
  const step = x >= 1000 ? 50 : 10;
  return Math.ceil(x / step) * step;
}

function buildCompound(b: Build, choice: ProposalChoice, assumptions: string[], fits: FitReport[]): CompoundModel {
  const { profiles } = b;
  const isLead = (c: ProposalChoice["inputs"][number]) => {
    const p = profiles.find((x) => x.name === c.column);
    return /lead|wait|delivery/.test(c.id) || !!p?.roles.includes("duration");
  };
  if (choice.inputs.length < 2) throw new ProposalBuildError("lead-time-demand needs a daily demand input and a lead-time input.");
  const leadC = choice.inputs.find(isLead) ?? choice.inputs[1];
  const demandC = choice.inputs.find((c) => c !== leadC)!;
  const dp = profileOf(profiles, demandC.column, "inputs.demand.column")!;
  const lp = profileOf(profiles, leadC.column, "inputs.lead_time.column")!;
  if (!dp || !lp) throw new ProposalBuildError("lead-time-demand needs a demand column and a lead-time column.");
  const demandId = INPUT_ID_RE.test(demandC.id) ? demandC.id : "demand";
  const leadId = INPUT_ID_RE.test(leadC.id) && leadC.id !== demandId ? leadC.id : "lead_time";
  const d = fitColumn(b, demandId, demandC.label || humanize(dp.name), dp, demandC.distribution, { timeUnit: "day" });
  d.input.unit = unitOf(b, dp).unit === "currency" ? "currency" : "units";
  const l = fitColumn(b, leadId, leadC.label || humanize(lp.name), lp, leadC.distribution);
  l.input.unit = "days";
  if (!l.input.round && l.input.dist.type !== "empirical" && l.input.dist.type !== "constant") l.input.round = true;
  fits.push(d.fit, l.fit);
  const dm = dailyMethodFor(b, dp.name, lp.name);
  assumptions.push(d.line, l.line);
  assumptions.push(
    dm.method === "block"
      ? `Daily ${dp.name} runs in streaks (busy days tend to follow busy days), so we replay runs of real days rather than drawing each day on its own.`
      : dm.method === "ar1"
        ? `Daily ${dp.name} runs in streaks (busy days tend to follow busy days) and lead times are long, so we follow a day-to-day pattern learned from your history.`
        : `Each day's ${dp.name} is drawn on its own: your history shows no streaks of busy or quiet days.`,
  );
  return {
    kind: "compound",
    demand: d.input,
    leadTime: l.input,
    ...(dm.timeCol ? { timeColumn: dm.timeCol } : dateColumnOf(profiles) ? { timeColumn: dateColumnOf(profiles)!.name } : {}),
    dailyMethod: dm.method,
    reviewPeriod: 0,
    serviceTarget: V2_DEFAULTS.serviceTarget,
    paramUncertainty: V2_DEFAULTS.paramUncertainty,
    dependence: { method: "independent", source: "default" },
  };
}

// ---------- Matchup (two teams, game-by-game scores): unchanged from v1 ----------

const POINTS_TOKENS = new Set(["points", "point", "pts", "score", "scored", "scores"]);
const AGAINST_TOKENS = new Set(["against", "allowed", "opp", "opponent", "conceded"]);
/** Typical single-team scoring sd in college football; small samples are blended towards it. */
const TYPICAL_POINTS_SD = 14;
const MIN_GAMES_FOR_SD = 4;

function rawTokens(name: string): string[] {
  return name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

export function detectMatchupColumns(
  profiles: ColumnProfile[],
): { team: ColumnProfile; pointsFor: ColumnProfile; pointsAgainst: ColumnProfile } | undefined {
  const isPoints = (p: ColumnProfile) => p.numeric !== undefined && rawTokens(p.name).some((t) => POINTS_TOKENS.has(t));
  const pointsAgainst = profiles.find((p) => isPoints(p) && rawTokens(p.name).some((t) => AGAINST_TOKENS.has(t)));
  const pointsFor =
    profiles.find((p) => isPoints(p) && p !== pointsAgainst && rawTokens(p.name).includes("for")) ??
    profiles.find((p) => isPoints(p) && p !== pointsAgainst && !rawTokens(p.name).some((t) => AGAINST_TOKENS.has(t)));
  const teams = profiles.filter((p) => ["category", "id", "text"].includes(p.type) && p.distinct === 2);
  const team = teams.find((p) => rawTokens(p.name).includes("team")) ?? teams[0];
  if (!team || !pointsFor || !pointsAgainst) return undefined;
  return { team, pointsFor, pointsAgainst };
}

function distinctInOrder(rows: Record<string, CellValue>[], column: string): string[] {
  const out: string[] = [];
  for (const r of rows) {
    const v = r[column];
    if (v === null || v === undefined || v === "") continue;
    const s = String(v);
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

/** Where a team is named in the question: full name first, then its last word ("Alabama" for "Alabama Crimson Tide"). */
function nameIndex(question: string, team: string): number {
  const q = question.toLowerCase();
  const full = q.indexOf(team.toLowerCase());
  if (full >= 0) return full;
  const words = team.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
  for (const w of [words[0], words[words.length - 1]]) {
    if (!w) continue;
    const m = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).exec(q);
    if (m) return m.index;
  }
  return -1;
}

/** Order the two teams: the one named first in the question is A; if neither is named, row order. */
export function orderTeams(question: string, teams: string[]): [string, string] {
  const [x, y] = teams;
  const ix = nameIndex(question, x);
  const iy = nameIndex(question, y);
  if (iy >= 0 && (ix < 0 || iy < ix)) return [y, x];
  return [x, y];
}

function meanSd(values: number[]): { mean: number; sd: number; n: number } {
  const n = values.length;
  if (n === 0) return { mean: 0, sd: TYPICAL_POINTS_SD, n };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1)) : 0;
  return { mean, sd, n };
}

function teamStats(rows: Record<string, CellValue>[], c: { teamColumn: string; pointsFor: string; pointsAgainst: string }, team: string) {
  const mine = rows.filter((r) => String(r[c.teamColumn] ?? "") === team);
  const pf = meanSd(mine.map((r) => toNum(r[c.pointsFor])).filter((v): v is number => v !== null));
  const pa = meanSd(mine.map((r) => toNum(r[c.pointsAgainst])).filter((v): v is number => v !== null));
  return { games: mine.length, pf, pa };
}

/** Blend a small-sample sd towards a typical value (n < 4 games). */
function shrunkSd(sd: number, n: number): number {
  if (n >= MIN_GAMES_FOR_SD) return sd;
  return (n * sd + (MIN_GAMES_FOR_SD - n) * TYPICAL_POINTS_SD) / MIN_GAMES_FOR_SD;
}

export function matchupGames(dataset: Dataset, c: NonNullable<ProposalChoice["matchup"]>): { a: number; b: number } {
  return { a: teamStats(dataset.rows, c, c.teamA).games, b: teamStats(dataset.rows, c, c.teamB).games };
}

function buildMatchupModel(
  c: NonNullable<ProposalChoice["matchup"]>,
  dataset: Dataset,
  profiles: ColumnProfile[],
  assumptions: string[],
): VariablesModel {
  profileOf(profiles, c.teamColumn, "matchup.teamColumn", false);
  const pfP = profileOf(profiles, c.pointsFor, "matchup.pointsFor")!;
  const paP = profileOf(profiles, c.pointsAgainst, "matchup.pointsAgainst")!;
  if (!pfP || !paP) throw new ProposalBuildError("matchup needs points-for and points-against columns.");
  if (c.teamA === c.teamB) throw new ProposalBuildError("matchup needs two different teams.");
  const A = teamStats(dataset.rows, c, c.teamA);
  const B = teamStats(dataset.rows, c, c.teamB);
  if (A.games === 0) throw new ProposalBuildError(`matchup: no games found for "${c.teamA}" in ${c.teamColumn}.`);
  if (B.games === 0) throw new ProposalBuildError(`matchup: no games found for "${c.teamB}" in ${c.teamColumn}.`);
  const sdOf = (pf: { sd: number; n: number }, pa: { sd: number; n: number }) =>
    Math.sqrt((shrunkSd(pf.sd, pf.n) ** 2 + shrunkSd(pa.sd, pa.n) ** 2) / 2);
  const maxObserved = Math.max(pfP.numeric!.max, paP.numeric!.max, 1);
  const range = { min: 0, max: niceCeil(maxObserved * 1.2) };
  for (const [team, s] of [
    [c.teamA, A],
    [c.teamB, B],
  ] as const)
    if (s.games < MIN_GAMES_FOR_SD)
      assumptions.push(`${team} has only ${s.games} game${s.games === 1 ? "" : "s"}, so we blended its score swings towards a typical ${TYPICAL_POINTS_SD} points.`);
  return {
    kind: "variables",
    inputs: [
      {
        id: "a_points",
        label: `${c.teamA} points`,
        column: c.pointsFor,
        dist: { type: "normal", mean: round((A.pf.mean + B.pa.mean) / 2), sd: round(sdOf(A.pf, B.pa)), truncate: { lower: 0 } },
        unit: "number",
        range,
      },
      {
        id: "b_points",
        label: `${c.teamB} points`,
        column: c.pointsFor,
        dist: { type: "normal", mean: round((B.pf.mean + A.pa.mean) / 2), sd: round(sdOf(B.pf, A.pa)), truncate: { lower: 0 } },
        unit: "number",
        range,
      },
      { id: "home_edge", label: `Home-field edge for ${c.teamA}`, dist: { type: "constant", value: 0 }, unit: "number", range: { min: -10, max: 10 } },
    ],
    expression: "a_points - b_points + home_edge",
    horizon: 1,
    aggregate: "sum",
    dependence: { method: "independent", source: "default" },
    paramUncertainty: "off",
  };
}

// ---------- the shared builder ----------

function prepAssumptions(prep: PrepReport, columns: Set<string>): string[] {
  const out: string[] = [];
  const by = <T extends { column?: string }>(xs: T[], pred: (x: T) => boolean) => {
    const m = new Map<string, number>();
    for (const x of xs) if (x.column && columns.has(x.column) && pred(x)) m.set(x.column, (m.get(x.column) ?? 0) + 1);
    return m;
  };
  for (const [c, k] of by(prep.changed, (e) => e.reason === "rescaled")) out.push(`${plural(k, `${c} value`)} looked like ${k === 1 ? "a percentage" : "percentages"}, so we read ${k === 1 ? "it" : "them"} that way (70 as 70%).`);
  for (const [c, k] of by(prep.excluded, (e) => e.reason === "missing")) out.push(`${plural(k, "row")} with no ${c} ${k === 1 ? "was" : "were"} left out.`);
  for (const [c, k] of by(prep.changed, (e) => /^imputed/.test(e.reason))) out.push(`${plural(k, `blank ${c}`)} ${k === 1 ? "was" : "were"} filled with the typical value.`);
  for (const [c, k] of by(prep.changed, (e) => e.reason === "interpolated")) out.push(`${plural(k, `missing ${c} value`)} ${k === 1 ? "was" : "were"} filled in from the neighbouring periods.`);
  for (const [c, k] of by(prep.changed, (e) => e.reason === "capped")) out.push(`${plural(k, `extreme ${c} value`)} ${k === 1 ? "was" : "were"} capped.`);
  const dropped = prep.duplicates.filter((d) => d.action === "drop").length;
  if (dropped) out.push(`${plural(dropped, "duplicated row")} ${dropped === 1 ? "was" : "were"} counted once.`);
  return out;
}

function modelColumnsOf(m: ModelSpec["model"]): Set<string> {
  const cols =
    m.kind === "rows"
      ? [m.amountColumn, m.probabilityColumn, m.lowColumn, m.modeColumn, m.highColumn]
      : m.kind === "compound"
        ? [m.demand.column, m.leadTime.column]
        : m.inputs.map((i) => i.column);
  return new Set(cols.filter((c): c is string => !!c));
}

function buildWith(b: Build, choice: ProposalChoice): BuiltProposal {
  const { dataset, profiles } = b;
  const assumptions = [...choice.assumptions];
  const fits: FitReport[] = [];
  let model: ModelSpec["model"];
  let v1 = false; // matchup paths keep their v1 shape (behaviour unchanged)

  const cfb = readCfbMeta(dataset);
  if (cfb && choice.matchup && (choice.template === "matchup" || choice.template === "single-metric")) {
    // Opponent-adjusted rating model (whole-season fit carried in dataset.meta); single-metric = total points.
    const names = [cfb.teams.a.name, cfb.teams.b.name];
    if (!names.includes(choice.matchup.teamA) || !names.includes(choice.matchup.teamB) || choice.matchup.teamA === choice.matchup.teamB)
      throw new ProposalBuildError(`matchup: teams must be ${names[0]} and ${names[1]}.`);
    model = cfbModelForChoice(choice, cfb);
    v1 = true;
  } else if (choice.template === "matchup") {
    if (!choice.matchup) throw new ProposalBuildError("matchup needs the team, points-for and points-against columns.");
    model = buildMatchupModel(choice.matchup, dataset, profiles, assumptions);
    assumptions.push("Scores aren't adjusted for opponent strength: a team that played a soft schedule looks better than it is.");
    v1 = true;
  } else if (ROWS_TEMPLATES.includes(choice.template)) {
    model = buildRows(b, choice, assumptions, fits);
  } else if (choice.template === "lead-time-demand") {
    model = buildCompound(b, choice, assumptions, fits);
  } else {
    model = buildVariables(b, choice, assumptions, fits);
  }

  // --- output unit and currency symbol (setting > unit hint > inferred) ---
  const output: ModelSpec["output"] = { label: choice.output.label, unit: choice.output.unit };
  if (!v1 && output.unit === "currency") {
    const cols = [...modelColumnsOf(model)].map((c) => profiles.find((p) => p.name === c)).filter((p): p is ColumnProfile => !!p);
    const sym = cols.map((p) => unitOf(b, p)).find((u) => u.unit === "currency" && u.symbol)?.symbol;
    const generic = hintsOf(b, "unit").find((h) => h.column === undefined && h.unit === "currency" && h.currencySymbol);
    if (sym ?? generic?.currencySymbol) output.currencySymbol = (sym ?? generic!.currencySymbol)!;
    if (generic) use(b, generic);
  }

  // --- hints: prep kinds act in prepare; anything unused is reported back with a reason ---
  let prep: PrepOptions | undefined;
  if (!v1) {
    prep = JSON.parse(JSON.stringify(b.ctx.prep ?? defaultPrep())) as PrepOptions;
    for (const h of hintsOf(b, "meaning")) {
      if (h.value !== "missing-is-zero") continue;
      const cols = h.column ? [h.column] : [...modelColumnsOf(model)];
      for (const c of cols) prep.columns = { ...(prep.columns ?? {}), [c]: { ...(prep.columns?.[c] ?? {}), missing: "zero" } };
      use(b, h);
    }
    for (const h of b.live) {
      if (PREP_HINTS.has(h.kind)) use(b, h);
      if (!b.used.has(h.id) && !b.skipped.has(h.id)) skip(b, h, "This doesn't change this kind of model.");
    }
    for (const h of b.live)
      if (b.used.has(h.id) && !b.explained.has(h.id) && h.source !== "data" && !assumptions.includes(h.text) && (!PREP_HINTS.has(h.kind) || ONE_OFF_HINTS.has(h.kind))) assumptions.push(h.text);
    assumptions.push(...prepAssumptions(b.prep, modelColumnsOf(model)));
  }
  const hints = b.hints.map((h) => (b.skipped.has(h.id) && !b.used.has(h.id) ? { ...h, applied: false, note: b.skipped.get(h.id)! } : h));
  const applied = hints.filter((h) => !h.dismissed && h.applied !== false);
  const notesUsed = applied.filter((h) => h.source !== "data" && b.used.has(h.id) && h.kind !== "asOf").map((h) => h.text);

  const spec: ModelSpec = {
    version: SPEC_VERSION,
    template: choice.template,
    title: choice.title,
    explanation: choice.explanation,
    assumptions: [...new Set(assumptions)],
    model,
    output,
    ...(choice.target
      ? {
          target: {
            value: choice.target.value,
            direction: choice.target.direction,
            ...(choice.target.label ? { label: choice.target.label } : {}),
          },
        }
      : {}),
    trials: DEFAULT_TRIALS,
    seed: DEFAULT_SEED,
    parameters: [],
    // Matchup paths keep v1 behaviour: the same prep, context and trial count migrateSpec would fill for them.
    prep: prep ?? { ...defaultPrep(), duplicates: "keep" },
    context: { asOf: /^\d{4}-\d{2}-\d{2}/.test(b.asOf) ? b.asOf.slice(0, 10) : today(), hints: prep ? applied : [] },
    autoTrials: prep ? V2_DEFAULTS.autoTrials : false,
  };
  spec.parameters = defaultParameters(spec);
  const checks = v1 ? [] : critique({ spec, ...critiqueData(b, spec), fits, question: b.question });
  return { spec, fits, hints, notesUsed, prep: b.prep, checks };
}

/** What the proposal's critique reads: the spec-aware prep when the orchestrator gave one, else the Data step's. */
function critiqueData(b: Build, spec: ModelSpec): { dataset: Dataset; profiles: ColumnProfile[]; prep: PrepReport } {
  if (b.specPrep) {
    try {
      const r = b.specPrep(spec);
      return { dataset: r.dataset, profiles: r.profiles ?? b.profiles, prep: r.report };
    } catch {
      /* a failed re-prep never blocks a proposal: fall back to the Data step's report */
    }
  }
  return { dataset: b.dataset, profiles: b.profiles, prep: b.prep };
}

/** Turn a choice (heuristic or Claude) into a full proposal: spec + fits + hints + checks. Throws ProposalBuildError. */
export function buildProposalFromChoice(choice: ProposalChoice, dataset: Dataset, profiles: ColumnProfile[], opts: BuildOptions = {}): BuiltProposal {
  return buildWith(makeBuild(choice, dataset, profiles, opts), choice);
}

/** Turn a choice (heuristic or Claude) into a full, runnable ModelSpec. Throws ProposalBuildError on bad columns. */
export function buildSpecFromChoice(choice: ProposalChoice, dataset: Dataset, profiles: ColumnProfile[], opts: BuildOptions = {}): ModelSpec {
  return buildProposalFromChoice(choice, dataset, profiles, opts).spec;
}

// ---------- Heuristic choice ----------

const PROFIT_RE = /\b(profit|profits|margin|margins|net|earnings|cash ?flow|surplus|bottom line)\b/;
const REVENUE_RE = /revenue|sales|income|turnover|bookings|receipts/;
const COST_RE = /cost|expense|spend|cogs|opex|outgoing|payroll|overhead/;

function labelColumn(profiles: ColumnProfile[]): ColumnProfile | undefined {
  return (
    profiles.find((p) => p.roles.includes("label")) ??
    profiles.find((p) => p.type === "id" || p.type === "text") ??
    profiles.find((p) => p.type === "category")
  );
}

function blankColumns(): ProposalChoice["columns"] {
  return { label: null, amount: null, probability: null, low: null, mode: null, high: null };
}

function targetFrom(
  q: ParsedQuestion,
  defaultDirection: "above" | "below",
  label: string | null = null,
): ProposalChoice["target"] {
  if (q.target === undefined) return null;
  return { value: q.target, direction: q.direction ?? defaultDirection, label };
}

/** The heuristic leaves Claude's v2 judgement fields empty; the builder applies hints and defaults instead. */
const V2_NULLS: Pick<Required<ProposalChoice>, "hints" | "timeSeries" | "dependence" | "window" | "boundsMeaning" | "aggregateKind"> = {
  hints: [],
  timeSeries: null,
  dependence: null,
  window: null,
  boundsMeaning: null,
  aggregateKind: null,
};

function heuristicChoice(b: Build): ProposalChoice {
  const { question, dataset, profiles, q } = b;
  const text = question.toLowerCase();
  const numeric = profiles.filter((p) => p.numeric && p.type !== "id" && p.type !== "date");
  const withRole = (r: ColumnProfile["roles"][number]) => numeric.filter((p) => p.roles.includes(r));
  const n = dataset.rows.length;
  const trialsText = fmtInt(DEFAULT_TRIALS);
  const label = labelColumn(profiles);

  const probs = withRole("probability");
  const amounts = withRole("amount");
  const lows = withRole("low");
  const modes = withRole("mode");
  const highs = withRole("high");
  const quantities = withRole("quantity");
  const durations = withRole("duration");
  const periods = profiles.filter((p) => p.roles.includes("period"));

  // 0a. College-football matchup with a whole-season rating fit (from the live loader).
  const cfb = readCfbMeta(dataset);
  if (cfb) {
    const [A, B] = orderTeams(question, [cfb.teams.a.name, cfb.teams.b.name]);
    return cfbChoice(question, cfb, A, B, q.target ?? 0);
  }

  // 0b. Matchup — two teams with game-by-game scores beats every other template.
  const mc = detectMatchupColumns(profiles);
  if (mc) {
    const teams = distinctInOrder(dataset.rows, mc.team.name);
    if (teams.length === 2) {
      const [A, B] = orderTeams(question, teams);
      const cols = { teamColumn: mc.team.name, pointsFor: mc.pointsFor.name, pointsAgainst: mc.pointsAgainst.name, teamA: A, teamB: B };
      const games = matchupGames(dataset, cols);
      const fewest = Math.min(games.a, games.b);
      const margin = q.target ?? 0;
      return {
        template: "matchup",
        title: `Game simulation — ${A} vs ${B}`,
        explanation: `Each simulated game draws ${A}'s score from how many points ${A} usually scores (${mc.pointsFor.name}) blended with how many ${B} usually gives up (${mc.pointsAgainst.name}), and the same the other way round. A positive margin means ${A} wins. We play the game ${trialsText} times to see how often ${A} comes out ahead.`,
        assumptions: [
          "Each team's score follows a bell curve around its typical result.",
          "Both teams' past games represent how this matchup will go.",
          "There is no overtime: a game counts as a win only when the margin is above zero.",
        ],
        columns: blankColumns(),
        inputs: [],
        expression: "a_points - b_points + home_edge",
        horizon: 1,
        periodLabel: null,
        aggregate: "sum",
        output: { label: `${A} win margin`, unit: "number" },
        target: { value: margin, direction: "above", label: margin === 0 ? "Win" : `Win by more than ${margin}` },
        matchup: cols,
        confidence: fewest >= 6 ? "high" : fewest >= 3 ? "medium" : "low",
        alternatives: [`Flip the question to see ${B}'s chances, or set a home-field edge.`],
        ...V2_NULLS,
      };
    }
  }

  // 1. Weighted pipeline
  if (probs.length && amounts.length) {
    const prob = preferMentioned(probs, q.mentioned)!;
    const amount = preferMentioned(amounts, q.mentioned)!;
    const u = unitOf(b, amount).unit;
    const unit = u === "number" ? "currency" : u;
    const noun = rowNounFor(b, "weighted-pipeline", amount.name);
    const w = windowOf(b);
    const dateCol = dateColumnOf(profiles);
    const k = w && dateCol ? countInWindow(dataset, dateCol.name, w) : n;
    const who =
      w && dateCol
        ? `each of your ${plural(k, noun)} with a ${dateCol.name} up to ${formatPeriod(w.end)} wins with its own ${prob.name}${k === n ? "" : `; the other ${n - k} fall outside ${w.phrase}`}`
        : `each of your ${plural(n, noun)} wins with its own ${prob.name}`;
    return {
      template: "weighted-pipeline",
      title: `Weighted pipeline — each ${noun} closes or it doesn't`,
      explanation: `In every simulated future, ${who}. A winning ${noun} brings in its ${amount.name}, give or take 10%, and ${noun}s tend to win or lose together a little. We add up the winners and repeat ${trialsText} times to show the full range of outcomes.`,
      assumptions: [],
      columns: { ...blankColumns(), label: label?.name ?? null, amount: amount.name, probability: prob.name },
      inputs: [],
      expression: null,
      horizon: null,
      periodLabel: null,
      aggregate: null,
      output: { label: `Total won ${humanize(amount.name)}`, unit },
      target: targetFrom(q, "above"),
      matchup: null,
      confidence: "high",
      alternatives: ["Uncertain-amount roll-up: ignore win chances and just add up every amount with some noise."],
      ...V2_NULLS,
    };
  }

  // 2. Three-point roll-up
  if (lows.length && modes.length && highs.length) {
    const low = lows[0];
    const mode = modes[0];
    const high = highs[0];
    const unit = unitOf(b, mode).unit;
    const isDuration = unit === "days";
    const noun = isDuration ? "task" : rowNounFor(b, "three-point-rollup");
    const target = targetFrom(q, isDuration ? "below" : "above", isDuration ? "Deadline" : null);
    const bm = boundsMeaningOf(b).value;
    const ends = bm === "absolute" ? "never beyond either" : `only 1 in ${bm === "p5-p95" ? 20 : 10} beats each end`;
    return {
      template: "three-point-rollup",
      title: `Three-point roll-up — every ${noun} has a best, likely and worst case`,
      explanation: `Each of your ${plural(n, noun)} lands near its ${mode.name}, usually between its ${low.name} and ${high.name} (${ends}). In every simulated future we pick a value for each one and add them all up; ${noun}s tend to run over together a little. Repeating this ${trialsText} times shows the full range ${isDuration ? "the whole project could take" : "the total could land in"}.`,
      assumptions: [isDuration ? "Tasks happen one after another, so their durations add up." : "The total is the sum of every row."],
      columns: { ...blankColumns(), label: label?.name ?? null, low: low.name, mode: mode.name, high: high.name },
      inputs: [],
      expression: null,
      horizon: null,
      periodLabel: null,
      aggregate: null,
      output: { label: isDuration ? "Total project duration" : `Total ${humanize(mode.name)}`, unit },
      target,
      matchup: null,
      confidence: "high",
      alternatives: ["Use a triangular shape instead of PERT if extreme outcomes deserve more weight."],
      ...V2_NULLS,
    };
  }

  // 3. Lead-time demand (compound: the sum of L daily demands, ADR 0005)
  if (quantities.length && durations.length) {
    const demand = preferMentioned(quantities, q.mentioned)!;
    const lead = preferMentioned(durations, q.mentioned)!;
    let target = targetFrom(q, "above", "Stock on hand");
    const assumptions: string[] = [];
    if (!target) {
      const rop = approxReorderPoint(numbersOf(dataset, demand.name), numbersOf(dataset, lead.name), V2_DEFAULTS.serviceTarget);
      target = { value: rop, direction: "above", label: "Stock on hand" };
      assumptions.push(`You didn't say how much stock you hold, so we started near the stock that covers 95% of waits (about ${fmtInt(rop)} units); change it below.`);
    }
    const dm = dailyMethodFor(b, demand.name, lead.name).method;
    return {
      template: "lead-time-demand",
      title: "Lead-time demand — will your stock cover the wait for the next delivery?",
      explanation: `In every simulated future we pick a lead time from your ${lead.name} history and add up that many days of ${demand.name}${dm === "iid" ? ", each day drawn on its own" : dm === "block" ? ", replaying runs of real days so busy stretches stay together" : ", following the day-to-day pattern in your history"}. A stockout happens when that total is more than the stock you hold. Repeating this ${trialsText} times shows how often that happens.`,
      assumptions,
      columns: blankColumns(),
      inputs: [
        { id: "demand", label: humanize(demand.name), column: demand.name, distribution: "auto" },
        { id: "lead_time", label: humanize(lead.name), column: lead.name, distribution: "auto" },
      ],
      expression: null,
      horizon: null,
      periodLabel: "day",
      aggregate: null,
      output: { label: "Demand during lead time", unit: "units" },
      target,
      matchup: null,
      confidence: q.target !== undefined ? "high" : "medium",
      alternatives: ["Period projection: total demand over the next N days instead of one lead time."],
      ...V2_NULLS,
    };
  }

  // 4. Period projection — unless the rows are items rather than periods (a hint says so, or many rows share a date
  // and each row is named, like deals with a close month).
  const valueCols = numeric.filter((p) => !p.roles.includes("period") && !p.roles.includes("probability"));
  const rm = hintsOf(b, "rowMeaning")[0];
  const tp0 = timeProfileOf(b);
  const itemRows = rm
    ? rm.is === "item"
    : !!tp0 && tp0.distinct < 0.8 * tp0.count && !!label && (label.type === "text" || label.type === "id") && amounts.length > 0;
  if (rm) use(b, rm);
  if (periods.length && valueCols.length && !itemRows) {
    const tp = timeProfileOf(b);
    const { g } = grainOf(b, tp);
    const calendarCol = tp && tp.type === "date" && tp.calendar !== false ? tp.name : undefined;
    const { horizon } = horizonOf(b, g, calendarCol);
    const revenue = valueCols.find((p) => REVENUE_RE.test(p.name.toLowerCase()));
    const cost = valueCols.find((p) => COST_RE.test(p.name.toLowerCase()));
    const wantsProfit = PROFIT_RE.test(text);
    const pl = plural(horizon, g);
    const one = horizon === 1;
    const how = tp ? `from the growth and ups and downs in your ${plural(n, g)} of history` : `from your ${n} past ${g}s`;
    if (wantsProfit && revenue && cost) {
      const rid = toInputId(revenue.name);
      let cid = toInputId(cost.name);
      if (cid === rid) cid = `${cid}_2`;
      const u = unitOf(b, revenue).unit;
      const unit = u === "number" ? "currency" : u;
      return {
        template: "period-projection",
        title: `Period projection — ${humanize(revenue.name)} minus ${humanize(cost.name)} ${one ? `next ${g}` : `over ${pl}`}`,
        explanation: one
          ? `We project ${revenue.name} and ${cost.name} for the next ${g} ${how}, keeping them linked as they were, and take the difference. Repeating this ${trialsText} times shows how profit could turn out.`
          : `Each simulated ${g}, we project ${revenue.name} and ${cost.name} ${how}, keeping them linked as they were, and take the difference. Adding up ${pl} gives one possible future. Repeating this ${trialsText} times shows how profit could turn out.`,
        assumptions: [`Profit each ${g} is ${revenue.name} minus ${cost.name}.`],
        columns: blankColumns(),
        inputs: [
          { id: rid, label: humanize(revenue.name), column: revenue.name, distribution: "auto" },
          { id: cid, label: humanize(cost.name), column: cost.name, distribution: "auto" },
        ],
        expression: `${rid} - ${cid}`,
        horizon,
        periodLabel: g,
        aggregate: "sum",
        output: { label: one ? `Profit next ${g}` : `Total profit over ${pl}`, unit },
        target: targetFrom(q, "above"),
        matchup: null,
        confidence: "high",
        alternatives: [`Project ${revenue.name} alone over the same horizon.`],
        ...V2_NULLS,
      };
    }
    const scored = valueCols.filter((p) => mentionScore(p, q.mentioned) > 0);
    const col = preferMentioned(scored, q.mentioned) ?? valueCols.find((p) => p.roles.includes("amount")) ?? valueCols[0];
    const id = toInputId(col.name);
    const stock = isStock(b, [col.name]).stock;
    return {
      template: "period-projection",
      title: `Period projection — ${humanize(col.name)} ${one ? `next ${g}` : `${stock ? "after" : "over"} ${pl}`}`,
      explanation: one
        ? `We project ${col.name} for the next ${g} ${how}. Repeating this ${trialsText} times shows the range it could land in.`
        : `Each simulated ${g}, we project ${col.name} ${how}. ${stock ? `Its value at the end of ${pl}` : `Adding up ${pl}`} gives one possible future. Repeating this ${trialsText} times shows the range ${stock ? "it" : "the total"} could land in.`,
      assumptions: [],
      columns: blankColumns(),
      inputs: [{ id, label: humanize(col.name), column: col.name, distribution: "auto" }],
      expression: id,
      horizon,
      periodLabel: g,
      aggregate: null,
      output: {
        label: (one ? `${humanize(col.name)} next ${g}` : `${stock ? "" : "Total "}${humanize(col.name)} ${stock ? "after" : "over"} ${pl}`).replace(/^./, (c) => c.toUpperCase()),
        unit: unitOf(b, col).unit,
      },
      target: targetFrom(q, "above"),
      matchup: null,
      confidence: scored.length ? "high" : "medium",
      alternatives:
        revenue && cost ? [`Profit: ${revenue.name} minus ${cost.name} over the same horizon.`] : ["Single metric: the spread of one period instead of a total."],
      ...V2_NULLS,
    };
  }

  // 5. Uncertain-amount roll-up
  if (amounts.length && !probs.length) {
    const amount = preferMentioned(amounts, q.mentioned)!;
    const unit = unitOf(b, amount).unit;
    const noun = rowNounFor(b, "uncertain-amount-rollup", amount.name);
    return {
      template: "uncertain-amount-rollup",
      title: "Uncertain amounts — each value could be a little higher or lower",
      explanation: `Each of your ${plural(n, noun)} is worth about its ${amount.name}, give or take 10%, and the amounts tend to move together a little. In every simulated future we nudge each amount up or down and add them all up. Repeating this ${trialsText} times shows the range the total could land in.`,
      assumptions: [],
      columns: { ...blankColumns(), label: label?.name ?? null, amount: amount.name },
      inputs: [],
      expression: null,
      horizon: null,
      periodLabel: null,
      aggregate: null,
      output: { label: `Total ${humanize(amount.name)}`, unit },
      target: targetFrom(q, "above"),
      matchup: null,
      confidence: "medium",
      alternatives: ["Single metric: the spread of one typical value instead of the total."],
      ...V2_NULLS,
    };
  }

  // 6. Single metric
  const col = preferMentioned(numeric, q.mentioned);
  if (!col) throw new ProposalBuildError("We couldn't find any numeric columns to model. Check the header row, or try a sample.");
  const id = toInputId(col.name);
  return {
    template: "single-metric",
    title: `Single metric — the likely range of ${humanize(col.name)}`,
    explanation: `We learn the typical range of ${col.name} from your ${n} rows. In every simulated future we draw one plausible value. Repeating this ${trialsText} times shows the spread of outcomes and how likely each one is.`,
    assumptions: [`Future values of ${col.name} look like past ones.`],
    columns: blankColumns(),
    inputs: [{ id, label: humanize(col.name), column: col.name, distribution: "auto" }],
    expression: id,
    horizon: 1,
    periodLabel: null,
    aggregate: "sum",
    output: { label: humanize(col.name), unit: unitOf(b, col).unit },
    target: targetFrom(q, "above"),
    matchup: null,
    confidence: "low",
    alternatives: ["Add a date column to project over time, or a probability column for a weighted pipeline."],
    ...V2_NULLS,
  };
}

/**
 * The offline proposer. `dataset` is the prepared dataset (prepare(raw, { prep, hints })), `profiles` its profiles
 * with the user's column settings applied, `prep` its PrepReport. `validation` is filled later by the worker's
 * assess step (and `checks`/grade refreshed then and after each run).
 */
export function proposeModel(question: string, dataset: Dataset, profiles: ColumnProfile[], context?: DataContext, prep?: PrepReport, specPrep?: SpecPrep): Proposal {
  const b = makeBuild(null, dataset, profiles, { question, ...(context ? { context } : {}), ...(prep ? { prep } : {}), ...(specPrep ? { specPrep } : {}) });
  const choice = heuristicChoice(b);
  const built = buildWith(b, choice);
  return {
    spec: built.spec,
    confidence: choice.confidence,
    alternatives: choice.alternatives,
    source: "heuristic",
    prep: built.prep,
    fits: built.fits,
    checks: built.checks,
    notesUsed: built.notesUsed,
    hints: built.hints,
    // validation: filled by assessModel (worker) — holdout and calibration need the worker.
  };
}
