import { describe, expect, it } from "vitest";
import { normCdf } from "../distributions";
import { CFB_LIMITATIONS, TOTAL_RANGE_NOTE, describePrediction, lineProbabilities, predictGame, predictPair, spreadProbabilities, totalProbabilities } from "./predict";
import { fitRatings } from "./ratings";
import { syntheticLeague } from "./synthetic";
import type { PairContext } from "./types";

const ctx: PairContext = {
  a: { id: "1", name: "Georgia Bulldogs", rating: 14, se: 4, off: 6, def: 8, games: 12, rank: 5 },
  b: { id: "2", name: "Alabama Crimson Tide", rating: 10, se: 4, off: 5, def: 5, games: 12, rank: 9 },
  hfa: 3,
  varEdge: [30, 25, 30],
  muTotal: 50,
  varTotalMean: 9,
  sigmaMargin: 15,
  sigmaTotal: 16,
  rho: 0.1,
  fbsTeams: 136,
};

describe("predictPair", () => {
  it("margin, σ and P(win) follow the closed form at each site", () => {
    for (const site of [1, 0, -1] as const) {
      const p = predictPair(ctx, site);
      expect(p.muMargin).toBeCloseTo(4 + 3 * site, 12);
      expect(p.sigmaMargin).toBeCloseTo(Math.sqrt(225 + ctx.varEdge[site + 1]), 12);
      expect(p.pWinA).toBeCloseTo(normCdf(p.muMargin / p.sigmaMargin), 12);
      expect(p.pWinA + p.pWinB).toBeCloseTo(1, 12);
      expect(p.muTotal).toBe(50); // venue doesn't move the total
      expect(p.sigmaTotal).toBeCloseTo(Math.sqrt(256 + 9), 12);
      expect(p.interval80[1] - p.interval80[0]).toBeCloseTo(2 * 1.2815515655446004 * p.sigmaMargin, 9);
    }
  });

  it("predictGame from a fit is antisymmetric in the teams", () => {
    const L = syntheticLeague({ teams: 12, rounds: 8, seed: 1 });
    const fit = fitRatings(L.games);
    const ab = predictGame(fit, "1000", "1001", 1);
    const ba = predictGame(fit, "1001", "1000", -1);
    expect(ab.muMargin).toBeCloseTo(-ba.muMargin, 9);
    expect(ab.sigmaMargin).toBeCloseTo(ba.sigmaMargin, 9);
    expect(ab.pWinA).toBeCloseTo(ba.pWinB, 9);
  });
});

describe("lines", () => {
  it("half-point lines have no push; whole lines use a continuity correction", () => {
    const h = lineProbabilities(3, 14, 3.5);
    expect(h.pPush).toBe(0);
    expect(h.pCover).toBeCloseTo(1 - normCdf(0.5 / 14), 12);
    const w = lineProbabilities(3, 14, 7);
    expect(w.pPush).toBeCloseTo(normCdf(0.5 / 14 + 4 / 14) - normCdf(-0.5 / 14 + 4 / 14), 12);
    expect(w.pCover + w.pPush + w.pLose).toBeCloseTo(1, 12);
  });

  it("sign convention: favourite −7 covers iff M > 7; underdog +7 covers iff M > −7", () => {
    const p = predictPair(ctx, 0); // A favoured by 4
    const fav = spreadProbabilities(p, -7); // A −7
    expect(fav.pCover).toBeCloseTo(1 - normCdf((7.5 - p.muMargin) / p.sigmaMargin), 12);
    // B +7 is the other side of A −7: B covers iff A doesn't, pushes together
    const bSide = spreadProbabilities({ ...p, muMargin: -p.muMargin }, 7);
    expect(fav.pCover + bSide.pCover + fav.pPush).toBeCloseTo(1, 12);
    expect(bSide.pPush).toBeCloseTo(fav.pPush, 12);
    const dog = spreadProbabilities(p, 7); // A +7
    expect(dog.pCover).toBeGreaterThan(p.pWinA);
  });

  it("totals: over + push + under = 1", () => {
    const t = totalProbabilities(predictPair(ctx, 0), 50);
    expect(t.over + t.push + t.under).toBeCloseTo(1, 12);
    expect(t.over).toBeCloseTo(t.under, 12);
  });
});

describe("describePrediction", () => {
  it("names the favourite, the venue and flags uncertainty; limitations cover the required caveats", () => {
    const s = describePrediction(predictPair({ ...ctx, varEdge: [80, 80, 80] }, 1), "Georgia", "Alabama");
    expect(s[0]).toMatch(/Georgia wins about \d+% of the time \(Georgia at home\)/);
    expect(s[1]).toMatch(/Georgia by 7\.0 points/);
    expect(s.some((x) => /uncertain/.test(x))).toBe(true);
    const all = CFB_LIMITATIONS.join(" ");
    for (const w of [/injur/i, /quarterback/i, /weather/i, /motivation/i, /coaching/i, /transfer/i, /FCS/]) expect(all).toMatch(w);
  });
});

describe("TOTAL_RANGE_NOTE (C6)", () => {
  it("states the 2025 totals-range coverage in plain words, without symbols", () => {
    for (const w of [/2025/, /64%/, /68%/, /bowl games it was only 54%/, /further from the estimate than shown/]) expect(TOTAL_RANGE_NOTE).toMatch(w);
    expect(TOTAL_RANGE_NOTE).not.toMatch(/σ|sigma|±|standard deviation/i);
  });
});
