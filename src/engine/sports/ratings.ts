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
 * Non-FBS opponents are pooled into one "FCS" pseudo-team. Weights w_g = 0.5^(Δweeks / half-life), Δ from
 * the kickoff date (never the `week` field). σ is the dof-corrected in-sample
 * residual SD plus rating uncertainty σ²A⁻¹, checked out of sample by the walk-forward backtest.
 */
import { normCdf } from "../distributions";
import { cholesky, inverseDiagonal, invertLower, quadForm, solveWithLinv } from "./linalg";
import { assignRounds, cleanGames, FCS_ID, fbsTeamIds, kickoff, teamNames } from "./games";
import type { PairContext, Precision, RatingOptions, RatingsFit, SeasonGame, TeamRating } from "./types";

/**
 * λ, half-life, cap, λ_H, λ_total and the variance scales were chosen by the walk-forward backtest on 2025
 * weeks 4–8 only (`npm run backtest:cfb -- --tune`). σ priors, H0 = 2.5, λ_FCS and the points prior are
 * general CFB knowledge set before looking at 2025, not fitted.
 */
export const DEFAULT_RATING_OPTIONS: RatingOptions = {
  lambda: 1,
  lambdaTotal: 5,
  lambdaFcs: 0.5,
  lambdaHfa: 300,
  hfaPrior: 2.5,
  cap: Infinity,
  halfLifeWeeks: 8,
  sigmaMarginPrior: 15,
  sigmaTotalPrior: 17,
  sigmaPriorGames: 30,
  ratingVarScale: 0.5,
  totalVarScale: 0.25,
  pointsPrior: 28,
};

const WEEK_MS = 7 * 24 * 3600 * 1000;

/** One-line description of the hyperparameters (docs, meta, backtest output). */
export function optionsText(o: RatingOptions): string {
  const inf = (x: number) => (Number.isFinite(x) ? String(x) : "∞");
  return `λ = ${o.lambda}, half-life = ${inf(o.halfLifeWeeks)} weeks, MOV cap = ${inf(o.cap)}, λ_H = ${o.lambdaHfa} (H0 = ${o.hfaPrior}), λ_FCS = ${o.lambdaFcs}, λ_total = ${o.lambdaTotal}, κ_margin = ${o.ratingVarScale}, κ_total = ${o.totalVarScale}, σ priors = ${o.sigmaMarginPrior}/${o.sigmaTotalPrior} pts (weight ${o.sigmaPriorGames} games)`;
}

/** One phantom game at the prior league total keeps week-1 totals sensible without biasing later fits. */
const LAMBDA_INTERCEPT = 1;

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
  /** In-sample residual SDs in points (dof-corrected, prior-blended): margin and total. */
  sPointsMargin: number;
  sPointsTotal: number;
  rho: number;
  margin: Precision;
  scoringRaw: Float64Array;
  intercept: number;
  sScoring: number;
  total: Precision;
  games: Int32Array;
  gamesUsed: number;
  varScale: number;
  varScaleTotal: number;
}

