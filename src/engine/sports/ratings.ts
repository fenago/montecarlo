/**
 * Opponent-adjusted team ratings for college football (owner: sports-analytics-modeler).
 *
 * Margin model (ridge, weighted):
 *   f(margin_g) = HFA·s_g + r_home − r_away + ε,   f = cap at ±C
 *   min Σ w_g (f(m_g) − HFA·s_g − r_h + r_a)² + λ Σ (r_i − p_i)² + λ_H (HFA − H0)²
 * Totals model (the offense/defense model in disguise — see docs/research/college-football-model.md):
 *   total_g = c + t_home + t_away + ε,   min Σ w_g (…)² + λ_T Σ t_i²
 * With equal ridge on o and d, the per-team-points model pts = μ + o_i − d_j ± HFA/2 decouples exactly
 * into these two systems (r = o + d, t = o − d), so offence = (r + t)/2 and defence = (r − t)/2.
 *
 * Non-FBS opponents are pooled into one "FCS" pseudo-team with a prior mean of −25 points. Weights
 * w_g = 0.5^(Δweeks / half-life), Δ from the kickoff date (never the `week` field). The game-day σ is the
 * in-sample weighted residual SD over ν_eff + the shrinkage-bias term (prior-blended); rating uncertainty is the
 * Bayes-risk sandwich σ²A⁻¹(κXᵀW²X + Λ)A⁻¹. Both are checked out of sample by the walk-forward backtest.
 */
import { normCdf } from "../distributions";
import { cholesky, denseInverse, effectiveDof, invertLower, sandwichQuad, shrinkageBiasDof, solveWithLinv, type DesignRow, type SandwichCov } from "./linalg";
import { assignRounds, cleanGames, FCS_ID, fbsTeamIds, kickoff, teamNames } from "./games";
import type { PairContext, RatingOptions, RatingsFit, SeasonGame, TeamRating } from "./types";

/**
 * λ, half-life, cap, λ_H, λ_total and the variance scales κ were chosen by the walk-forward backtest on 2025
 * weeks 4–8 only (`npm run backtest:cfb -- --tune`, re-run after the ν_eff + shrinkage-bias σ (C4) and the sandwich variance).
 * σ priors, H0 = 2.5, the points prior and the FCS prior (mean −25, λ_FCS = 4 ⇒ SD ≈ 7.5 pts) are general CFB
 * knowledge, not grid-searched (see docs/research/college-football-model.md for when λ_FCS was set).
 */
export const DEFAULT_RATING_OPTIONS: RatingOptions = {
  lambda: 1,
  lambdaTotal: 3,
  lambdaFcs: 4,
  lambdaHfa: 300,
  hfaPrior: 2.5,
  cap: Infinity,
  halfLifeWeeks: 4,
  sigmaMarginPrior: 15,
  sigmaTotalPrior: 17,
  sigmaPriorGames: 30,
  totalBiasDof: false,
  ratingVarScale: 0.25,
  totalVarScale: 0.25,
  pointsPrior: 28,
  fcsPrior: -25,
};

const WEEK_MS = 7 * 24 * 3600 * 1000;

/** One-line description of the hyperparameters (docs, meta, backtest output). */
export function optionsText(o: RatingOptions): string {
  const inf = (x: number) => (Number.isFinite(x) ? String(x) : "∞");
  return `λ = ${o.lambda}, half-life = ${inf(o.halfLifeWeeks)} weeks, MOV cap = ${inf(o.cap)}, λ_H = ${o.lambdaHfa} (H0 = ${o.hfaPrior}), λ_FCS = ${o.lambdaFcs}, λ_total = ${o.lambdaTotal}, κ_margin = ${o.ratingVarScale}, κ_total = ${o.totalVarScale}, σ priors = ${o.sigmaMarginPrior}/${o.sigmaTotalPrior} pts (weight ${o.sigmaPriorGames} games), σ dof = ν_eff + shrinkage bias (margin), ν_eff${o.totalBiasDof ? " + shrinkage bias" : ""} (total), FCS prior mean = ${o.fcsPrior} pts`;
}

/**
 * Prior on the league-average game total: 16 phantom games at 2 × pointsPrior, i.e. a prior SD of about
 * σ_T,0/4 ≈ 4 points. Under the Bayes-risk sandwich Λ is a real prior variance, so it must be a believable one
 * (FBS league totals sit in the low-to-high 50s year to year); ~100 week-1 games swamp it.
 */
const LAMBDA_INTERCEPT = 16;

