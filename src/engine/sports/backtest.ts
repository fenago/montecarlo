/**
 * Walk-forward backtest of the rating model against baselines (owner: sports-analytics-modeler).
 * Every prediction uses only games that kicked off before its round's first kickoff — including σ, HFA,
 * the scaling slope and the naive/home-team baselines. Hyperparameters are tuned on weeks 4–8 only.
 */
import { normCdf as phiLocal } from "../distributions";
import { assignRounds, cleanGames, fbsTeamIds, kickoff } from "./games";
import {
  accuracy,
  brier,
  calibration,
  clusteredBootstrap,
  coverage,
  foldFavourite,
  gaussianLogScore,
  logLoss,
  mae,
  mean,
  pitHistogram,
  rmse,
  type CalibrationBin,
} from "./metrics";
import { naivePredict, naiveTeams } from "./naive";
import { DEFAULT_RATING_OPTIONS, walkForward } from "./ratings";
import type { RatingOptions, SeasonGame } from "./types";

export type ModelKey = "coin" | "home" | "naive" | "naiveHfa" | "ratings";
export const MODEL_LABELS: Record<ModelKey, string> = {
  coin: "coin flip",
  home: "home team",
  naive: "naive pts-avg (current app, no venue)",
  naiveHfa: "naive pts-avg + 2.5 home edge (app with venue set)",
  ratings: "ratings model",
};
export const MODEL_KEYS: ModelKey[] = ["coin", "home", "naive", "naiveHfa", "ratings"];

export interface Forecast {
  p: number; // P(home wins)
  mu: number; // predicted home margin
  muTotal: number;
}

export interface BacktestRow {
  id: string;
  date: string;
  round: string;
  roundLabel: string;
  regularWeek: number | null;
  postseason: boolean;
  home: string;
  away: string;
  neutral: boolean;
  fbsVsFbs: boolean;
  y: number; // 1 = listed home team won
  actualMargin: number;
  actualTotal: number;
  sigmaMargin: number;
  sigmaTotal: number;
  sigmaNoise: number;
  ratingSd: number;
  trainGames: number;
  f: Record<ModelKey, Forecast>;
}

export type Segment = "burnin" | "tune" | "test";

/** Weeks 1–3: burn-in (prior-driven). Weeks 4–8: tuning. Week 9+ and the postseason: the reported test set. */
export function segmentOf(r: Pick<BacktestRow, "regularWeek" | "postseason">): Segment {
  if (r.postseason) return "test";
  const w = r.regularWeek ?? 0;
  return w <= 3 ? "burnin" : w <= 8 ? "tune" : "test";
}

export function runBacktest(games: readonly SeasonGame[], o: RatingOptions = DEFAULT_RATING_OPTIONS, fbsIn?: Set<string>): BacktestRow[] {
  const clean = cleanGames(games).games;
  const fbs = fbsIn ?? fbsTeamIds(clean);
  const { predictions } = walkForward(clean, o, { fbs });
  const rounds = assignRounds(clean);
  const cutoffOf = new Map(rounds.map((r) => [r.key, r.cutoff]));
  const naiveCache = new Map<string, ReturnType<typeof naiveTeams>>();
  const homeCache = new Map<string, { pHome: number; margin: number; total: number }>();
  return predictions.map((pr) => {
    const g = pr.game;
    const cutoff = cutoffOf.get(pr.round)!;
    let nt = naiveCache.get(pr.round);
    if (!nt) naiveCache.set(pr.round, (nt = naiveTeams(clean, cutoff)));
    let hb = homeCache.get(pr.round);
    if (!hb) {
      const train = clean.filter((x) => kickoff(x) < cutoff);
      const hs = train.filter((x) => !x.neutral);
      hb = {
        pHome: hs.length ? mean(hs.map((x) => (x.homeScore > x.awayScore ? 1 : 0))) : 0.5,
        margin: hs.length ? mean(hs.map((x) => x.homeScore - x.awayScore)) : 0,
        total: train.length ? mean(train.map((x) => x.homeScore + x.awayScore)) : 2 * o.pointsPrior,
      };
      homeCache.set(pr.round, hb);
    }
    const nv = naivePredict(nt, g, 0);
    const nh = naivePredict(nt, g, 2.5);
    return {
      id: g.id,
      date: g.date,
      round: pr.round,
      roundLabel: pr.roundLabel,
      regularWeek: pr.regularWeek,
      postseason: pr.postseason,
      home: g.home,
      away: g.away,
      neutral: g.neutral,
      fbsVsFbs: fbs.has(g.homeId) && fbs.has(g.awayId),
      y: g.homeScore > g.awayScore ? 1 : 0,
      actualMargin: pr.actualMargin,
      actualTotal: pr.actualTotal,
      sigmaMargin: pr.sigmaMargin,
      sigmaTotal: pr.sigmaTotal,
      sigmaNoise: pr.sigmaNoise,
      ratingSd: Math.sqrt(pr.vMargin),
      trainGames: pr.trainGames,
      f: {
        coin: { p: 0.5, mu: 0, muTotal: hb.total },
        home: { p: g.neutral ? 0.5 : hb.pHome, mu: g.neutral ? 0 : hb.margin, muTotal: hb.total },
        naive: { p: nv.pHome, mu: nv.muMargin, muTotal: nv.muTotal },
        naiveHfa: { p: nh.pHome, mu: nh.muMargin, muTotal: nh.muTotal },
        ratings: { p: pr.pHome, mu: pr.muMargin, muTotal: pr.muTotal },
      },
    };
  });
}