/**
 * Fit both systems on `train` (all assumed to have kicked off before `tRef`).
 * `priors` (optional) are preseason margin ratings p_i in points, by team id.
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
    b[i] = lam * (priors?.[ti.ids[i]] ?? 0);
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
    // margin system
    A[h * N + h] += w;
    A[a * N + a] += w;
    A[h * N + a] -= w;
    A[a * N + h] -= w;
    if (s !== 0) {
      A[h * N + k] += w * s;
      A[k * N + h] += w * s;
      A[a * N + k] -= w * s;
      A[k * N + a] -= w * s;
      A[k * N + k] += w * s * s;
      b[k] += w * s * y;
    }
    b[h] += w * y;
    b[a] -= w * y;
    // totals system: x = e_h + e_a + e_c
    for (const [p, q] of [
      [h, h],
      [a, a],
      [h, a],
      [a, h],
      [h, k],
      [k, h],
      [a, k],
      [k, a],
      [k, k],
    ])
      AT[p * N + q] += w;
    bT[h] += w * t;
    bT[a] += w * t;
    bT[k] += w * t;
  }

  const linv = invertLower(cholesky(A, N), N);
  const beta = solveWithLinv(linv, N, b);
  const linvT = invertLower(cholesky(AT, N), N);
  const betaT = solveWithLinv(linvT, N, bT);

  // residual SDs on the fitted scale, with effective degrees of freedom and a prior
  const diag = inverseDiagonal(linv, N);
  const diagT = inverseDiagonal(linvT, N);
  let pEff = N;
  let pEffT = N;
  for (let i = 0; i < N; i++) {
    pEff -= A0[i] * diag[i];
    pEffT -= AT0[i] * diagT[i];
  }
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
  const nu = o.sigmaPriorGames;
  const sPriorRating = Number.isFinite(o.cap) ? Math.min(o.sigmaMarginPrior, o.cap * 0.55) : o.sigmaMarginPrior;
  const sRating = Math.sqrt((nu * sPriorRating ** 2 + rss) / (nu + Math.max(0, sw - pEff)));
  const sScoring = Math.sqrt((nu * o.sigmaTotalPrior ** 2 + rssT) / (nu + Math.max(0, sw - pEffT)));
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
  const dof = (p: number) => nu + Math.max(0, sw - p);
  const sPointsMargin = Math.sqrt((nu * o.sigmaMarginPrior ** 2 + rssPts) / dof(pEff));
  const sPointsTotal = Math.sqrt((nu * o.sigmaTotalPrior ** 2 + rssT) / dof(pEffT));

  return {
    n,
    ratingsRaw: beta.slice(0, n),
    hfaRaw: beta[k],
    slope,
    sRating,
    sPointsMargin,
    sPointsTotal,
    rho,
    margin: { n: N, linv },
    scoringRaw: betaT.slice(0, n),
    intercept: betaT[k],
    sScoring,
    total: { n: N, linv: linvT },
    games,
    gamesUsed: rows.length,
    varScale: o.ratingVarScale,
    varScaleTotal: o.totalVarScale,
  };
}

/** Mean and rating-uncertainty variance of the home margin (points) from a core fit. */
export function coreMargin(c: CoreFit, h: number, a: number, s: number): { mu: number; v: number } {
  const k = c.n;
  const x: [number, number][] = [];
  if (h !== a) x.push([h, 1], [a, -1]);
  if (s !== 0) x.push([k, s]);
  const mu = c.slope * ((h !== a ? c.ratingsRaw[h] - c.ratingsRaw[a] : 0) + c.hfaRaw * s);
  const v = c.varScale * c.slope ** 2 * c.sRating ** 2 * quadForm(c.margin.linv, c.margin.n, x);
  return { mu, v };
}

/** Mean and parameter-uncertainty variance of the game total from a core fit. */
export function coreTotal(c: CoreFit, h: number, a: number): { mu: number; v: number } {
  const k = c.n;
  const x: [number, number][] = h === a ? [[h, 2], [k, 1]] : [[h, 1], [a, 1], [k, 1]];
  const mu = c.intercept + c.scoringRaw[h] + c.scoringRaw[a];
  const v = c.varScaleTotal * c.sScoring ** 2 * quadForm(c.total.linv, c.total.n, x);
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
 * σ is the in-sample residual SD with an effective-degrees-of-freedom correction (N − tr H) blended with a
 * prior; the walk-forward backtest checks it out of sample (coverage, PIT).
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
  const diag = inverseDiagonal(core.margin.linv, core.margin.n);
  const teams: TeamRating[] = ti.ids.map((id, i) => {
    const rating = core.slope * (core.ratingsRaw[i] - meanR);
    const scoring = core.scoringRaw[i] - meanT;
    return {
      teamId: id,
      name: id === FCS_ID ? "FCS opponents (pooled)" : (names.get(id) ?? `Team ${id}`),
      rating,
      se: Math.sqrt(o.ratingVarScale) * core.slope * core.sRating * Math.sqrt(diag[i]),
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
  const varEdge = ([-1, 0, 1] as const).map((s) => {
    const x: [number, number][] = [];
    if (ia !== ib) x.push([ia, 1], [ib, -1]);
    if (s !== 0) x.push([k, s]);
    return fit.options.ratingVarScale * fit.slope ** 2 * fit.sigmaRating ** 2 * quadForm(fit.margin.linv, fit.margin.n, x);
  }) as [number, number, number];
  const xt: [number, number][] = ia === ib ? [[ia, 2], [k, 1]] : [[ia, 1], [ib, 1], [k, 1]];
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
    varTotalMean: fit.options.totalVarScale * fit.sigmaScoring ** 2 * quadForm(fit.total.linv, fit.total.n, xt),
    sigmaMargin: fit.sigmaMargin,
    sigmaTotal: fit.sigmaTotal,
    rho: fit.rhoMarginTotal,
    fbsTeams: fit.fcsIndex,
  };
}