export function capMargin(m: number, cap: number): number {
  return Number.isFinite(cap) ? Math.sign(m) * Math.min(Math.abs(m), cap) : m;
}

export function recencyWeight(ageMs: number, halfLifeWeeks: number): number {
  if (!Number.isFinite(halfLifeWeeks) || halfLifeWeeks <= 0) return 1;
  return Math.pow(0.5, Math.max(0, ageMs) / WEEK_MS / halfLifeWeeks);
}

/** Parameter layout shared by every fit in a season: FBS teams (sorted id), then FCS, then the extra slot. */
export interface TeamIndex {
  ids: string[]; // index → id (last = FCS)
  index: Map<string, number>; // FBS id → index
  fcs: number;
  fbs: Set<string>;
}

export function buildIndex(fbs: Set<string>): TeamIndex {
  const ids = [...fbs].sort();
  const index = new Map(ids.map((id, i) => [id, i]));
  ids.push(FCS_ID);
  return { ids, index, fcs: ids.length - 1, fbs };
}

export function idx(ti: TeamIndex, teamId: string): number {
  return ti.index.get(teamId) ?? ti.fcs;
}

/** The linear part of a fit (no σ): what one ridge solve gives. */
export interface CoreFit {
  n: number; // teams incl. FCS
  ratingsRaw: Float64Array;
  hfaRaw: number;
  slope: number;
  sRating: number;
  /** In-sample residual SDs in points (dof ν_eff + shrinkage bias, prior-blended): margin and total. */
  sPointsMargin: number;
  sPointsTotal: number;
  rho: number;
  /** Bayes-risk sandwich A⁻¹(κXᵀW²X + Λ)A⁻¹ of the margin system (unscaled by σ²). */
  margin: SandwichCov;
  scoringRaw: Float64Array;
  intercept: number;
  sScoring: number;
  total: SandwichCov;
  games: Int32Array;
  gamesUsed: number;
  /** Residual dof used for σ: ν_eff + B (margin); ν_eff (+ B if totalBiasDof) for totals (diagnostic). */
  nuEff: number;
  nuEffTotal: number;
}

/**
 * Fit both systems on `train` (all assumed to have kicked off before `tRef`).
 * `priors` (optional) are preseason margin ratings p_i in points, by team id. The pooled FCS team's prior
 * mean is `priors.FCS` if given, else `o.fcsPrior` (general CFB knowledge, not fitted).
 */
