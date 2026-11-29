/**
 * The *previous* app model, reproduced as a backtest baseline (from buildMatchupModel in ../propose.ts):
 *   A_pts ~ N((PF_A + PA_B)/2, sd_A) and B_pts likewise, independent, clamped at 0 (max(0, x)),
 *   margin = A_pts − B_pts + home_edge. Per-team averages from each team's own games only (no opponent
 *   adjustment). Small samples blend the score SD towards 14 points, exactly as the app does.
 */
import { normCdf } from "../distributions";
import { kickoff } from "./games";
import type { SeasonGame } from "./types";

const TYPICAL_POINTS_SD = 14;
const MIN_GAMES_FOR_SD = 4;

interface MeanSd {
  mean: number;
  sd: number;
  n: number;
}

function meanSd(values: number[], fallbackMean: number): MeanSd {
  const n = values.length;
  if (n === 0) return { mean: fallbackMean, sd: TYPICAL_POINTS_SD, n };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1)) : 0;
  return { mean, sd, n };
}

function shrunkSd(sd: number, n: number): number {
  if (n >= MIN_GAMES_FOR_SD) return sd;
  return (n * sd + (MIN_GAMES_FOR_SD - n) * TYPICAL_POINTS_SD) / MIN_GAMES_FOR_SD;
}

export interface NaiveTeams {
  pf: Map<string, number[]>;
  pa: Map<string, number[]>;
  leaguePoints: number;
}

/** Per-team points for/against from games strictly before `cutoff`. */
export function naiveTeams(games: readonly SeasonGame[], cutoff: number): NaiveTeams {
  const pf = new Map<string, number[]>();
  const pa = new Map<string, number[]>();
  let sum = 0;
  let n = 0;
  const push = (m: Map<string, number[]>, id: string, v: number) => {
    const a = m.get(id) ?? [];
    a.push(v);
    m.set(id, a);
  };
  for (const g of games) {
    if (kickoff(g) >= cutoff) continue;
    push(pf, g.homeId, g.homeScore);
    push(pa, g.homeId, g.awayScore);
    push(pf, g.awayId, g.awayScore);
    push(pa, g.awayId, g.homeScore);
    sum += g.homeScore + g.awayScore;
    n += 2;
  }
  return { pf, pa, leaguePoints: n ? sum / n : 28 };
}

/** P(max(0,X) − max(0,Y) + e > 0) for independent normals X, Y (Simpson's rule over X > 0). */
export function pClampedWin(muX: number, sdX: number, muY: number, sdY: number, e: number): number {
  const sx = Math.max(sdX, 1e-6);
  const sy = Math.max(sdY, 1e-6);
  const py = (c: number) => (c > 0 ? normCdf((c - muY) / sy) : 0);
  // X ≤ 0 → A scores 0: wins iff e > max(0, Y), i.e. Y < e (needs e > 0)
  let p = normCdf(-muX / sx) * py(e);
  const lo = 0;
  const hi = Math.max(1, muX + 9 * sx);
  const steps = 400; // even
  const h = (hi - lo) / steps;
  let s = 0;
  for (let i = 0; i <= steps; i++) {
    const x = lo + i * h;
    const f = (Math.exp(-0.5 * ((x - muX) / sx) ** 2) / (sx * Math.sqrt(2 * Math.PI))) * py(x + e);
    s += f * (i === 0 || i === steps ? 1 : i % 2 ? 4 : 2);
  }
  p += (s * h) / 3;
  return Math.min(1, Math.max(0, p));
}

export interface NaivePrediction {
  pHome: number;
  muMargin: number;
  muTotal: number;
}

/** Naive model for one game, home perspective; `homeEdge` points for the home team at non-neutral sites. */
export function naivePredict(t: NaiveTeams, g: SeasonGame, homeEdge = 0): NaivePrediction {
  const stat = (m: Map<string, number[]>, id: string) => meanSd(m.get(id) ?? [], t.leaguePoints);
  const pfH = stat(t.pf, g.homeId);
  const paH = stat(t.pa, g.homeId);
  const pfA = stat(t.pf, g.awayId);
  const paA = stat(t.pa, g.awayId);
  const sdOf = (x: MeanSd, y: MeanSd) => Math.sqrt((shrunkSd(x.sd, x.n) ** 2 + shrunkSd(y.sd, y.n) ** 2) / 2);
  const muH = (pfH.mean + paA.mean) / 2;
  const muA = (pfA.mean + paH.mean) / 2;
  const e = g.neutral ? 0 : homeEdge;
  return { pHome: pClampedWin(muH, sdOf(pfH, paA), muA, sdOf(pfA, paH), e), muMargin: muH - muA + e, muTotal: muH + muA };
}
