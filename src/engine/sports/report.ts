/**
 * Backtest report assembly: numbers (JSON) and the markdown tables pasted into
 * docs/research/college-football-model.md. Used by scripts/backtest-cfb.mjs.
 */
import {
  calibrationTables,
  compare,
  distributionCheck,
  MODEL_KEYS,
  MODEL_LABELS,
  runBacktest,
  scoreModels,
  segmentOf,
  totalsLineCheck,
  type BacktestRow,
  type Comparison,
  type DistributionCheck,
  type ModelKey,
  type ScoreLine,
} from "./backtest";
import { brier, mae, type CalibrationBin } from "./metrics";
import { predictGame } from "./predict";
import { simulateGame } from "./montecarlo";
import { DEFAULT_RATING_OPTIONS, fitRatings } from "./ratings";
import type { RatingOptions, SeasonGame } from "./types";

export interface SegmentReport {
  name: string;
  n: number;
  scores: ScoreLine[];
  margin: DistributionCheck;
  total: DistributionCheck;
  calibration: { home: { bins: CalibrationBin[]; ece: number }; favourite: { bins: CalibrationBin[]; ece: number } };
  naiveCalibration: { home: { bins: CalibrationBin[]; ece: number } };
  comparisons: Comparison[];
  totalsLine: ReturnType<typeof totalsLineCheck>;
}

export interface BacktestReport {
  generated: string;
  source: string;
  games: number;
  options: RatingOptions;
  seed: number;
  segments: SegmentReport[];
  perRound: { round: string; label: string; segment: string; n: number; brier: Record<ModelKey, number>; mae: Record<ModelKey, number> }[];
  finalFit: { hfa: number; sigmaMargin: number; sigmaTotal: number; rho: number; intercept: number; top10: { rank: number; name: string; rating: number; se: number; off: number; def: number }[] };
  mcCheck: { a: string; b: string; site: number; closedForm: number; monteCarlo: number; se: number; withinThreeSe: boolean };
  gate: { brierBeatsNaive: boolean; maeBeatsNaive: boolean; brierBeatsNaiveHfa: boolean; maeBeatsNaiveHfa: boolean; ship: boolean };
}

const SEGMENTS: { name: string; keep: (r: BacktestRow) => boolean }[] = [
  { name: "test: week 9+ and postseason (headline)", keep: (r) => segmentOf(r) === "test" },
  { name: "test, FBS vs FBS only", keep: (r) => segmentOf(r) === "test" && r.fbsVsFbs },
  { name: "tuning: weeks 4–8 (hyperparameters chosen here)", keep: (r) => segmentOf(r) === "tune" },
  { name: "all weeks 4+ (tuning + test)", keep: (r) => segmentOf(r) !== "burnin" },
  { name: "burn-in: weeks 1–3", keep: (r) => segmentOf(r) === "burnin" },
];