export function fitCore(
  train: readonly SeasonGame[],
  tRef: number,
  ti: TeamIndex,
  o: RatingOptions,
  priors?: Record<string, number>,
): CoreFit {
  const n = ti.ids.length;
  const N = n + 1;
  const A = new Float64Array(N * N);
  const b = new Float64Array(N);
  const AT = new Float64Array(N * N);
  const bT = new Float64Array(N);
  const k = n;
  for (let i = 0; i < n; i++) {
    const lam = i === ti.fcs ? o.lambdaFcs : o.lambda;
    A[i * N + i] = lam;
    b[i] = lam * (priors?.[ti.ids[i]] ?? (i === ti.fcs ? o.fcsPrior : 0));
    AT[i * N + i] = i === ti.fcs ? Math.min(o.lambdaFcs, o.lambdaTotal) : o.lambdaTotal;
  }
  A[k * N + k] = o.lambdaHfa;
  b[k] = o.lambdaHfa * o.hfaPrior;
  AT[k * N + k] = LAMBDA_INTERCEPT;
  bT[k] = LAMBDA_INTERCEPT * 2 * o.pointsPrior;

  const A0 = Float64Array.from({ length: N }, (_, i) => A[i * N + i]); // penalty diagonal Λ
  const AT0 = Float64Array.from({ length: N }, (_, i) => AT[i * N + i]);
  const games = new Int32Array(n);
  const rows: { h: number; a: number; s: number; w: number; y: number; m: number; t: number }[] = [];
  const designM: DesignRow[] = [];
  const designT: DesignRow[] = [];
  const addOuter = (M: Float64Array, x: [number, number][], c: number) => {
    for (const [i, ci] of x) for (const [j, cj] of x) M[i * N + j] += c * ci * cj;
  };
  for (const g of train) {
    const h = idx(ti, g.homeId);
    const a = idx(ti, g.awayId);
    if (h === a) continue; // FCS vs FCS (or a team against itself) carries no rating information
    const w = recencyWeight(tRef - kickoff(g), o.halfLifeWeeks);
    const s = g.neutral ? 0 : 1;
    const m = g.homeScore - g.awayScore;
    const y = capMargin(m, o.cap);
    const t = g.homeScore + g.awayScore;
    rows.push({ h, a, s, w, y, m, t });
    games[h]++;
    games[a]++;
    // margin system: x = e_h − e_a + s·e_HFA
    const xm: [number, number][] = s !== 0 ? [[h, 1], [a, -1], [k, s]] : [[h, 1], [a, -1]];
    addOuter(A, xm, w);
    for (const [i, c] of xm) b[i] += w * c * y;
    designM.push({ x: xm, w2: w * w });
    // totals system: x = e_h + e_a + e_c
    const xt: [number, number][] = [[h, 1], [a, 1], [k, 1]];
    addOuter(AT, xt, w);
    for (const [i] of xt) bT[i] += w * t;
    designT.push({ x: xt, w2: w * w });
  }

  const linv = invertLower(cholesky(A, N), N);
  const beta = solveWithLinv(linv, N, b);
  const linvT = invertLower(cholesky(AT, N), N);
  const betaT = solveWithLinv(linvT, N, bT);
  const ainv = denseInverse(linv, N);
  const ainvT = denseInverse(linvT, N);

  let rss = 0;
  let rssT = 0;
  let sw = 0;
  let sxm = 0;
  let sxx = 0;
  const fitted: number[] = [];
  for (const r of rows) {
    const x = beta[r.h] - beta[r.a] + beta[k] * r.s;
    fitted.push(x);
    rss += r.w * (r.y - x) ** 2;
    rssT += r.w * (r.t - (betaT[k] + betaT[r.h] + betaT[r.a])) ** 2;
    sw += r.w;
    sxm += r.w * x * r.m;
    sxx += r.w * x * x;
  }
  // Residual SDs: (ν₀σ₀² + RSS_w) / (ν₀ + ν) with ν = ν_eff (exact homoscedastic dof, statistician C1) plus the
  // expected shrinkage bias B under the ridge prior (C4): E[Σ w e²] = σ²(ν_eff + B). Totals add B only if
  // `o.totalBiasDof` (see RatingOptions).
  const nuEff = Math.max(0, effectiveDof(ainv, N, A0, designM, sw) + shrinkageBiasDof(ainv, N, A0));
  const nuEffTotal = Math.max(0, effectiveDof(ainvT, N, AT0, designT, sw) + (o.totalBiasDof ? shrinkageBiasDof(ainvT, N, AT0) : 0));
  const nu = o.sigmaPriorGames;
  const sPriorRating = Number.isFinite(o.cap) ? Math.min(o.sigmaMarginPrior, o.cap * 0.55) : o.sigmaMarginPrior;
  const sRating = Math.sqrt((nu * sPriorRating ** 2 + rss) / (nu + nuEff));
  const sScoring = Math.sqrt((nu * o.sigmaTotalPrior ** 2 + rssT) / (nu + nuEffTotal));
  // Capped targets compress the rating scale; map back to points with the through-origin OLS slope.
  let slope = 1;
  if (Number.isFinite(o.cap) && rows.length >= 30 && sxx > 0) slope = Math.min(1.6, Math.max(0.8, sxm / sxx));
  let rssPts = 0;
  let sMT = 0;
  rows.forEach((r, i) => {
    const em = r.m - slope * fitted[i];
    rssPts += r.w * em ** 2;
    sMT += r.w * em * (r.t - (betaT[k] + betaT[r.h] + betaT[r.a]));
  });
  const rho = rows.length >= 30 && rssPts > 0 && rssT > 0 ? sMT / Math.sqrt(rssPts * rssT) : 0;
  const sPointsMargin = Math.sqrt((nu * o.sigmaMarginPrior ** 2 + rssPts) / (nu + nuEff));
  const sPointsTotal = sScoring;

  return {
    n,
    ratingsRaw: beta.slice(0, n),
    hfaRaw: beta[k],
    slope,
    sRating,
    sPointsMargin,
    sPointsTotal,
    rho,
    margin: { n: N, ainv, lam: A0, rows: designM, kappa: o.ratingVarScale },
    scoringRaw: betaT.slice(0, n),
    intercept: betaT[k],
    sScoring,
    total: { n: N, ainv: ainvT, lam: AT0, rows: designT, kappa: o.totalVarScale },
    games,
    gamesUsed: rows.length,
    nuEff,
    nuEffTotal,
  };
}

/** Sparse x for a margin query (home-perspective h vs a at site s). */
function marginX(h: number, a: number, s: number, k: number): [number, number][] {
  const x: [number, number][] = [];
  if (h !== a) x.push([h, 1], [a, -1]);
  if (s !== 0) x.push([k, s]);
  return x;
}

