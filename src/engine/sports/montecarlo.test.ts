import { describe, expect, it } from "vitest";
import { normCdf } from "../distributions";
import { simulateGame } from "./montecarlo";
import type { GamePrediction } from "./types";

const pred = (mu: number, sigma: number, muT = 52, sigT = 16): GamePrediction => ({
  site: 0,
  muMargin: mu,
  sigmaMargin: sigma,
  pWinA: normCdf(mu / sigma),
  pWinB: 1 - normCdf(mu / sigma),
  muTotal: muT,
  sigmaTotal: sigT,
  interval80: [0, 0],
  parts: { noiseSd: sigma, ratingSd: 0 },
});

describe("simulateGame (seeded MC cross-check)", () => {
  it("P(win) matches Φ(μ/σ) within 3 SE for several (μ, σ), including μ = 0", () => {
    const N = 100_000;
    for (const [mu, sigma] of [
      [0, 15],
      [3, 14],
      [-7.5, 16],
      [21, 13],
      [1, 25],
    ]) {
      const p = normCdf(mu / sigma);
      const mc = simulateGame(pred(mu, sigma), { trials: N, seed: 123 });
      expect(Math.abs(mc.pWinA - p)).toBeLessThan(3 * Math.sqrt((p * (1 - p)) / N));
    }
  });

  it("is reproducible from the seed and reports lines, means and the clip rate", () => {
    const a = simulateGame(pred(5, 15), { trials: 20_000, seed: 9, marginLine: 7, totalLine: 52.5, rho: 0.1 });
    const b = simulateGame(pred(5, 15), { trials: 20_000, seed: 9, marginLine: 7, totalLine: 52.5, rho: 0.1 });
    expect(a).toEqual(b);
    expect(Math.abs(a.meanMargin - 5)).toBeLessThan(4 * (15 / Math.sqrt(20_000)));
    expect(Math.abs(a.pCover! - (1 - normCdf(2 / 15)))).toBeLessThan(0.015);
    expect(Math.abs(a.pOver! - (1 - normCdf(0.5 / 16)))).toBeLessThan(0.015);
    expect(a.pWinAndOver!).toBeLessThan(Math.min(a.pWinA, a.pOver!));
    expect(a.clipRate).toBeGreaterThanOrEqual(0);
    expect(a.clipRate).toBeLessThan(0.05);
  });
});
