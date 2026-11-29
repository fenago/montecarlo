/**
 * Types for the college-football rating model (owner: sports-analytics-modeler).
 * Pure data shapes — no React, no network. Not part of the shared ModelSpec contract
 * (src/engine/types.ts); they travel inside `Dataset.meta` as plain JSON.
 */
import type { SandwichCov } from "./linalg";

/** One completed game, home-team perspective. Same shape as data/cfb/2025-games.json. */
export interface SeasonGame {
  id: string; // ESPN event id
  season?: number;
  seasonType?: number; // 2 regular, 3 postseason
  week?: number | null; // postseason restarts at 1: never order by this
  date: string; // ISO kickoff
  neutral: boolean; // true → no home-field advantage; labels arbitrary
  homeId: string;
  home: string;
  homeScore: number;
  awayId: string;
  away: string;
  awayScore: number;
  homeConf?: string | null;
  awayConf?: string | null;
}

/** +1 team A at home, −1 team A away, 0 neutral site. */
export type Site = 1 | 0 | -1;

export interface RatingOptions {
  /** Ridge penalty on margin ratings, in games-equivalent (phantom games vs an average team). */
  lambda: number;
  /** Ridge penalty on the "scoring environment" ratings used for totals. */
  lambdaTotal: number;
  /** Ridge penalty on the pooled FCS pseudo-team (kept light: ~25 FCS games a week identify it quickly). */
  lambdaFcs: number;
  /** Penalty pulling home-field advantage towards `hfaPrior` (games-equivalent). */
  lambdaHfa: number;
  /** Prior home-field advantage in points. */
  hfaPrior: number;
  /** Margin-of-victory cap in points (Infinity = no cap). */
  cap: number;
  /** Recency half-life in weeks (Infinity = no decay). */
  halfLifeWeeks: number;
  /** Prior residual SD of a game margin, points (blended with in-sample residuals; dominates in week 1). */
  sigmaMarginPrior: number;
  /** Prior residual SD of a game total, points. */
  sigmaTotalPrior: number;
  /** Weight of the σ priors, in games. */
  sigmaPriorGames: number;
  /**
   * Add the shrinkage-bias term B = Σ_i Λ_ii (A⁻¹XᵀWXA⁻¹)_ii to the totals dof (σ_T over ν_eff + B, statistician
   * C4). The margin σ always uses it. For totals it is adopted only if weeks 4–8 ±1σ total coverage stays ≥ 66%
   * (decided by `tune`, never on the test weeks).
   */
  totalBiasDof: boolean;
  /**
   * κ: multiplier on the *data* part of the Bayes-risk sandwich σ²A⁻¹(κXᵀW²X + Λ)A⁻¹ (margin / total).
   * κ = 1 is the exact MSE under homoscedastic noise and the ridge prior; the prior part Λ is never scaled.
   * Chosen by Gaussian log score on weeks 4–8.
   */
  ratingVarScale: number;
  totalVarScale: number;
  /** Prior league-average points per team per game (only used with no data). */
  pointsPrior: number;
  /** Prior mean of the pooled FCS rating, points vs an average FBS team (general CFB knowledge, not fitted). */
  fcsPrior: number;
}

export interface TeamRating {
  teamId: string; // ESPN id, or "FCS" for the pooled non-FBS pseudo-team
  name: string;
  /** Points better than an average FBS team on a neutral field (FBS mean = 0). */
  rating: number;
  /** Standard error of `rating`, points. */
  se: number;
  /** Points scored above an average team (derived: (rating + scoring)/2). */
  off: number;
  /** Points prevented vs an average team; positive = good defence (derived: (rating − scoring)/2). */
  def: number;
  games: number;
  rank: number; // 1 = best FBS team; FCS pseudo-team ranks after all FBS teams
}

/** Rating-uncertainty covariance of a ridge fit (Bayes-risk sandwich, unscaled by σ²). */
export type { SandwichCov };

/** Everything a prediction needs, produced by `fitRatings`. */
export interface RatingsFit {
  options: RatingOptions;
  /** Games strictly before this instant were used (ISO). */
  fitThrough: string;
  gamesUsed: number;
  teams: TeamRating[];
  /** teamId → parameter index (non-FBS ids map to the FCS index). */
  index: Record<string, number>;
  fbsTeamIds: string[];
  fcsIndex: number;
  // margin model, points scale
  hfa: number; // points
  slope: number; // a: points per unit of capped-scale rating
  ratingsRaw: number[]; // capped-scale ratings, by index (HFA excluded)
  hfaRaw: number;
  sigmaRating: number; // residual SD on the fitted (capped) scale — scales Cov(β) = s²·S
  margin: SandwichCov; // (nTeams + 1) system, HFA last
  sigmaMargin: number; // game-day residual SD in points (in-sample, dof-corrected, prior-blended)
  // totals model
  intercept: number; // predicted total for two average teams
  scoringRaw: number[]; // per-team total tendency t_i
  sigmaScoring: number;
  total: SandwichCov; // (nTeams + 1) system, intercept last
  sigmaTotal: number;
  /** Correlation between margin and total residuals (in-sample). */
  rhoMarginTotal: number;
}

/** Serializable pair context: everything to predict A vs B at any site without the full fit. */
export interface PairContext {
  a: { id: string; name: string; rating: number; se: number; off: number; def: number; games: number; rank: number };
  b: { id: string; name: string; rating: number; se: number; off: number; def: number; games: number; rank: number };
  hfa: number;
  /** Rating-uncertainty variance of a·(r_A − r_B), points², by site (index: site + 1 → [−1, 0, +1]). */
  varEdge: [number, number, number];
  muTotal: number;
  varTotalMean: number;
  sigmaMargin: number;
  sigmaTotal: number;
  rho: number;
  fbsTeams: number;
}

export interface GamePrediction {
  site: Site;
  muMargin: number; // A minus B, points
  sigmaMargin: number; // total predictive SD (game-day noise + rating uncertainty)
  pWinA: number;
  pWinB: number;
  muTotal: number;
  sigmaTotal: number;
  interval80: [number, number];
  /** Parts of σ_margin² for transparency. */
  parts: { noiseSd: number; ratingSd: number };
}