export interface ScoreLine {
  model: ModelKey;
  label: string;
  n: number;
  brier: number;
  logLoss: number;
  accuracy: number;
  mae: number;
  rmse: number;
  ece: number;
  totalMae: number;
}

export function scoreModels(rows: readonly BacktestRow[]): ScoreLine[] {
  const y = rows.map((r) => r.y);
  const m = rows.map((r) => r.actualMargin);
  const t = rows.map((r) => r.actualTotal);
  return MODEL_KEYS.map((k) => {
    const p = rows.map((r) => r.f[k].p);
    const mu = rows.map((r) => r.f[k].mu);
    return {
      model: k,
      label: MODEL_LABELS[k],
      n: rows.length,
      brier: brier(p, y),
      logLoss: logLoss(p, y),
      accuracy: accuracy(p, y),
      mae: mae(mu, m),
      rmse: rmse(mu, m),
      ece: calibration(p, y).ece,
      totalMae: mae(
        rows.map((r) => r.f[k].muTotal),
        t,
      ),
    };
  });
}

export interface Comparison {
  baseline: ModelKey;
  metric: "brier" | "logLoss" | "absError" | "totalAbsError";
  mean: number;
  lo: number;
  hi: number;
}

/** Model − baseline per-game loss differences with round-clustered bootstrap 95% CIs (negative = model better). */
export function compare(rows: readonly BacktestRow[], baselines: ModelKey[] = ["naive", "naiveHfa", "home"], seed = 2025): Comparison[] {
  const cl = rows.map((r) => r.round);
  const ll = (p: number, y: number) => -(y * Math.log(Math.min(1 - 1e-4, Math.max(1e-4, p))) + (1 - y) * Math.log(1 - Math.min(1 - 1e-4, Math.max(1e-4, p))));
  const out: Comparison[] = [];
  for (const b of baselines) {
    const db = rows.map((r) => (r.f.ratings.p - r.y) ** 2 - (r.f[b].p - r.y) ** 2);
    const dl = rows.map((r) => ll(r.f.ratings.p, r.y) - ll(r.f[b].p, r.y));
    const da = rows.map((r) => Math.abs(r.f.ratings.mu - r.actualMargin) - Math.abs(r.f[b].mu - r.actualMargin));
    const dt = rows.map((r) => Math.abs(r.f.ratings.muTotal - r.actualTotal) - Math.abs(r.f[b].muTotal - r.actualTotal));
    out.push({ baseline: b, metric: "brier", ...clusteredBootstrap(db, cl, { seed }) });
    out.push({ baseline: b, metric: "logLoss", ...clusteredBootstrap(dl, cl, { seed }) });
    out.push({ baseline: b, metric: "absError", ...clusteredBootstrap(da, cl, { seed }) });
    out.push({ baseline: b, metric: "totalAbsError", ...clusteredBootstrap(dt, cl, { seed }) });
  }
  return out;
}

export interface DistributionCheck {
  coverage1: number;
  coverage80: number;
  pit: number[];
  meanPredictedSigma: number;
  empiricalRmse: number;
  meanNoiseSigma: number;
  meanRatingSd: number;
}

