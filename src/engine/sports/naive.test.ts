import { describe, expect, it } from "vitest";
import { createRng } from "../rng";
import { naivePredict, naiveTeams, pClampedWin } from "./naive";
import type { SeasonGame } from "./types";

describe("pClampedWin", () => {
  it("equals 0.5 for identical teams with no edge, and matches Monte Carlo of max(0,X) − max(0,Y) + e > 0", () => {
    expect(pClampedWin(28, 14, 28, 14, 0)).toBeCloseTo(0.5 - 0.5 * 0.0228 ** 2, 2); // both 0 → tie counts as not a win
    const rng = createRng(5);
    for (const [mx, sx, my, sy, e] of [
      [30, 12, 20, 14, 0],
      [5, 10, 8, 9, 2.5],
      [24, 14, 31, 10, -2.5],
    ]) {
      const N = 200_000;
      let w = 0;
      for (let i = 0; i < N; i++) if (Math.max(0, mx + sx * rng.normal()) - Math.max(0, my + sy * rng.normal()) + e > 0) w++;
      const p = pClampedWin(mx, sx, my, sy, e);
      expect(Math.abs(w / N - p)).toBeLessThan(4 * Math.sqrt((p * (1 - p)) / N));
    }
  });
});

describe("naivePredict (the previous app model)", () => {
  const g = (id: string, date: string, h: string, hs: number, a: string, as: number): SeasonGame => ({ id, date, neutral: false, homeId: h, home: h, homeScore: hs, awayId: a, away: a, awayScore: as });
  const games = [g("1", "2025-09-01T00:00Z", "1", 35, "2", 10), g("2", "2025-09-08T00:00Z", "3", 21, "1", 24), g("3", "2025-09-08T00:00Z", "2", 17, "3", 20)];

  it("uses only games before the cutoff and averages (PF_A + PA_B)/2", () => {
    const t = naiveTeams(games, Date.parse("2025-09-05T00:00Z")); // only game 1
    expect(t.pf.get("1")).toEqual([35]);
    expect(t.pf.has("3")).toBe(false);
    const all = naiveTeams(games, Infinity);
    const next: SeasonGame = g("9", "2025-09-15T00:00Z", "1", 0, "2", 0);
    const p = naivePredict(all, next, 0);
    // team 1: PF (35+24)/2, PA (10+21)/2; team 2: PF (10+17)/2, PA (35+20)/2
    const muH = ((35 + 24) / 2 + (35 + 20) / 2) / 2;
    const muA = ((10 + 17) / 2 + (10 + 21) / 2) / 2;
    expect(p.muMargin).toBeCloseTo(muH - muA, 12);
    expect(p.muTotal).toBeCloseTo(muH + muA, 12);
    expect(naivePredict(all, next, 2.5).muMargin).toBeCloseTo(muH - muA + 2.5, 12);
    expect(naivePredict(all, { ...next, neutral: true }, 2.5).muMargin).toBeCloseTo(muH - muA, 12);
    expect(p.pHome).toBeGreaterThan(0.5);
  });

  it("falls back to the league average for teams with no games", () => {
    const t = naiveTeams(games, Infinity);
    const p = naivePredict(t, g("9", "2025-09-15T00:00Z", "77", 0, "78", 0));
    expect(p.muMargin).toBeCloseTo(0, 12);
    expect(p.pHome).toBeCloseTo(0.5, 2);
  });
});