function totalX(h: number, a: number, k: number): [number, number][] {
  return h === a ? [[h, 2], [k, 1]] : [[h, 1], [a, 1], [k, 1]];
}

/** Mean and rating-uncertainty variance of the home margin (points) from a core fit. */
export function coreMargin(c: CoreFit, h: number, a: number, s: number): { mu: number; v: number } {
  const mu = c.slope * ((h !== a ? c.ratingsRaw[h] - c.ratingsRaw[a] : 0) + c.hfaRaw * s);
  const v = c.slope ** 2 * c.sRating ** 2 * sandwichQuad(c.margin, marginX(h, a, s, c.n));
  return { mu, v };
}

/** Mean and parameter-uncertainty variance of the game total from a core fit. */
export function coreTotal(c: CoreFit, h: number, a: number): { mu: number; v: number } {
  const mu = c.intercept + c.scoringRaw[h] + c.scoringRaw[a];
  const v = c.sScoring ** 2 * sandwichQuad(c.total, totalX(h, a, c.n));
  return { mu, v };
}

export interface WalkForwardPrediction {
  game: SeasonGame;
  round: string;
  roundLabel: string;
  regularWeek: number | null;
  postseason: boolean;
  trainGames: number;
  muMargin: number; // home − away, points
  sigmaMargin: number;
  vMargin: number;
  pHome: number;
  muTotal: number;
  sigmaTotal: number;
  vTotal: number;
  actualMargin: number;
  actualTotal: number;
  sigmaNoise: number; // σ_ε used (margin)
  sigmaNoiseTotal: number;
  slope: number;
  hfa: number;
}

/** Φ(z), shared with the simulation engine. */
export const phi = normCdf;

/**
 * Walk forward through the season: for each round, fit on games that kicked off strictly before the round's
 * first kickoff (ratings, HFA, slope and σ all come from that fit) and predict every game in the round.
 * Nothing from the round itself (or later) touches the prediction.
 */
export function walkForward(
  games: readonly SeasonGame[],
  o: RatingOptions,
  opts: { fbs?: Set<string>; until?: number } = {},
): { predictions: WalkForwardPrediction[] } {
  const clean = cleanGames(games).games;
  const fbs = opts.fbs ?? fbsTeamIds(clean);
  const ti = buildIndex(fbs);
  const rounds = assignRounds(clean).filter((r) => opts.until === undefined || r.cutoff < opts.until);
  const predictions: WalkForwardPrediction[] = [];
  for (const r of rounds) {
    const train = clean.filter((g) => kickoff(g) < r.cutoff);
    const core = fitCore(train, r.cutoff, ti, o);
    for (const g of r.games) {
      const h = idx(ti, g.homeId);
      const a = idx(ti, g.awayId);
      const s = g.neutral ? 0 : 1;
      const m = coreMargin(core, h, a, s);
      const t = coreTotal(core, h, a);
      const sigmaMargin = Math.sqrt(core.sPointsMargin ** 2 + m.v);
      const sigmaTotal = Math.sqrt(core.sPointsTotal ** 2 + t.v);
      const actualMargin = g.homeScore - g.awayScore;
      const actualTotal = g.homeScore + g.awayScore;
      predictions.push({
        game: g,
        round: r.key,
        roundLabel: r.label,
        regularWeek: r.regularWeek,
        postseason: r.postseason,
        trainGames: core.gamesUsed,
        muMargin: m.mu,
        sigmaMargin,
        vMargin: m.v,
        pHome: phi(m.mu / sigmaMargin),
        muTotal: t.mu,
        sigmaTotal,
        vTotal: t.v,
        actualMargin,
        actualTotal,
        sigmaNoise: core.sPointsMargin,
        sigmaNoiseTotal: core.sPointsTotal,
        slope: core.slope,
        hfa: core.slope * core.hfaRaw,
      });
    }
  }
  return { predictions };
}

/**
 * Fit ratings on every game that kicked off before `asOf` (default: all games). This is what the app shows.
 * σ is the in-sample weighted residual SD over ν_eff + shrinkage bias, blended with a prior; the
 * walk-forward backtest checks it out of sample (coverage, PIT).
 */
