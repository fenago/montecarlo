/**
 * Seeded Monte Carlo cross-check of the closed form (uses the engine's mulberry32 + Box–Muller RNG).
 *   z1, z2 ~ N(0,1);  M = μ_M + σ_M z1;  T = μ_T + σ_T (ρ z1 + √(1−ρ²) z2)
 *   score_A = (T + M)/2, score_B = (T − M)/2 (clipped at 0; clip rate reported)
 */
import { createRng } from "../rng";
import type { GamePrediction } from "./types";

export interface McSummary {
  trials: number;
  pWinA: number;
  seWin: number;
  meanMargin: number;
  meanTotal: number;
  pCover?: number; // P(M > marginLine)
  pOver?: number; // P(T > totalLine)
  pWinAndOver?: number;
  clipRate: number;
}

export function simulateGame(
  p: GamePrediction,
  opts: { trials?: number; seed?: number; rho?: number; marginLine?: number; totalLine?: number } = {},
): McSummary {
  const trials = opts.trials ?? 100_000;
  const rng = createRng(opts.seed ?? 42);
  const rho = Math.max(-0.99, Math.min(0.99, opts.rho ?? 0));
  const c = Math.sqrt(1 - rho * rho);
  let wins = 0;
  let sumM = 0;
  let sumT = 0;
  let cover = 0;
  let over = 0;
  let winOver = 0;
  let clipped = 0;
  for (let i = 0; i < trials; i++) {
    const z1 = rng.normal();
    const z2 = rng.normal();
    const m = p.muMargin + p.sigmaMargin * z1;
    const t = p.muTotal + p.sigmaTotal * (rho * z1 + c * z2);
    if ((t + m) / 2 < 0 || (t - m) / 2 < 0) clipped++;
    if (m > 0) wins++;
    sumM += m;
    sumT += t;
    if (opts.marginLine !== undefined && m > opts.marginLine) cover++;
    if (opts.totalLine !== undefined && t > opts.totalLine) {
      over++;
      if (m > 0) winOver++;
    }
  }
  const pWinA = wins / trials;
  return {
    trials,
    pWinA,
    seWin: Math.sqrt((pWinA * (1 - pWinA)) / trials),
    meanMargin: sumM / trials,
    meanTotal: sumT / trials,
    ...(opts.marginLine !== undefined ? { pCover: cover / trials } : {}),
    ...(opts.totalLine !== undefined ? { pOver: over / trials, pWinAndOver: winOver / trials } : {}),
    clipRate: clipped / trials,
  };
}