export function distributionCheck(rows: readonly BacktestRow[], which: "margin" | "total"): DistributionCheck {
  const mu = rows.map((r) => (which === "margin" ? r.f.ratings.mu : r.f.ratings.muTotal));
  const sd = rows.map((r) => (which === "margin" ? r.sigmaMargin : r.sigmaTotal));
  const act = rows.map((r) => (which === "margin" ? r.actualMargin : r.actualTotal));
  return {
    coverage1: coverage(mu, sd, act, 1),
    coverage80: coverage(mu, sd, act, 1.2815515655446004),
    pit: pitHistogram(mu, sd, act),
    meanPredictedSigma: Math.sqrt(mean(sd.map((s) => s * s))),
    empiricalRmse: rmse(mu, act),
    meanNoiseSigma: mean(rows.map((r) => r.sigmaNoise)),
    meanRatingSd: mean(rows.map((r) => r.ratingSd)),
  };
}

export function calibrationTables(rows: readonly BacktestRow[], model: ModelKey = "ratings"): { home: { bins: CalibrationBin[]; ece: number }; favourite: { bins: CalibrationBin[]; ece: number } } {
  const p = rows.map((r) => r.f[model].p);
  const y = rows.map((r) => r.y);
  const fold = foldFavourite(p, y);
  return { home: calibration(p, y), favourite: calibration(fold.p, fold.y) };
}

/** Over/under check without sportsbook lines: pseudo-line = naive predicted total rounded to x.5. */
export function totalsLineCheck(rows: readonly BacktestRow[]): { n: number; brierModel: number; brierCoin: number; brierNaive: number } {
  const lines = rows.map((r) => Math.floor(r.f.naive.muTotal) + 0.5);
  const yOver = rows.map((r, i) => (r.actualTotal > lines[i] ? 1 : 0));
  const pModel = rows.map((r, i) => 1 - phiLocal((lines[i] - r.f.ratings.muTotal) / r.sigmaTotal));
  // naive "P(over)" from its own normal approximation: sd of a sum of two independent clamped normals ≈ √2·14
  const pNaive = rows.map((r, i) => 1 - phiLocal((lines[i] - r.f.naive.muTotal) / (Math.SQRT2 * 14)));
  return {
    n: rows.length,
    brierModel: brier(pModel, yOver),
    brierCoin: brier(
      rows.map(() => 0.5),
      yOver,
    ),
    brierNaive: brier(pNaive, yOver),
  };
}


export interface TuneResult {
  options: RatingOptions;
  brier: number;
  logLoss: number;
  mae: number;
  totalMae: number;
  logScore: number;
  logScoreTotal: number;
  /** Share of |total − μ_T| ≤ σ_T on the tuning weeks (decides `totalBiasDof`). */
  coverageTotal: number;
  n: number;
}

export interface TuneGrid {
  lambda: number[];
  halfLifeWeeks: number[];
  cap: number[];
  lambdaTotal: number[];
  lambdaHfa?: number[];
  ratingVarScale?: number[];
  totalVarScale?: number[];
  totalBiasDof?: boolean[];
}

export const DEFAULT_GRID: TuneGrid = {
  lambda: [0.25, 0.5, 1, 2, 3, 5],
  halfLifeWeeks: [4, 8, 16, Infinity],
  cap: [21, 28, 35, Infinity],
  lambdaTotal: [2, 3, 5, 8, 12],
  lambdaHfa: [10, 30, 100, 300, 1000],
  ratingVarScale: [0.25, 0.5, 0.75, 1, 1.5],
  totalVarScale: [0.25, 0.5, 0.75, 1, 1.5],
  totalBiasDof: [false, true],
};

/** Minimum weeks 4–8 ±1σ totals coverage for adopting the shrinkage-bias dof term in σ_T (statistician C4). */
export const TOTAL_BIAS_DOF_MIN_COVERAGE = 0.66;

/** Brier differences smaller than this on ~290 tuning games are noise: treat as ties, break by margin MAE. */
export const BRIER_TIE_BAND = 0.001;

/**
 * Fixed starting point for tuning, independent of the committed defaults (so re-running the tuner is
 * reproducible): untuned fields come from DEFAULT_RATING_OPTIONS, κ starts at 1 (the exact Bayes-risk sandwich) and
 * totals σ starts without the shrinkage-bias term.
 */
export const TUNING_BASE: RatingOptions = { ...DEFAULT_RATING_OPTIONS, ratingVarScale: 1, totalVarScale: 1, totalBiasDof: false };

/**
 * Grid search scored on the tuning segment (weeks 4–8) only, in three stages from TUNING_BASE:
 * (1) λ, half-life, cap, λ_H by Brier, configs within BRIER_TIE_BAND of the best treated as ties and broken by
 * margin MAE; (2) λ_total by total-points MAE; (3) the rating-variance scales κ by Gaussian log score.
 */
