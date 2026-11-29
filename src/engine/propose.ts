/**
 * Heuristic (offline) proposer: question + dataset + profiles → Proposal.
 * The judgement calls are expressed as a `ProposalChoice` (the same shape Claude returns);
 * `buildSpecFromChoice` turns any choice into a full ModelSpec, so both engines share it.
 * Owner: ai-model-proposer. Does not import src/data or other engine modules, except the college-football
 * rating model in ./sports (owner: sports-analytics-modeler), used when the dataset carries "cfb-matchup" meta.
 */
import { SPEC_VERSION } from "./types";
import type {
  CellValue,
  ColumnProfile,
  Dataset,
  Distribution,
  ModelSpec,
  NumericStats,
  Proposal,
  TemplateId,
  Unit,
  VariableInput,
  VariablesModel,
} from "./types";
import { defaultParameters, INPUT_ID_RE, type ProposalChoice } from "./spec";
import { cfbChoice, cfbModelForChoice, readCfbMeta } from "./sports/specs";

export const DEFAULT_TRIALS = 10_000;
export const DEFAULT_SEED = 42;
export const DEFAULT_AMOUNT_CV = 0.1;
const CORRELATION_THRESHOLD = 0.3;

// ---------- Question parsing ----------

export interface ParsedQuestion {
  target?: number;
  direction?: "above" | "below";
  horizon?: number;
  periodWord?: string;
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

export function parseQuestion(q: string): ParsedQuestion {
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
  const pick = targets.find((t) => t.strong) ?? targets.find((t) => !t.percent) ?? targets[0];
  if (pick) {
    result.target = pick.percent ? pick.value / 100 : pick.value;
    result.direction = directionBefore(text, pick.index) ?? directionAfter(text, pick.end) ?? directionAnywhere(text);
  } else {
    result.direction = directionAnywhere(text);
  }
  if (result.direction === undefined) delete result.direction;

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
    const s = v.replace(/[$£€,%\s]/g, "");
    if (s === "") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Pearson correlation over rows where both columns are numeric; 0 when undefined. */
export function pearson(rows: Record<string, CellValue>[], a: string, b: string): number {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const r of rows) {
    const x = toNum(r[a]);
    const y = toNum(r[b]);
    if (x !== null && y !== null) {
      xs.push(x);
      ys.push(y);
    }
  }
  const n = xs.length;
  if (n < 3) return 0;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx === 0 || syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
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

export function toInputId(name: string): string {
  let id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!id || !/^[a-z_]/.test(id)) id = `x_${id}`;
  if (["min", "max", "abs"].includes(id)) id = `${id}_value`;
  return id;
}

function unitFor(p: ColumnProfile | undefined): Unit {
  if (!p) return "number";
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

// ---------- Default distributions ----------

export function defaultDistribution(
  stats: NumericStats,
  column: string,
): { dist: Distribution; reason: string } {
  const col = column;
  if (stats.count < 8) {
    if (stats.min === stats.max)
      return { dist: { type: "constant", value: stats.min }, reason: `${col} has the same value in every row, so we kept it fixed.` };
    return {
      dist: { type: "triangular", min: stats.min, mode: Math.min(Math.max(stats.p50, stats.min), stats.max), max: stats.max },
      reason: `${col} has only ${stats.count} values, so we used a simple low–typical–high shape from them.`,
    };
  }
  if (stats.sd === 0)
    return { dist: { type: "constant", value: stats.mean }, reason: `${col} never changes, so we kept it fixed.` };
  if (stats.min >= 0 && stats.skew > 0.75 && stats.mean > 0)
    return {
      dist: { type: "lognormal", mean: round(stats.mean), sd: round(stats.sd) },
      reason: `${col} has a long tail of high values, so we used a right-skewed (lognormal) curve.`,
    };
  return {
    dist: { type: "normal", mean: round(stats.mean), sd: round(stats.sd), truncateAtZero: stats.min >= 0 ? true : undefined },
    reason:
      stats.min >= 0
        ? `${col} looks roughly symmetric, so we used a bell curve that never goes below zero.`
        : `${col} looks roughly symmetric, so we used a bell curve.`,
  };
}

function cleanDist(d: Distribution): Distribution {
  if (d.type === "normal" && d.truncateAtZero === undefined) return { type: "normal", mean: d.mean, sd: d.sd };
  return d;
}

export function defaultRange(stats: NumericStats): { min: number; max: number } {
  const lo = stats.min < 0 ? -niceCeil(-stats.min * 2) : 0;
  let hi = niceCeil(Math.max(stats.max * 2, stats.mean + 4 * stats.sd, 0));
  if (!(hi > lo)) hi = lo + niceCeil(Math.max(1, Math.abs(lo)));
  return { min: lo, max: hi };
}

// ---------- Builders (shared with the Netlify function) ----------

export class ProposalBuildError extends Error {}

function profileOf(profiles: ColumnProfile[], name: string | null | undefined, field: string, numeric = true): ColumnProfile | undefined {
  if (name === null || name === undefined || name === "") return undefined;
  const p = profiles.find((x) => x.name === name);
  if (!p) throw new ProposalBuildError(`${field}: column "${name}" is not in the data.`);
  if (numeric && !p.numeric) throw new ProposalBuildError(`${field}: column "${name}" has no numbers.`);
  return p;
}

function inputDistribution(
  p: ColumnProfile,
  pref: ProposalChoice["inputs"][number]["distribution"],
): { dist: Distribution; reason: string } {
  const stats = p.numeric!;
  if (pref === "empirical")
    return { dist: { type: "empirical", column: p.name }, reason: `${p.name} is replayed straight from your history.` };
  if (pref === "triangular" && stats.min < stats.max)
    return {
      dist: { type: "triangular", min: stats.min, mode: Math.min(Math.max(stats.p50, stats.min), stats.max), max: stats.max },
      reason: `${p.name} uses a low–typical–high shape from its smallest, middle and largest values.`,
    };
  if (pref === "lognormal" && stats.mean > 0 && stats.min >= 0)
    return { dist: { type: "lognormal", mean: round(stats.mean), sd: round(stats.sd) }, reason: `${p.name} uses a right-skewed (lognormal) curve.` };
  if (pref === "normal" && stats.sd > 0)
    return {
      dist: { type: "normal", mean: round(stats.mean), sd: round(stats.sd), truncateAtZero: stats.min >= 0 ? true : undefined },
      reason: `${p.name} uses a bell curve around its average.`,
    };
  return defaultDistribution(stats, p.name);
}

// ---------- Matchup (two teams, game-by-game scores) ----------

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
        dist: { type: "normal", mean: round((A.pf.mean + B.pa.mean) / 2), sd: round(sdOf(A.pf, B.pa)), truncateAtZero: true },
        unit: "number",
        range,
      },
      {
        id: "b_points",
        label: `${c.teamB} points`,
        column: c.pointsFor,
        dist: { type: "normal", mean: round((B.pf.mean + A.pa.mean) / 2), sd: round(sdOf(B.pf, A.pa)), truncateAtZero: true },
        unit: "number",
        range,
      },
      { id: "home_edge", label: `Home-field edge for ${c.teamA}`, dist: { type: "constant", value: 0 }, unit: "number", range: { min: -10, max: 10 } },
    ],
    expression: "a_points - b_points + home_edge",
    horizon: 1,
    aggregate: "sum",
    sampling: "independent",
  };
}