export function buildReport(games: readonly SeasonGame[], source: string, o: RatingOptions = DEFAULT_RATING_OPTIONS, seed = 2025): BacktestReport {
  const rows = runBacktest(games, o);
  const segments = SEGMENTS.map(({ name, keep }) => {
    const r = rows.filter(keep);
    return {
      name,
      n: r.length,
      scores: scoreModels(r),
      margin: distributionCheck(r, "margin"),
      total: distributionCheck(r, "total"),
      calibration: calibrationTables(r),
      naiveCalibration: { home: calibrationTables(r, "naiveHfa").home },
      comparisons: compare(r, ["naive", "naiveHfa", "home"], seed),
      totalsLine: totalsLineCheck(r),
    };
  });
  const rounds = [...new Set(rows.map((r) => r.round))];
  const perRound = rounds.map((key) => {
    const r = rows.filter((x) => x.round === key);
    const rec = (f: (k: ModelKey) => number) => Object.fromEntries(MODEL_KEYS.map((k) => [k, f(k)])) as Record<ModelKey, number>;
    return {
      round: key,
      label: r[0].roundLabel,
      segment: segmentOf(r[0]),
      n: r.length,
      brier: rec((k) =>
        brier(
          r.map((x) => x.f[k].p),
          r.map((x) => x.y),
        ),
      ),
      mae: rec((k) =>
        mae(
          r.map((x) => x.f[k].mu),
          r.map((x) => x.actualMargin),
        ),
      ),
    };
  });
  const fit = fitRatings(games, o);
  const fbsTeams = fit.teams.filter((t) => t.teamId !== "FCS");
  const a = fbsTeams.find((t) => t.rank === 1)!;
  const b = fbsTeams.find((t) => t.rank === 10)!;
  const pred = predictGame(fit, a.teamId, b.teamId, 0);
  const mc = simulateGame(pred, { trials: 100_000, seed });
  const head = segments[0].scores;
  const get = (k: ModelKey) => head.find((s) => s.model === k)!;
  const gate = {
    brierBeatsNaive: get("ratings").brier < get("naive").brier,
    maeBeatsNaive: get("ratings").mae < get("naive").mae,
    brierBeatsNaiveHfa: get("ratings").brier < get("naiveHfa").brier,
    maeBeatsNaiveHfa: get("ratings").mae < get("naiveHfa").mae,
    ship: false,
  };
  gate.ship = gate.brierBeatsNaive && gate.maeBeatsNaive;
  return {
    generated: new Date().toISOString(),
    source,
    games: games.length,
    options: o,
    seed,
    segments,
    perRound,
    finalFit: {
      hfa: fit.hfa,
      sigmaMargin: fit.sigmaMargin,
      sigmaTotal: fit.sigmaTotal,
      rho: fit.rhoMarginTotal,
      intercept: fit.intercept,
      top10: [...fbsTeams]
        .sort((x, y) => x.rank - y.rank)
        .slice(0, 10)
        .map((t) => ({ rank: t.rank, name: t.name, rating: t.rating, se: t.se, off: t.off, def: t.def })),
    },
    mcCheck: {
      a: a.name,
      b: b.name,
      site: 0,
      closedForm: pred.pWinA,
      monteCarlo: mc.pWinA,
      se: mc.seWin,
      withinThreeSe: Math.abs(mc.pWinA - pred.pWinA) < 3 * mc.seWin,
    },
    gate,
  };
}

// ---------- markdown ----------

const f = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const pc = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : "–");

export function optionsText(o: RatingOptions): string {
  const inf = (x: number) => (Number.isFinite(x) ? String(x) : "∞");
  return `λ = ${o.lambda}, half-life = ${inf(o.halfLifeWeeks)} weeks, MOV cap = ${inf(o.cap)}, λ_H = ${o.lambdaHfa} (H0 = ${o.hfaPrior}), λ_FCS = ${o.lambdaFcs}, λ_total = ${o.lambdaTotal}, κ_margin = ${o.ratingVarScale}, κ_total = ${o.totalVarScale}, σ priors = ${o.sigmaMarginPrior}/${o.sigmaTotalPrior} pts (weight ${o.sigmaPriorGames} games)`;
}