export function tune(games: readonly SeasonGame[], grid: TuneGrid = DEFAULT_GRID, base: RatingOptions = TUNING_BASE): { best: RatingOptions; margin: TuneResult[]; total: TuneResult[]; spread: TuneResult[] } {
  const clean = cleanGames(games).games;
  const fbs = fbsTeamIds(clean);
  // only rounds up to the end of the tuning segment are needed
  const lastTune = Math.max(...assignRounds(clean).filter((r) => !r.postseason && (r.regularWeek ?? 0) <= 9).map((r) => r.cutoff));
  const tuneGames = clean.filter((g) => kickoff(g) < lastTune);
  const evalRows = (o: RatingOptions) => {
    const rows = runBacktestLite(tuneGames, o, fbs).filter((r) => segmentOf(r) === "tune");
    return {
      options: o,
      n: rows.length,
      brier: brier(
        rows.map((r) => r.p),
        rows.map((r) => r.y),
      ),
      logLoss: logLoss(
        rows.map((r) => r.p),
        rows.map((r) => r.y),
      ),
      mae: mae(
        rows.map((r) => r.mu),
        rows.map((r) => r.m),
      ),
      totalMae: mae(
        rows.map((r) => r.muT),
        rows.map((r) => r.t),
      ),
      logScore: gaussianLogScore(
        rows.map((r) => r.mu),
        rows.map((r) => r.sd),
        rows.map((r) => r.m),
      ),
      logScoreTotal: gaussianLogScore(
        rows.map((r) => r.muT),
        rows.map((r) => r.sdT),
        rows.map((r) => r.t),
      ),
      coverageTotal: coverage(
        rows.map((r) => r.muT),
        rows.map((r) => r.sdT),
        rows.map((r) => r.t),
        1,
      ),
    };
  };
  const margin: TuneResult[] = [];
  for (const lambda of grid.lambda)
    for (const halfLifeWeeks of grid.halfLifeWeeks)
      for (const cap of grid.cap)
        for (const lambdaHfa of grid.lambdaHfa ?? [base.lambdaHfa]) margin.push(evalRows({ ...base, lambda, halfLifeWeeks, cap, lambdaHfa }));
  margin.sort((a, b) => a.brier - b.brier || a.mae - b.mae);
  const band = margin.filter((r) => r.brier <= margin[0].brier + BRIER_TIE_BAND);
  const bestMargin = [...band].sort((a, b) => a.mae - b.mae)[0].options;
  const total: TuneResult[] = grid.lambdaTotal.map((lambdaTotal) => evalRows({ ...bestMargin, lambdaTotal }));
  total.sort((a, b) => a.totalMae - b.totalMae);
  // σ calibration last: rating-variance scales by Gaussian log score (they barely move the means). Both totals σ
  // variants (with / without the shrinkage-bias dof term) are scored; the bias term is adopted for totals only if
  // its weeks 4–8 ±1σ total coverage at its best κ_T is at least TOTAL_BIAS_DOF_MIN_COVERAGE (statistician C4).
  const spread: TuneResult[] = [];
  for (const totalBiasDof of grid.totalBiasDof ?? [base.totalBiasDof])
    for (const ratingVarScale of grid.ratingVarScale ?? [base.ratingVarScale])
      for (const totalVarScale of grid.totalVarScale ?? [base.totalVarScale])
        spread.push(evalRows({ ...total[0].options, ratingVarScale, totalVarScale, totalBiasDof }));
  const bestM = [...spread].sort((a, b) => a.logScore - b.logScore)[0].options.ratingVarScale;
  const bestTotal = (flag: boolean) => spread.filter((r) => r.options.totalBiasDof === flag).sort((a, b) => a.logScoreTotal - b.logScoreTotal)[0];
  const withB = bestTotal(true);
  const chosenT = withB && withB.coverageTotal >= TOTAL_BIAS_DOF_MIN_COVERAGE ? withB : (bestTotal(false) ?? withB);
  return {
    best: { ...total[0].options, ratingVarScale: bestM, totalVarScale: chosenT.options.totalVarScale, totalBiasDof: chosenT.options.totalBiasDof },
    margin,
    total,
    spread,
  };
}

function runBacktestLite(games: readonly SeasonGame[], o: RatingOptions, fbs: Set<string>) {
  return walkForward(games, o, { fbs }).predictions.map((p) => ({
    regularWeek: p.regularWeek,
    postseason: p.postseason,
    p: p.pHome,
    y: p.actualMargin > 0 ? 1 : 0,
    mu: p.muMargin,
    sd: p.sigmaMargin,
    m: p.actualMargin,
    muT: p.muTotal,
    sdT: p.sigmaTotal,
    t: p.actualTotal,
  }));
}