/** Turn a choice (heuristic or Claude) into a full, runnable ModelSpec. Throws ProposalBuildError on bad columns. */
export function buildSpecFromChoice(choice: ProposalChoice, dataset: Dataset, profiles: ColumnProfile[]): ModelSpec {
  const assumptions = [...choice.assumptions];
  let model: ModelSpec["model"];
  const rowsTemplates: TemplateId[] = ["weighted-pipeline", "three-point-rollup", "uncertain-amount-rollup"];

  const cfb = readCfbMeta(dataset);
  if (cfb && choice.matchup && (choice.template === "matchup" || choice.template === "single-metric")) {
    // Opponent-adjusted rating model (whole-season fit carried in dataset.meta); single-metric = total points.
    const names = [cfb.teams.a.name, cfb.teams.b.name];
    if (!names.includes(choice.matchup.teamA) || !names.includes(choice.matchup.teamB) || choice.matchup.teamA === choice.matchup.teamB)
      throw new ProposalBuildError(`matchup: teams must be ${names[0]} and ${names[1]}.`);
    model = cfbModelForChoice(choice, cfb);
  } else if (choice.template === "matchup") {
    if (!choice.matchup) throw new ProposalBuildError("matchup needs the team, points-for and points-against columns.");
    model = buildMatchupModel(choice.matchup, dataset, profiles, assumptions);
    assumptions.push("Scores aren't adjusted for opponent strength: a team that played a soft schedule looks better than it is.");
  } else if (rowsTemplates.includes(choice.template)) {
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
    model = {
      kind: "rows",
      ...(label ? { labelColumn: label.name } : {}),
      ...(amount && !threePoint ? { amountColumn: amount.name } : {}),
      ...(probability ? { probabilityColumn: probability.name } : {}),
      ...(threePoint ? { lowColumn: low!.name, modeColumn: mode!.name, highColumn: high!.name } : {}),
      threePointShape: "pert",
      amountCv: DEFAULT_AMOUNT_CV,
      probabilityMultiplier: 1,
    };
  } else {
    if (choice.inputs.length === 0) throw new ProposalBuildError(`${choice.template} needs at least one input.`);
    const inputs: VariableInput[] = choice.inputs.map((ci, i) => {
      if (!INPUT_ID_RE.test(ci.id)) throw new ProposalBuildError(`inputs.${i}.id: "${ci.id}" must look like lower_snake_case.`);
      const p = profileOf(profiles, ci.column, `inputs.${i}.column`);
      if (!p) throw new ProposalBuildError(`inputs.${i}.column is required.`);
      const { dist, reason } = inputDistribution(p, ci.distribution);
      assumptions.push(reason);
      return {
        id: ci.id,
        label: ci.label || humanize(p.name),
        column: p.name,
        dist: cleanDist(dist),
        unit: unitFor(p),
        range: defaultRange(p.numeric!),
      };
    });
    const withCols = inputs.filter((i) => i.column !== undefined);
    let correlated: [string, string, number] | undefined;
    for (let i = 0; i < withCols.length && !correlated; i++)
      for (let j = i + 1; j < withCols.length && !correlated; j++) {
        const r = pearson(dataset.rows, withCols[i].column!, withCols[j].column!);
        if (Math.abs(r) > CORRELATION_THRESHOLD) correlated = [withCols[i].column!, withCols[j].column!, r];
      }
    if (correlated)
      assumptions.push(
        `${correlated[0]} and ${correlated[1]} tend to move together (r = ${correlated[2].toFixed(2)}), so each period replays a whole past row to keep them in step.`,
      );
    else if (withCols.length > 1) assumptions.push("The inputs don't move together much in your data, so each is drawn on its own.");
    const horizonDefault = choice.template === "period-projection" ? 12 : 1;
    const vm: VariablesModel = {
      kind: "variables",
      inputs,
      expression: (choice.expression ?? inputs[0].id).trim(),
      horizon: Math.max(1, Math.round(choice.horizon ?? horizonDefault)),
      ...(choice.periodLabel ? { periodLabel: choice.periodLabel } : {}),
      aggregate: choice.aggregate ?? "sum",
      sampling: correlated ? "bootstrapRows" : "independent",
    };
    model = vm;
  }

  const spec: ModelSpec = {
    version: SPEC_VERSION,
    template: choice.template,
    title: choice.title,
    explanation: choice.explanation,
    assumptions,
    model,
    output: { label: choice.output.label, unit: choice.output.unit },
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
  };
  spec.parameters = defaultParameters(spec);
  return spec;
}

