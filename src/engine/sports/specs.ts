/**
 * College-football matchup → ModelSpec pieces (owner: sports-analytics-modeler).
 * The game is a variables model on the existing contract:
 *   margin:  rating_edge ~ N(a(r_A − r_B), rating SD) + home_edge (constant HFA × site) + noise ~ N(0, σ)
 *   total:   expected_total ~ N(μ_T, SD of μ̂_T) + noise_total ~ N(0, σ_T)
 * Inputs come from `Dataset.meta` (kind "cfb-matchup", built by src/data/sources/collegeFootball.ts).
 */
import type { ProposalChoice } from "../spec";
import type { Dataset, ModelSpec, VariablesModel } from "../types";
import { formatAsOfDate } from "./format";
import { CFB_LIMITATIONS, predictPair, TOTAL_RANGE_NOTE } from "./predict";
import { pairContext } from "./ratings";
import type { GamePrediction, PairContext, RatingsFit, Site } from "./types";

export const CFB_META_KIND = "cfb-matchup";

export interface CfbMatchupMeta {
  kind: typeof CFB_META_KIND;
  version: 1;
  season: number;
  source: "espn-live" | "fixture";
  /** When the underlying results were fetched (live) or saved (fixture). */
  asOf: string;
  fitThrough: string;
  gamesUsed: number;
  /** Team A's site if the caller knew it (+1 home, 0 neutral, −1 away); null → neutral until set. */
  site: Site | null;
  teams: { a: { id: string; name: string }; b: { id: string; name: string } };
  context: PairContext; // oriented A = teams.a
  model: { hfa: number; sigmaMargin: number; sigmaTotal: number; hyperparameters: string };
  /** Every FBS team, best first, for rank context in the UI. */
  table: { id: string; name: string; rank: number; rating: number; se: number; off: number; def: number; games: number }[];
  warnings: string[];
}