export function scoreTable(s: SegmentReport): string {
  const lines = [
    "| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const r of s.scores)
    lines.push(`| ${r.label} | ${r.n} | ${f(r.brier, 4)} | ${f(r.logLoss, 4)} | ${pc(r.accuracy)} | ${f(r.mae, 2)} | ${f(r.rmse, 2)} | ${f(r.ece, 3)} | ${f(r.totalMae, 2)} |`);
  return lines.join("\n");
}

export function calibrationTable(bins: CalibrationBin[]): string {
  const lines = ["| Bin | n | Mean predicted | Observed | Wilson 95% CI |", "|---|---:|---:|---:|---|"];
  for (const b of bins)
    lines.push(`| ${b.lo.toFixed(1)}–${b.hi.toFixed(1)} | ${b.n} | ${b.n ? f(b.meanP) : "–"} | ${b.n ? f(b.observed) : "–"} | ${b.n ? `${f(b.ciLo)}–${f(b.ciHi)}` : "–"} |`);
  return lines.join("\n");
}

export function reportMarkdown(r: BacktestReport): string {
  const out: string[] = [];
  out.push(`Source: ${r.source} (${r.games} games). Generated ${r.generated}. Bootstrap seed ${r.seed}.`);
  out.push("", `Hyperparameters: ${optionsText(r.options)}.`);
  for (const s of r.segments) {
    out.push("", `### ${s.name} (N = ${s.n})`, "", scoreTable(s));
    const cmp = s.comparisons
      .map((c) => `| ${MODEL_LABELS[c.baseline]} | ${c.metric} | ${f(c.mean, 4)} | ${f(c.lo, 4)} to ${f(c.hi, 4)} | ${c.hi < 0 ? "model better" : c.lo > 0 ? "model worse" : "no clear difference"} |`)
      .join("\n");
    out.push("", "Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:", "", "| Baseline | Metric | Mean diff | 95% CI | Verdict |", "|---|---|---:|---|---|", cmp);
    out.push(
      "",
      `σ check — margin: predicted σ (RMS) ${f(s.margin.meanPredictedSigma, 1)} vs empirical RMSE ${f(s.margin.empiricalRmse, 1)}; |error| ≤ 1σ ${pc(s.margin.coverage1)} (target 68.3%), ≤ 1.28σ ${pc(s.margin.coverage80)} (target 80%); PIT deciles ${s.margin.pit.join(" / ")}.`,
      `σ check — total: predicted σ ${f(s.total.meanPredictedSigma, 1)} vs empirical RMSE ${f(s.total.empiricalRmse, 1)}; ≤ 1σ ${pc(s.total.coverage1)}, ≤ 1.28σ ${pc(s.total.coverage80)}; PIT deciles ${s.total.pit.join(" / ")}.`,
      `Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings ${f(s.totalsLine.brierModel, 4)}, naive ${f(s.totalsLine.brierNaive, 4)}, coin ${f(s.totalsLine.brierCoin, 4)}.`,
    );
    if (s.name.startsWith("test: week 9+")) {
      out.push("", "Calibration, ratings model, home-team perspective (10 equal-width bins):", "", calibrationTable(s.calibration.home.bins), "", `ECE ${f(s.calibration.home.ece)}.`);
      out.push("", "Calibration, ratings model, folded to the favourite (p ≥ 0.5):", "", calibrationTable(s.calibration.favourite.bins), "", `ECE ${f(s.calibration.favourite.ece)}.`);
      out.push("", `For comparison, naive + 2.5 home edge ECE ${f(s.naiveCalibration.home.ece)}.`);
    }
  }
  out.push("", "### Per round", "", "| Round | Segment | N | Brier ratings | Brier naive+HFA | Brier home | MAE ratings | MAE naive+HFA | MAE home |", "|---|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const p of r.perRound)
    out.push(`| ${p.label} | ${p.segment} | ${p.n} | ${f(p.brier.ratings, 4)} | ${f(p.brier.naiveHfa, 4)} | ${f(p.brier.home, 4)} | ${f(p.mae.ratings, 2)} | ${f(p.mae.naiveHfa, 2)} | ${f(p.mae.home, 2)} |`);
  const ff = r.finalFit;
  out.push(
    "",
    `### Final fit (all games)`,
    "",
    `HFA ${f(ff.hfa, 2)} pts · σ_margin ${f(ff.sigmaMargin, 2)} · σ_total ${f(ff.sigmaTotal, 2)} · ρ(margin, total residuals) ${f(ff.rho, 3)} · average-vs-average total ${f(ff.intercept, 1)}.`,
    "",
    "| Rank | Team | Rating | SE | Off | Def |",
    "|---:|---|---:|---:|---:|---:|",
    ...ff.top10.map((t) => `| ${t.rank} | ${t.name} | ${f(t.rating, 1)} | ${f(t.se, 1)} | ${f(t.off, 1)} | ${f(t.def, 1)} |`),
    "",
    `Monte Carlo cross-check (${r.mcCheck.a} vs ${r.mcCheck.b}, neutral, 100,000 trials, seed ${r.seed}): closed form ${f(r.mcCheck.closedForm, 4)}, MC ${f(r.mcCheck.monteCarlo, 4)} ± ${f(r.mcCheck.se, 4)} → ${r.mcCheck.withinThreeSe ? "within 3 SE" : "OUTSIDE 3 SE"}.`,
    "",
    `Gate (headline segment): Brier beats naive ${r.gate.brierBeatsNaive ? "yes" : "NO"}, MAE beats naive ${r.gate.maeBeatsNaive ? "yes" : "NO"}; vs naive + home edge: Brier ${r.gate.brierBeatsNaiveHfa ? "yes" : "NO"}, MAE ${r.gate.maeBeatsNaiveHfa ? "yes" : "NO"} → ${r.gate.ship ? "SHIP" : "DO NOT SHIP"}.`,
  );
  return out.join("\n");
}
