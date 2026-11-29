/**
 * Closed-form game outcomes from a rating fit (owner: sports-analytics-modeler).
 *   M ~ N(μ_M, σ_M²),  μ_M = a(r_A − r_B) + HFA·site,  σ_M² = σ_ε² + a²·Var(r_A − r_B [+ HFA·site])
 *   T ~ N(μ_T, σ_T²),  μ_T = c + t_A + t_B,             σ_T² = σ_T,ε² + Var(μ̂_T)
 * P(A wins) = Φ(μ_M/σ_M) (overtime: no ties). Monte Carlo cross-check lives in ./montecarlo.ts.
 */
import { normCdf } from "../distributions";
import { pairContext } from "./ratings";
import type { GamePrediction, PairContext, RatingsFit, Site } from "./types";

const Z80 = 1.2815515655446004;

export function predictPair(ctx: PairContext, site: Site): GamePrediction {
  const muMargin = ctx.a.rating - ctx.b.rating + ctx.hfa * site;
  const ratingVar = ctx.varEdge[site + 1];
  const sigmaMargin = Math.sqrt(ctx.sigmaMargin ** 2 + ratingVar);
  const pWinA = normCdf(muMargin / sigmaMargin);
  const sigmaTotal = Math.sqrt(ctx.sigmaTotal ** 2 + ctx.varTotalMean);
  return {
    site,
    muMargin,
    sigmaMargin,
    pWinA,
    pWinB: 1 - pWinA,
    muTotal: ctx.muTotal,
    sigmaTotal,
    interval80: [muMargin - Z80 * sigmaMargin, muMargin + Z80 * sigmaMargin],
    parts: { noiseSd: ctx.sigmaMargin, ratingSd: Math.sqrt(ratingVar) },
  };
}

/** Predict team A vs team B (ESPN ids) at `site` (+1 A home, 0 neutral, −1 A away). */
export function predictGame(fit: RatingsFit, aId: string, bId: string, site: Site): GamePrediction {
  return predictPair(pairContext(fit, aId, bId), site);
}

export interface LineProbabilities {
  line: number;
  pCover: number; // P(event) — A covers / total goes over
  pPush: number;
  pLose: number;
}

const isInteger = (x: number) => Math.abs(x - Math.round(x)) < 1e-9;

/**
 * P(X > line), P(X = line), P(X < line) for X ~ N(μ, σ) of an integer-valued score quantity.
 * Half-point lines have no push; whole-number lines use a ±0.5 continuity correction.
 */
export function lineProbabilities(mu: number, sigma: number, line: number): LineProbabilities {
  if (isInteger(line)) {
    const hi = normCdf((line + 0.5 - mu) / sigma);
    const lo = normCdf((line - 0.5 - mu) / sigma);
    return { line, pCover: 1 - hi, pPush: hi - lo, pLose: lo };
  }
  const c = normCdf((line - mu) / sigma);
  return { line, pCover: 1 - c, pPush: 0, pLose: c };
}

/**
 * Spread from team A's perspective in sportsbook notation: A −7 (favourite) covers iff M > 7;
 * A +7 (underdog) covers iff M > −7. `spread` is the signed number shown next to A (−7 or +7).
 */
export function spreadProbabilities(p: GamePrediction, spread: number): LineProbabilities {
  const r = lineProbabilities(p.muMargin, p.sigmaMargin, -spread);
  return { ...r, line: spread };
}

export function totalProbabilities(p: GamePrediction, line: number): { over: number; push: number; under: number } {
  const r = lineProbabilities(p.muTotal, p.sigmaTotal, line);
  return { over: r.pCover, push: r.pPush, under: r.pLose };
}

/** What every user-facing CFB result must say is *not* modelled. */
export const CFB_LIMITATIONS = [
  "Injuries, quarterback changes and opt-outs aren't included: ratings only see the scores.",
  "Weather, motivation and coaching changes aren't included.",
  "Ratings use only this season's scores, starting near average, so roster turnover and transfers aren't captured.",
  "All non-FBS (FCS) opponents share one rating.",
];

/**
 * Totals-range caveat (statistician condition C6, wave 5). Backtest of 2025 weeks 9+ and bowls: 63.7% of actual
 * totals inside the predicted ±1σ_T range against a nominal 68.3%; postseason 54.3% (n = 46). Keep in sync with
 * docs/research/college-football-model.md "Known limits". No model number changes with it. Wording: ux-designer.
 */
export const TOTAL_RANGE_NOTE =
  "We checked this on late-season and bowl games from 2025. The real total landed inside the give-or-take range 64% of the time, against about 68% expected. For bowl games it was only 54%. So real totals can land further from the estimate than shown, especially in bowl games.";

/** More-details expansion of the "Weather, motivation…" limitation (copy.md `cfb.assume.context.more`). */
export const CFB_CONTEXT_MORE = "For example rivalries, bowl games, or having nothing left to play for.";

export function siteWords(site: Site, aName: string, bName: string): string {
  return site === 1 ? `${aName} at home` : site === -1 ? `${bName} at home` : "a neutral site";
}

const pct = (p: number) => `${Math.round(p * 100)}%`;
const pts = (x: number) => `${Math.abs(x) < 0.05 ? "0" : Math.abs(x).toFixed(1)}`;

/** Plain-English sentences for the numbers (wording to be reviewed by ux-designer). */
export function describePrediction(p: GamePrediction, aName: string, bName: string): string[] {
  const fav = p.muMargin >= 0 ? aName : bName;
  const lines = [
    `${aName} wins about ${pct(p.pWinA)} of the time (${siteWords(p.site, aName, bName)}).`,
    `Expected margin: ${fav} by ${pts(p.muMargin)} points, give or take about ${p.sigmaMargin.toFixed(0)} in a typical game.`,
    `8 games in 10 should land between ${marginPhrase(p.interval80[0], aName, bName)} and ${marginPhrase(p.interval80[1], aName, bName)}.`,
    `Expected total: about ${p.muTotal.toFixed(0)} points, give or take ${p.sigmaTotal.toFixed(0)}.`,
  ];
  if (p.parts.ratingSd > 6) lines.push("The ratings are still uncertain (few games played), so the range is wide.");
  return lines;
}

function marginPhrase(m: number, a: string, b: string): string {
  const n = Math.round(Math.abs(m));
  return n === 0 ? "a game decided in overtime" : m > 0 ? `${a} by ${n}` : `${b} by ${n}`;
}