export function buildCfbMeta(
  fit: RatingsFit,
  a: { id: string; name: string },
  b: { id: string; name: string },
  info: { season: number; source: CfbMatchupMeta["source"]; asOf: string; site?: Site | null; warnings?: string[]; hyperparameters?: string },
): CfbMatchupMeta {
  const ctx = pairContext(fit, a.id, b.id);
  ctx.a.name = a.name;
  ctx.b.name = b.name;
  return {
    kind: CFB_META_KIND,
    version: 1,
    season: info.season,
    source: info.source,
    asOf: info.asOf,
    fitThrough: fit.fitThrough,
    gamesUsed: fit.gamesUsed,
    site: info.site ?? null,
    teams: { a, b },
    context: ctx,
    model: { hfa: fit.hfa, sigmaMargin: fit.sigmaMargin, sigmaTotal: fit.sigmaTotal, hyperparameters: info.hyperparameters ?? "" },
    table: fit.teams
      .filter((t) => t.teamId !== "FCS")
      .sort((x, y) => x.rank - y.rank)
      .map((t) => ({ id: t.teamId, name: t.name, rank: t.rank, rating: round1(t.rating), se: round1(t.se), off: round1(t.off), def: round1(t.def), games: t.games })),
    warnings: info.warnings ?? [],
  };
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** The CFB meta on a dataset, or null (wrong kind / missing / malformed). */
export function readCfbMeta(ds: Pick<Dataset, "meta"> | null | undefined): CfbMatchupMeta | null {
  const m = ds?.meta as Partial<CfbMatchupMeta> | undefined;
  if (!m || m.kind !== CFB_META_KIND || !m.context || !m.teams?.a || !m.teams?.b) return null;
  const c = m.context;
  if (![c.a?.rating, c.b?.rating, c.hfa, c.sigmaMargin, c.sigmaTotal, c.muTotal].every((x) => typeof x === "number" && Number.isFinite(x))) return null;
  return m as CfbMatchupMeta;
}

/** Swap the pair so that `aName` is team A. Site indices mirror (A home ↔ B home). */
export function orientContext(meta: CfbMatchupMeta, aName: string): { ctx: PairContext; site: Site; swapped: boolean } {
  const swapped = meta.teams.b.name === aName && meta.teams.a.name !== aName;
  const site0: Site = meta.site ?? 0;
  if (!swapped) return { ctx: meta.context, site: site0, swapped };
  const c = meta.context;
  return {
    ctx: { ...c, a: c.b, b: c.a, varEdge: [c.varEdge[2], c.varEdge[1], c.varEdge[0]] },
    site: (site0 === 0 ? 0 : -site0) as Site,
    swapped,
  };
}

// ---------- Question parsing (sports-specific bits) ----------

export interface CfbQuestion {
  market: "margin" | "total";
  /** Total-points line, if one was given. */
  totalLine?: number;
  totalDirection?: "above" | "below";
  /** Team-A margin threshold, if a signed spread ("+7" → −7) or a "lose by …" phrase was given. */
  spreadTarget?: number;
  /** "above" (default): P(margin > target). "below": P(margin < target), e.g. "lose by more than 7" → margin < −7. */
  spreadDirection?: "above" | "below";
  /**
   * Set for "by at least N" / "by N or more": the number as asked. Margins are whole numbers, so ≥ N is
   * simulated as > N − 0.5 (continuity correction) and `spreadTarget` carries the shifted value.
   */
  atLeast?: number;
  /**
   * Set for strict "win/lose by more than N" and "lose by fewer than N" on a whole N: the number as asked.
   * Whole-number margins make "more than 7" mean ≥ 8, so it is simulated as > 7.5 (`spreadTarget` is shifted).
   */
  strict?: number;
  /**
   * Simulated total threshold after the whole-number continuity correction ("over 52" → > 52.5, "at least 50"
   * → > 49.5, "under 48" → < 47.5, "no more than 45" → < 45.5). Absent for half-point lines and for sportsbook
   * "over/under N" lines, where a whole N is a push and the line is used as given.
   */
  totalCut?: number;
  /** "at least" / "at most" / "no more than": the total question includes the number itself. */
  totalInclusive?: boolean;
}

const BY_MARGIN_RE = /\bby\s+(?:more than|over|under|fewer than|less than|at least|\d)/;
const TOTAL_RE = /\b(totals?|combined?|combines|o\/u|over\/under|points scored|both teams score|total points)\b|\b(over|under)\s+\d/;

export function parseCfbQuestion(question: string): CfbQuestion {
  const q = question.toLowerCase();
  const isTotal = TOTAL_RE.test(q) && !BY_MARGIN_RE.test(q);
  if (isTotal) {
    // Last resort: the first 1–3 digit number ("total be 50 or more", "45 or fewer total points", "more than 52
    // combined"), so a stated line is never silently replaced by the model's own μ (statistician wave-5 fix).
    const m =
      /\b(over|under|total(?: points)?(?: of)?|o\/u)\s*(\d+(?:\.\d+)?)/.exec(q) ??
      /(\d+(?:\.\d+)?)\s*(?:total\s*)?points/.exec(q) ??
      /(?:^|[^\d.+-])(\d{1,3}(?:\.\d+)?)(?!\d)/.exec(q);
    const line = m ? Number(m[2] ?? m[1]) : undefined;
    const dir = totalDirection(q);
    if (line === undefined || !Number.isFinite(line)) return { market: "total", totalDirection: dir };
    // Whole-number totals: correct by half a point, unless it is a sportsbook O/U line (a whole line pushes).
    const bookLine = /\bo\/u\b|\bover\/under\b/.test(q);
    if (!Number.isInteger(line) || bookLine) return { market: "total", totalLine: line, totalDirection: dir };
    const inclusive = dir === "above" ? /\bat least\b|\bor more\b/.test(q) : /\bat most\b|\bno more than\b|\bor (?:fewer|less)\b/.test(q);
    const cut = dir === "above" ? (inclusive ? line - 0.5 : line + 0.5) : inclusive ? line + 0.5 : line - 0.5;
    return { market: "total", totalLine: line, totalDirection: dir, totalCut: cut, ...(inclusive ? { totalInclusive: true } : {}) };
  }
  const plus = /(?:^|[\s(])\+\s?(\d+(?:\.\d+)?)/.exec(q);
  if (plus) return { market: "margin", spreadTarget: -Number(plus[1]) };
  // "lose by fewer than 7" → margin > −7; "lose by more than 7" / "lose by 7 or more" → margin < −7.
  // (The generic question parser would read these as "win by more than 7", the opposite event.)
  // "at least N" / "N or more" means ≥ N: with whole-number margins that is > N − 0.5.
  const lose = /\bloses?\s+by\s+(fewer than|less than|under|more than|over|at least)?\s*(\d+(?:\.\d+)?)(\s*(?:points?\s*)?(?:\+|or more\b))?/.exec(q);
  if (lose) {
    const n = Number(lose[2]);
    const fewer = lose[1] === "fewer than" || lose[1] === "less than" || lose[1] === "under";
    if (!fewer && (lose[1] === "at least" || lose[3])) return { market: "margin", spreadTarget: -atLeastCut(n), spreadDirection: "below", atLeast: n };
    // Strict on a whole N: "lose by more than 7" = lose by ≥ 8 → margin < −7.5; "lose by fewer than 7" = margin ≥ −6 → > −6.5.
    if (Number.isInteger(n) && n > 0) return { market: "margin", spreadTarget: fewer ? -n + 0.5 : -n - 0.5, spreadDirection: fewer ? "above" : "below", strict: n };
    return { market: "margin", spreadTarget: -n, spreadDirection: fewer ? "above" : "below" };
  }
  const atl = /\bby\s+(?:at least\s+(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:points?\s*)?(?:\+|or more\b))/.exec(q);
  if (atl) {
    const n = Number(atl[1] ?? atl[2]);
    return { market: "margin", spreadTarget: atLeastCut(n), spreadDirection: "above", atLeast: n };
  }
  // "win/beat by more than N" on a whole N means ≥ N + 1: margin > N + 0.5. ("by under/fewer than N" for a win
  // is a range, 0 < margin < N, and is left to the generic parser.)
  const more = /\bby\s+(?:more than|over)\s+(\d+(?:\.\d+)?)/.exec(q);
  if (more) {
    const n = Number(more[1]);
    if (Number.isInteger(n) && n > 0) return { market: "margin", spreadTarget: n + 0.5, spreadDirection: "above", strict: n };
  }
  if (/\bloses?\b/.test(q)) return { market: "margin", spreadTarget: 0, spreadDirection: "below" };
  return { market: "margin" };
}

/** ≥ N on whole-number margins: > N − 0.5 (a half-point line such as 6.5 needs no correction). */
function atLeastCut(n: number): number {
  return Number.isInteger(n) ? n - 0.5 : n;
}

const fmtCut = (x: number) => String(Math.abs(x));

/**
 * One plain-language line explaining the half-point cut-off when a whole-number continuity correction was applied
 * (QA: "by more than 7" is shown as 7.5 without saying why). Null when no correction was made.
 */
export function wholeNumberNote(pq: CfbQuestion): string | null {
  if (pq.market === "total") {
    if (pq.totalCut === undefined || pq.totalLine === undefined) return null;
    const n = pq.totalLine;
    const cut = fmtCut(pq.totalCut);
    const above = pq.totalDirection !== "below";
    const phrase = above ? (pq.totalInclusive ? `at least ${n}` : `over ${n}`) : pq.totalInclusive ? `at most ${n}` : `under ${n}`;
    const means = above ? (pq.totalInclusive ? `${n} or more` : `${n + 1} or more`) : pq.totalInclusive ? `${n} or fewer` : `${n - 1} or fewer`;
    return `Scores are whole numbers, so '${phrase}' means a total of ${means} points — we use ${cut} as the cut-off.`;
  }
  if (pq.spreadTarget === undefined) return null;
  const cut = fmtCut(pq.spreadTarget);
  if (pq.atLeast !== undefined && Number.isInteger(pq.atLeast)) {
    const verb = pq.spreadDirection === "below" ? "lose" : "win";
    return `Scores are whole numbers, so '${verb} by at least ${pq.atLeast}' includes ${verb === "win" ? "winning" : "losing"} by exactly ${pq.atLeast} — we use ${cut} as the cut-off.`;
  }
  if (pq.strict !== undefined) {
    const n = pq.strict;
    if (pq.spreadDirection === "below")
      return `Scores are whole numbers, so 'lose by more than ${n}' means losing by ${n + 1} or more — we use ${cut} as the cut-off.`;
    if (pq.spreadTarget < 0)
      return `Scores are whole numbers, so 'lose by fewer than ${n}' means losing by ${n - 1} or less (or winning) — we use ${cut} as the cut-off.`;
    return `Scores are whole numbers, so 'more than ${n}' means winning by ${n + 1} or more — we use ${cut} as the cut-off.`;
  }
  return null;
}

/** Over unless the question only asks for fewer/less/under/at most ("over/under 52.5" stays over). */
function totalDirection(q: string): "above" | "below" {
  const below = /\b(under|fewer|less|below|at most)\b|\bno more than\b/.test(q);
  const above = /\b(over|above|more than|at least)\b/.test(q.replace(/\bno more than\b/g, ""));
  return below && !above ? "below" : "above";
}

// ---------- Choice + model builders ----------

const COLS = { teamColumn: "team", pointsFor: "points_for", pointsAgainst: "points_against" };

function sideWords(site: Site, a: string, b: string): string {
  return site === 1 ? `at ${a}` : site === -1 ? `at ${b}` : "on a neutral field";
}

function pctWord(p: number): string {
  return `${Math.round(p * 100)}%`;
}

/**
 * Whole-season backtest headline (2025, weeks 9+ and postseason; favourite-folded calibration, 70–80% bin).
 * Keep in sync with docs/research/college-football-model.md. Wording: copy.md `cfb.assume.backtest`.
 */
export const BACKTEST_NOTE =
  "We tested this on the 2025 season, week by week, using only games already played. It beat our old points-average model, and its 70–80% picks won about 79% of the time.";

/** More-details companion of BACKTEST_NOTE (copy.md `cfb.details.backtest`): the Brier numbers stay out of primary copy. */
export const BACKTEST_DETAILS =
  "Brier score 0.184 vs 0.198 for the points-average model (lower is better; 0.25 is a coin flip).";

function commonAssumptions(meta: CfbMatchupMeta, ctx: PairContext, p: GamePrediction): string[] {
  const out = [
    `Ratings come from all ${meta.gamesUsed} completed ${meta.season} games involving FBS teams (${meta.source === "fixture" ? "saved results" : "live results"} as of ${formatAsOfDate(meta.asOf)}), adjusted for opponent and venue.`,
    ...CFB_LIMITATIONS,
  ];
  const fewest = Math.min(ctx.a.games, ctx.b.games);
  if (fewest < 4 || p.parts.ratingSd > 6)
    out.push(`Early in the season ratings are uncertain (${fewest} game${fewest === 1 ? "" : "s"} played), so the range of outcomes is wider.`);
  out.push(BACKTEST_NOTE);
  return out;
}

export function cfbConfidence(ctx: PairContext): "high" | "medium" | "low" {
  const fewest = Math.min(ctx.a.games, ctx.b.games);
  return fewest >= 6 ? "high" : fewest >= 3 ? "medium" : "low";
}

/** Heuristic choice for a CFB matchup dataset (A = team named first in the question). */
export function cfbChoice(question: string, meta: CfbMatchupMeta, teamA: string, teamB: string, margin = 0): ProposalChoice {
  const pq = parseCfbQuestion(question);
  const { ctx, site } = orientContext(meta, teamA);
  const p = predictPair(ctx, site);
  const wholeNote = wholeNumberNote(pq);
  const base = {
    columns: { label: null, amount: null, probability: null, low: null, mode: null, high: null },
    inputs: [],
    horizon: 1,
    periodLabel: null,
    aggregate: "sum" as const,
    matchup: { ...COLS, teamA, teamB },
    confidence: cfbConfidence(ctx),
  };
  if (pq.market === "total") {
    const line = pq.totalLine ?? Math.floor(p.muTotal) + 0.5;
    const dir = pq.totalDirection ?? "above";
    const cut = pq.totalCut ?? line;
    const totalLabel = pq.totalInclusive ? `${dir === "above" ? "At least" : "At most"} ${line}` : `${dir === "above" ? "Over" : "Under"} ${line}`;
    return {
      ...base,
      template: "single-metric",
      title: `Total points — ${teamA} vs ${teamB}`,
      explanation: `Each team's scoring and defense are rated from every ${meta.season} FBS game, adjusted for who they played. Teams like these combine for about ${p.muTotal.toFixed(0)} points. Each simulated game adds game-day luck (about ${ctx.sigmaTotal.toFixed(0)} points either way) and the uncertainty left in the ratings. We play it ${"10,000"} times to see how often the total is ${totalLabel.toLowerCase()}.`,
      assumptions: [
        ...commonAssumptions(meta, ctx, p),
        "Home field changes who wins, not how many points are scored, so venue doesn't move the total.",
        TOTAL_RANGE_NOTE,
        ...(wholeNote ? [wholeNote] : []),
        ...(Number.isInteger(cut) ? [`A total of exactly ${cut} (a push) isn't counted separately.`] : []),
      ],
      expression: "expected_total + noise_total",
      output: { label: `Total points (${teamA} + ${teamB})`, unit: "number" },
      target: { value: cut, direction: dir, label: totalLabel },
      alternatives: [`Ask "What's the chance ${teamA} beats ${teamB}?" for the winner, or "by more than 7" for a spread.`],
    };
  }
  const value = pq.spreadTarget ?? margin;
  const direction = pq.spreadDirection ?? "above";
  const rel = ctx.a.rating - ctx.b.rating;
  return {
    ...base,
    template: "matchup",
    title: `Game simulation — ${teamA} vs ${teamB}`,
    explanation: `Ratings from every ${meta.season} FBS game, adjusted for opponent and venue, put ${teamA} ${Math.abs(rel).toFixed(1)} points ${rel >= 0 ? "better" : "worse"} than ${teamB} on a neutral field. Home field is worth about ${ctx.hfa.toFixed(1)} points. Each simulated game ${sideWords(site, teamA, teamB)} adds game-day luck and the uncertainty left in the ratings. A positive margin means ${teamA} wins; the ratings alone give ${teamA} a ${pctWord(p.pWinA)} chance.`,
    assumptions: [
      ...commonAssumptions(meta, ctx, p),
      ...(wholeNote ? [wholeNote] : []),
      ...(value !== 0 && Number.isInteger(value) ? [`A margin of exactly ${Math.abs(value)} (a push) isn't counted separately.`] : []),
    ],
    expression: "rating_edge + home_edge + noise",
    output: { label: `${teamA} win margin`, unit: "number" },
    target: {
      value,
      direction,
      label:
        pq.atLeast !== undefined
          ? `${direction === "below" ? "Lose" : "Win"} by at least ${pq.atLeast}`
          : pq.strict !== undefined
            ? direction === "below"
              ? `Lose by more than ${pq.strict}`
              : pq.spreadTarget !== undefined && pq.spreadTarget < 0
                ? `Lose by fewer than ${pq.strict} (or win)`
                : `Win by more than ${pq.strict}`
            : direction === "below"
          ? value === 0
            ? "Lose"
            : value < 0
              ? `Lose by more than ${-value}`
              : `Win by fewer than ${value} (or lose)`
          : value === 0
            ? "Win"
            : value > 0
              ? `Win by more than ${value}`
              : `Lose by fewer than ${-value} (or win)`,
    },
    alternatives: [`Ask about the total ("over 52.5 total points") for an over/under, or flip the teams to see ${teamB}'s side.`],
  };
}

/** Margin model for A vs B at `site`. Inputs: rating_edge, home_edge (constant; the venue slider), noise. */
export function buildCfbMarginModel(ctx: PairContext, site: Site): { model: VariablesModel; prediction: GamePrediction } {
  const p = predictPair(ctx, site);
  const edge = ctx.a.rating - ctx.b.rating;
  const ratingSd = p.parts.ratingSd;
  return {
    prediction: p,
    model: {
      kind: "variables",
      inputs: [
        {
          id: "rating_edge",
          label: `Rating edge: ${ctx.a.name} over ${ctx.b.name}`,
          dist: ratingSd > 0.05 ? { type: "normal", mean: r2(edge), sd: r2(ratingSd) } : { type: "constant", value: r2(edge) },
          unit: "number",
          range: { min: -60, max: 60 },
        },
        {
          id: "home_edge",
          label: `Home-field edge for ${ctx.a.name}`,
          dist: { type: "constant", value: r2(ctx.hfa * site) },
          unit: "number",
          range: { min: -10, max: 10 },
        },
        {
          id: "noise",
          label: "Game-day swing",
          dist: { type: "normal", mean: 0, sd: r2(ctx.sigmaMargin) },
          unit: "number",
          range: { min: -50, max: 50 },
        },
      ],
      expression: "rating_edge + home_edge + noise",
      horizon: 1,
      aggregate: "sum",
      dependence: { method: "independent", source: "default" },
      paramUncertainty: "off",
    },
  };
}

/** Total-points model. Inputs: expected_total (rating uncertainty), noise_total (game-day swing). */
export function buildCfbTotalModel(ctx: PairContext, site: Site): { model: VariablesModel; prediction: GamePrediction } {
  const p = predictPair(ctx, site);
  const sdMean = Math.sqrt(ctx.varTotalMean);
  return {
    prediction: p,
    model: {
      kind: "variables",
      inputs: [
        {
          id: "expected_total",
          label: `Expected total: ${ctx.a.name} + ${ctx.b.name}`,
          dist: sdMean > 0.05 ? { type: "normal", mean: r2(ctx.muTotal), sd: r2(sdMean) } : { type: "constant", value: r2(ctx.muTotal) },
          unit: "number",
          range: { min: 0, max: 120 },
        },
        {
          id: "noise_total",
          label: "Game-day scoring swing",
          dist: { type: "normal", mean: 0, sd: r2(ctx.sigmaTotal) },
          unit: "number",
          range: { min: -50, max: 50 },
        },
      ],
      expression: "expected_total + noise_total",
      horizon: 1,
      aggregate: "sum",
      dependence: { method: "independent", source: "default" },
      paramUncertainty: "off",
    },
  };
}

/** Build the model for a CFB choice (template "matchup" → margin, "single-metric" → total). */
export function cfbModelForChoice(choice: ProposalChoice, meta: CfbMatchupMeta): VariablesModel {
  const teamA = choice.matchup?.teamA ?? meta.teams.a.name;
  const { ctx, site } = orientContext(meta, teamA);
  return choice.template === "single-metric" ? buildCfbTotalModel(ctx, site).model : buildCfbMarginModel(ctx, site).model;
}

/** Is this spec a CFB rating-model spec, and which teams/market? For the UI (headline wording, venue). */
export function cfbSpecInfo(spec: ModelSpec): { market: "margin" | "total"; a: string; b: string } | null {
  if (spec.model.kind !== "variables") return null;
  const ids = spec.model.inputs.map((i) => i.id).join(",");
  if (spec.template === "matchup" && ids === "rating_edge,home_edge,noise") {
    const m = /^Rating edge: (.+) over (.+)$/.exec(spec.model.inputs[0].label);
    return m ? { market: "margin", a: m[1], b: m[2] } : null;
  }
  if (ids === "expected_total,noise_total") {
    const m = /^Expected total: (.+) \+ (.+)$/.exec(spec.model.inputs[0].label);
    return m ? { market: "total", a: m[1], b: m[2] } : null;
  }
  return null;
}

/** Home-edge value for a venue choice (+1 A home, 0 neutral, −1 A away), using the fitted HFA. */
export function cfbHomeEdge(meta: CfbMatchupMeta, aName: string, site: Site): number {
  const { ctx } = orientContext(meta, aName);
  return r2(ctx.hfa * site);
}