export function fitRatings(
  games: readonly unknown[],
  opts: Partial<RatingOptions> & { asOf?: string | number; fbsTeamIds?: Iterable<string> | null } = {},
): RatingsFit {
  const o: RatingOptions = { ...DEFAULT_RATING_OPTIONS, ...stripUndefined(opts) };
  const clean = cleanGames(games).games;
  const asOf = opts.asOf === undefined ? Infinity : typeof opts.asOf === "number" ? opts.asOf : Date.parse(opts.asOf);
  const train = clean.filter((g) => kickoff(g) < asOf);
  const fbs = fbsTeamIds(clean, opts.fbsTeamIds);
  const ti = buildIndex(fbs);
  const last = train.length ? kickoff(train[train.length - 1]) : Date.now();
  const tRef = Number.isFinite(asOf) ? asOf : last + 1;
  const core = fitCore(train, tRef, ti, o);
  const names = teamNames(clean);

  // display scale: points, FBS mean = 0
  const nF = ti.fcs;
  let meanR = 0;
  let meanT = 0;
  for (let i = 0; i < nF; i++) {
    meanR += core.ratingsRaw[i];
    meanT += core.scoringRaw[i];
  }
  meanR = nF ? meanR / nF : 0;
  meanT = nF ? meanT / nF : 0;
  // SE of r_i − mean(r_FBS): the common rating level is not identified and never affects a prediction.
  const xc = new Float64Array(core.margin.n);
  const teams: TeamRating[] = ti.ids.map((id, i) => {
    const rating = core.slope * (core.ratingsRaw[i] - meanR);
    const scoring = core.scoringRaw[i] - meanT;
    xc.fill(0);
    for (let j = 0; j < nF; j++) xc[j] = -1 / nF;
    xc[i] += 1;
    return {
      teamId: id,
      name: id === FCS_ID ? "FCS opponents (pooled)" : (names.get(id) ?? `Team ${id}`),
      rating,
      se: core.slope * core.sRating * Math.sqrt(sandwichQuad(core.margin, xc)),
      off: (rating + scoring) / 2,
      def: (rating - scoring) / 2,
      games: core.games[i],
      rank: 0,
    };
  });
  const order = teams
    .map((_, i) => i)
    .sort((x, y) => (x === ti.fcs ? 1 : y === ti.fcs ? -1 : teams[y].rating - teams[x].rating));
  order.forEach((i, r) => (teams[i].rank = r + 1));

  const index: Record<string, number> = {};
  for (const [id, i] of ti.index) index[id] = i;
  for (const g of clean) for (const id of [g.homeId, g.awayId]) if (!(id in index)) index[id] = ti.fcs;

  return {
    options: o,
    fitThrough: new Date(tRef).toISOString(),
    gamesUsed: core.gamesUsed,
    teams,
    index,
    fbsTeamIds: [...fbs],
    fcsIndex: ti.fcs,
    hfa: core.slope * core.hfaRaw,
    slope: core.slope,
    ratingsRaw: [...core.ratingsRaw],
    hfaRaw: core.hfaRaw,
    sigmaRating: core.sRating,
    margin: core.margin,
    sigmaMargin: core.sPointsMargin,
    intercept: core.intercept + 2 * meanT,
    scoringRaw: [...core.scoringRaw].map((t) => t - meanT),
    sigmaScoring: core.sScoring,
    total: core.total,
    sigmaTotal: core.sPointsTotal,
    rhoMarginTotal: core.rho,
  };
}

function stripUndefined<T extends object>(x: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(x)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

function teamIndexOf(fit: RatingsFit, teamId: string): number {
  return fit.index[teamId] ?? fit.fcsIndex;
}

/** Serializable context for A vs B: means and variances for all three sites. */
export function pairContext(fit: RatingsFit, aId: string, bId: string): PairContext {
  const ia = teamIndexOf(fit, aId);
  const ib = teamIndexOf(fit, bId);
  const k = fit.fcsIndex + 1;
  const varEdge = ([-1, 0, 1] as const).map(
    (s) => fit.slope ** 2 * fit.sigmaRating ** 2 * sandwichQuad(fit.margin, marginX(ia, ib, s, k)),
  ) as [number, number, number];
  const side = (id: string, i: number) => {
    const t = fit.teams[i];
    return { id, name: t.name, rating: t.rating, se: t.se, off: t.off, def: t.def, games: t.games, rank: t.rank };
  };
  return {
    a: side(aId, ia),
    b: side(bId, ib),
    hfa: fit.hfa,
    varEdge,
    muTotal: fit.intercept + fit.scoringRaw[ia] + fit.scoringRaw[ib],
    varTotalMean: fit.sigmaScoring ** 2 * sandwichQuad(fit.total, totalX(ia, ib, k)),
    sigmaMargin: fit.sigmaMargin,
    sigmaTotal: fit.sigmaTotal,
    rho: fit.rhoMarginTotal,
    fbsTeams: fit.fcsIndex,
  };
}