// ---------- Heuristic choice ----------

const PROFIT_RE = /\b(profit|profits|margin|margins|net|earnings|cash ?flow|surplus|bottom line)\b/;
const REVENUE_RE = /revenue|sales|income|turnover|bookings|receipts/;
const COST_RE = /cost|expense|spend|cogs|opex|outgoing|payroll|overhead/;

function rowNoun(dataset: Dataset, amountCol?: string, template?: TemplateId): string {
  const hay = `${dataset.name} ${dataset.columns.join(" ")} ${amountCol ?? ""}`.toLowerCase();
  if (/deal|opportunit|pipeline/.test(hay)) return "deals";
  if (template === "three-point-rollup" || /task|estimate|project/.test(hay)) return "tasks";
  if (/risk/.test(hay)) return "risks";
  return "items";
}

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

function heuristicChoice(question: string, dataset: Dataset, profiles: ColumnProfile[]): ProposalChoice {
  const q = parseQuestion(question);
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
      };
    }
  }

  // 1. Weighted pipeline
  if (probs.length && amounts.length) {
    const prob = preferMentioned(probs, q.mentioned)!;
    const amount = preferMentioned(amounts, q.mentioned)!;
    const unit = unitFor(amount) === "number" ? "currency" : unitFor(amount);
    const noun = rowNoun(dataset, amount.name, "weighted-pipeline");
    const target = targetFrom(q, "above");
    return {
      template: "weighted-pipeline",
      title: `Weighted pipeline — each ${noun.replace(/s$/, "")} closes or it doesn't`,
      explanation: `In every trial, each of your ${n} ${noun} wins with its own ${prob.name}. A winning ${noun.replace(/s$/, "")} brings in its ${amount.name}, give or take 10%. We add up the winners and repeat ${trialsText} times to show the full range of outcomes.`,
      assumptions: [
        `Each ${noun.replace(/s$/, "")} wins or loses independently of the others.`,
        `${prob.name} is taken as recorded; use the probability adjustment if it feels optimistic.`,
        `A won ${noun.replace(/s$/, "")} may land 10% above or below its ${amount.name} (one typical swing).`,
      ],
      columns: { ...blankColumns(), label: label?.name ?? null, amount: amount.name, probability: prob.name },
      inputs: [],
      expression: null,
      horizon: null,
      periodLabel: null,
      aggregate: null,
      output: { label: `Total won ${humanize(amount.name)}`, unit },
      target,
      matchup: null,
      confidence: "high",
      alternatives: ["Uncertain-amount roll-up: ignore win chances and just add up every amount with some noise."],
    };
  }

  // 2. Three-point roll-up
  if (lows.length && modes.length && highs.length) {
    const low = lows[0];
    const mode = modes[0];
    const high = highs[0];
    const unit = unitFor(mode);
    const isDuration = unit === "days";
    const target = targetFrom(q, isDuration ? "below" : "above", isDuration ? "Deadline" : null);
    return {
      template: "three-point-rollup",
      title: `Three-point roll-up — every ${isDuration ? "task" : "item"} has a best, likely and worst case`,
      explanation: `Each of your ${n} ${isDuration ? "tasks" : "items"} lands somewhere between its ${low.name} and ${high.name}, most often near its ${mode.name}. In every trial we pick a value for each one and add them all up. Repeating this ${trialsText} times shows the full range ${isDuration ? "the whole project could take" : "the total could land in"}.`,
      assumptions: [
        isDuration ? "Tasks happen one after another, so their durations add up." : "The total is the sum of every row.",
        "Each estimate is independent: one running late doesn't make another run late.",
        "Values follow a smooth PERT curve that leans towards the most likely estimate.",
      ],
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
    };
  }

  // 3. Lead-time demand
  if (quantities.length && durations.length) {
    const demand = preferMentioned(quantities, q.mentioned)!;
    const lead = preferMentioned(durations, q.mentioned)!;
    const ds = demand.numeric!;
    const ls = lead.numeric!;
    let target = targetFrom(q, "above", "Stock on hand");
    const assumptions = [
      `Each simulated reorder waits one ${lead.name} and sees one typical ${demand.name} per day of it.`,
    ];
    if (!target) {
      const guess = niceCeil(ds.mean * ls.mean * 1.25);
      target = { value: guess, direction: "above", label: "Stock on hand" };
      assumptions.push(`You didn't say how much stock you hold, so we started with ${fmtInt(guess)} units — change it below.`);
    }
    return {
      template: "lead-time-demand",
      title: "Lead-time demand — will your stock cover the wait for the next delivery?",
      explanation: `A stockout happens when demand during the lead time is more than the stock you hold. In every trial we pick a daily ${demand.name} and a ${lead.name} from your history and multiply them. Repeating this ${trialsText} times shows how often demand would beat your stock.`,
      assumptions,
      columns: blankColumns(),
      inputs: [
        { id: "demand", label: humanize(demand.name), column: demand.name, distribution: "auto" },
        { id: "lead_time", label: humanize(lead.name), column: lead.name, distribution: "auto" },
      ],
      expression: "demand * lead_time",
      horizon: 1,
      periodLabel: null,
      aggregate: "sum",
      output: { label: "Demand during lead time", unit: "units" },
      target,
      matchup: null,
      confidence: q.target !== undefined ? "high" : "medium",
      alternatives: ["Period projection: total demand over the next N days instead of one lead time."],
    };
  }

  // 4. Period projection
  const valueCols = numeric.filter((p) => !p.roles.includes("period") && !p.roles.includes("probability"));
  if (periods.length && valueCols.length) {
    const period = periods[0];
    const periodLabel =
      q.periodWord ??
      (/month/.test(period.name) ? "month" : /week/.test(period.name) ? "week" : /quarter/.test(period.name) ? "quarter" : /year/.test(period.name) ? "year" : /date|day/.test(period.name) ? "day" : "period");
    const horizon = q.horizon ?? 12;
    const revenue = valueCols.find((p) => REVENUE_RE.test(p.name.toLowerCase()));
    const cost = valueCols.find((p) => COST_RE.test(p.name.toLowerCase()));
    const wantsProfit = PROFIT_RE.test(text);
    const pl = `${horizon} ${periodLabel}${horizon === 1 ? "" : "s"}`;
    if (wantsProfit && revenue && cost) {
      const rid = toInputId(revenue.name);
      let cid = toInputId(cost.name);
      if (cid === rid) cid = `${cid}_2`;
      const unit = unitFor(revenue) === "number" ? "currency" : unitFor(revenue);
      return {
        template: "period-projection",
        title: `Period projection — ${humanize(revenue.name)} minus ${humanize(cost.name)} over ${pl}`,
        explanation: `Each simulated ${periodLabel}, we draw ${revenue.name} and ${cost.name} figures based on your ${n} past ${periodLabel}s and take the difference. Adding up ${pl} gives one possible future. Repeating this ${trialsText} times shows how profit could turn out.`,
        assumptions: [
          `The next ${pl} behave like the past ${n}: no new trend or one-off shocks.`,
          `Profit each ${periodLabel} is ${revenue.name} minus ${cost.name}.`,
        ],
        columns: blankColumns(),
        inputs: [
          { id: rid, label: humanize(revenue.name), column: revenue.name, distribution: "auto" },
          { id: cid, label: humanize(cost.name), column: cost.name, distribution: "auto" },
        ],
        expression: `${rid} - ${cid}`,
        horizon,
        periodLabel,
        aggregate: "sum",
        output: { label: `Total profit over ${pl}`, unit },
        target: targetFrom(q, "above"),
        matchup: null,
        confidence: "high",
        alternatives: [`Project ${revenue.name} alone over the same horizon.`],
      };
    }
    const scored = valueCols.filter((p) => mentionScore(p, q.mentioned) > 0);
    const col = preferMentioned(scored, q.mentioned) ?? valueCols.find((p) => p.roles.includes("amount")) ?? valueCols[0];
    const id = toInputId(col.name);
    return {
      template: "period-projection",
      title: `Period projection — ${humanize(col.name)} over ${pl}`,
      explanation: `Each simulated ${periodLabel}, we draw a ${col.name} based on your ${n} past ${periodLabel}s. Adding up ${pl} gives one possible future. Repeating this ${trialsText} times shows the range the total could land in.`,
      assumptions: [`The next ${pl} behave like the past ${n}: no new trend or one-off shocks.`],
      columns: blankColumns(),
      inputs: [{ id, label: humanize(col.name), column: col.name, distribution: "auto" }],
      expression: id,
      horizon,
      periodLabel,
      aggregate: "sum",
      output: { label: `Total ${humanize(col.name)} over ${pl}`, unit: unitFor(col) },
      target: targetFrom(q, "above"),
      matchup: null,
      confidence: scored.length ? "high" : "medium",
      alternatives:
        revenue && cost ? [`Profit: ${revenue.name} minus ${cost.name} over the same horizon.`] : ["Single metric: the spread of one period instead of a total."],
    };
  }

  // 5. Uncertain-amount roll-up
  if (amounts.length && !probs.length) {
    const amount = preferMentioned(amounts, q.mentioned)!;
    const unit = unitFor(amount);
    const noun = rowNoun(dataset, amount.name, "uncertain-amount-rollup");
    return {
      template: "uncertain-amount-rollup",
      title: "Uncertain amounts — each value could be a little higher or lower",
      explanation: `Each of your ${n} ${noun} is worth about its ${amount.name}, give or take 10%. In every trial we nudge each amount up or down and add them all up. Repeating this ${trialsText} times shows the range the total could land in.`,
      assumptions: [
        `Each ${amount.name} may land 10% above or below what's recorded (one typical swing).`,
        "Rows vary independently of each other.",
      ],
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
    };
  }

  // 6. Single metric
  const col = preferMentioned(numeric, q.mentioned);
  if (!col) throw new ProposalBuildError("We couldn't find any numeric columns to model. Check the header row, or try a sample.");
  const id = toInputId(col.name);
  return {
    template: "single-metric",
    title: `Single metric — the likely range of ${humanize(col.name)}`,
    explanation: `We learn the typical range of ${col.name} from your ${n} rows. In every trial we draw one plausible value. Repeating this ${trialsText} times shows the spread of outcomes and how likely each one is.`,
    assumptions: [`Future values of ${col.name} look like past ones.`],
    columns: blankColumns(),
    inputs: [{ id, label: humanize(col.name), column: col.name, distribution: "auto" }],
    expression: id,
    horizon: 1,
    periodLabel: null,
    aggregate: "sum",
    output: { label: humanize(col.name), unit: unitFor(col) },
    target: targetFrom(q, "above"),
    matchup: null,
    confidence: "low",
    alternatives: ["Add a date column to project over time, or a probability column for a weighted pipeline."],
  };
}

export function proposeModel(question: string, dataset: Dataset, profiles: ColumnProfile[]): Proposal {
  const choice = heuristicChoice(question, dataset, profiles);
  const spec = buildSpecFromChoice(choice, dataset, profiles);
  return { spec, confidence: choice.confidence, alternatives: choice.alternatives, source: "heuristic" };
}
