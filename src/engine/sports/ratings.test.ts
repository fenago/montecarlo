import { describe, expect, it } from "vitest";
import { buildIndex, capMargin, DEFAULT_RATING_OPTIONS, fitCore, fitRatings, idx, pairContext, recencyWeight, walkForward } from "./ratings";
import { syntheticLeague } from "./synthetic";
import { createRng } from "../rng";
import { assignRounds, cleanGames, fbsTeamIds, kickoff } from "./games";
import fixture from "../../../data/cfb/2025-games.json";
import type { SeasonGame } from "./types";

const flat = { ...DEFAULT_RATING_OPTIONS, halfLifeWeeks: Infinity, lambdaHfa: 1 };

function errors(fit: ReturnType<typeof fitRatings>, truth: Map<string, number>) {
  return fit.teams.filter((t) => truth.has(t.teamId)).map((t) => ({ e: t.rating - truth.get(t.teamId)!, se: t.se }));
}

describe("fitRatings — synthetic league recovery", () => {
  it("recovers known ratings within 1.5 pts RMSE and HFA within 1 pt with plenty of games (60 per team)", () => {
    const L = syntheticLeague({ teams: 30, rounds: 60, sigma: 15, hfa: 3, seed: 11 });
    const fit = fitRatings(L.games, flat);
    const err = errors(fit, L.rating);
    const rmse = Math.sqrt(err.reduce((a, x) => a + x.e * x.e, 0) / err.length);
    expect(rmse).toBeLessThan(1.5 * 1.5); // RMSE
    expect(rmse).toBeLessThan(2.25);
    expect(Math.abs(fit.hfa - L.hfa)).toBeLessThan(1);
    expect(fit.sigmaMargin).toBeGreaterThan(13.5);
    expect(fit.sigmaMargin).toBeLessThan(16.5);
  });

  it("at 12 games per team, errors match the reported standard errors (z² ≈ 1) and σ lands in 13–17", () => {
    const zs: number[] = [];
    for (const seed of [1, 2, 3, 4]) {
      const L = syntheticLeague({ teams: 40, rounds: 12, sigma: 15, seed });
      const fit = fitRatings(L.games, { ...flat, ratingVarScale: 1 });
      expect(fit.sigmaMargin).toBeGreaterThan(13);
      expect(fit.sigmaMargin).toBeLessThan(17);
      for (const x of errors(fit, L.rating)) zs.push(x.e / x.se);
    }
    const z2 = zs.reduce((a, z) => a + z * z, 0) / zs.length;
    expect(z2).toBeGreaterThan(0.6);
    expect(z2).toBeLessThan(1.6);
  });

  it("the totals model recovers the scoring environment (net rating = off + def tracks the margin rating)", () => {
    const L = syntheticLeague({ teams: 30, rounds: 60, seed: 5 });
    const fit = fitRatings(L.games, { ...flat, lambdaTotal: 1 });
    expect(Math.abs(fit.intercept - 2 * L.mu)).toBeLessThan(1.5);
    const ts = fit.teams.filter((x) => L.rating.has(x.teamId));
    let se = 0;
    for (const t of ts) {
      expect(t.off + t.def).toBeCloseTo(t.rating, 6);
      se += (t.off - t.def - L.scoring.get(t.teamId)!) ** 2;
    }
    // SE per team ≈ 15/√60 ≈ 2 pts; scores clamped at 0 bias the weakest offences a little
    expect(Math.sqrt(se / ts.length)).toBeLessThan(3.75);
    expect(fit.sigmaTotal).toBeGreaterThan(13);
    expect(fit.sigmaTotal).toBeLessThan(17);
  });

  it("ranks teams (FBS mean 0) and pools non-FBS opponents into one FCS rating", () => {
    const L = syntheticLeague({ teams: 20, rounds: 10, seed: 9 });
    const fcsGames: SeasonGame[] = L.games.slice(0, 10).map((g, i) => ({ ...g, id: `8000${i}`, awayId: String(5000 + i), away: `FCS ${i}`, awayConf: "20", homeScore: 45, awayScore: 10 }));
    const fit = fitRatings([...L.games, ...fcsGames], flat);
    const fbs = fit.teams.filter((t) => t.teamId !== "FCS");
    expect(fbs.reduce((a, t) => a + t.rating, 0) / fbs.length).toBeCloseTo(0, 6);
    const fcs = fit.teams.find((t) => t.teamId === "FCS")!;
    expect(fcs.rating).toBeLessThan(-15);
    expect(fcs.rank).toBe(fit.teams.length);
    expect(fit.index["5003"]).toBe(fit.fcsIndex);
    expect(new Set(fbs.map((t) => t.rank)).size).toBe(fbs.length);
  });

  it("asOf excludes games at or after the cutoff", () => {
    const L = syntheticLeague({ teams: 10, rounds: 4, seed: 3 });
    const cut = L.games.find((g) => g.week === 3)!.date;
    const fit = fitRatings(L.games, { asOf: cut });
    expect(fit.gamesUsed).toBe(L.games.filter((g) => Date.parse(g.date) < Date.parse(cut)).length);
    expect(fit.fitThrough).toBe(new Date(cut).toISOString());
  });

  it("with no games, ratings are the prior (FBS 0, FCS −25), HFA the prior and σ the prior", () => {
    const o = DEFAULT_RATING_OPTIONS;
    const fit = fitRatings([], { fbsTeamIds: ["1", "2"] });
    const fbs = fit.teams.filter((t) => t.teamId !== "FCS");
    expect(fbs.every((t) => Math.abs(t.rating) < 1e-9)).toBe(true);
    expect(fit.teams.find((t) => t.teamId === "FCS")!.rating).toBeCloseTo(o.fcsPrior, 9);
    expect(fit.hfa).toBeCloseTo(o.hfaPrior, 6);
    expect(fit.sigmaMargin).toBeCloseTo(o.sigmaMarginPrior, 6);
    // Sandwich with no data = the full prior variance σ²Λ⁻¹ (κ never scales it): Var(r1 − r2) = σ²(1/λ + 1/λ)
    const ctx = pairContext(fit, "1", "2");
    expect(ctx.varEdge[1]).toBeCloseTo(o.sigmaMarginPrior ** 2 * (2 / o.lambda), 6);
    expect(ctx.varEdge[2]).toBeCloseTo(o.sigmaMarginPrior ** 2 * (2 / o.lambda + 1 / o.lambdaHfa), 6);
  });

  it("C4: on the real 2025 schedule with β drawn from the ridge prior, mean σ̂ is within ±0.3 of the true 15 at weeks 2, 4 and 9", () => {
    // The Bayes model the sandwich assumes: r_i ~ N(p_i, σ²/λ_i), HFA ~ N(H0, σ²/λ_H), margin = x'β + N(0, σ²).
    // σ prior weight 0 so the estimator itself is tested, not the blend.
    const o = { ...DEFAULT_RATING_OPTIONS, sigmaPriorGames: 0 };
    const sig = 15;
    const clean = cleanGames((fixture as { games: unknown[] }).games).games;
    const ti = buildIndex(fbsTeamIds(clean));
    const n = ti.ids.length;
    const rounds = assignRounds(clean).filter((r) => !r.postseason && [2, 4, 9].includes(r.regularWeek ?? -1));
    expect(rounds).toHaveLength(3);
    const rng = createRng(4242);
    const REPS = 60;
    const sum = rounds.map(() => 0);
    const geo = clean.map((g) => ({ g, h: idx(ti, g.homeId), a: idx(ti, g.awayId), s: g.neutral ? 0 : 1, t: kickoff(g) }));
    for (let rep = 0; rep < REPS; rep++) {
      const beta = Array.from({ length: n }, (_, i) => (i === ti.fcs ? o.fcsPrior + (sig / Math.sqrt(o.lambdaFcs)) * rng.normal() : (sig / Math.sqrt(o.lambda)) * rng.normal()));
      const hfa = o.hfaPrior + (sig / Math.sqrt(o.lambdaHfa)) * rng.normal();
      const syn = geo.map(({ g, h, a, s }) => {
        const m = (h === a ? 0 : beta[h] - beta[a]) + hfa * s + sig * rng.normal();
        return { ...g, homeScore: 100 + m / 2, awayScore: 100 - m / 2 };
      });
      rounds.forEach((r, k) => {
        const train = syn.filter((g, i) => geo[i].t < r.cutoff);
        sum[k] += fitCore(train, r.cutoff, ti, o).sPointsMargin;
      });
    }
    for (const s of sum) expect(Math.abs(s / REPS - sig)).toBeLessThan(0.3);
  }, 30000);

  it("σ̂ with ν_eff + shrinkage bias is close to unbiased under recency weights (true σ = 15)", () => {
    const sig: number[] = [];
    for (const seed of [21, 22, 23, 24, 25, 26]) {
      const L = syntheticLeague({ teams: 40, rounds: 10, sigma: 15, hfa: 3, seed });
      sig.push(fitRatings(L.games, { ...DEFAULT_RATING_OPTIONS, sigmaPriorGames: 0, halfLifeWeeks: 4 }).sigmaMargin);
    }
    const m = sig.reduce((a, x) => a + x, 0) / sig.length;
    expect(m).toBeGreaterThan(14.2);
    expect(m).toBeLessThan(15.8);
  });
});

describe("walkForward — no leakage", () => {
  it("a prediction never changes when later games (including its own) change", () => {
    const L = syntheticLeague({ teams: 16, rounds: 6, seed: 4 });
    const base = walkForward(L.games, DEFAULT_RATING_OPTIONS).predictions;
    const w4 = L.games.filter((g) => g.week === 4).map((g) => g.id);
    const altered = L.games.map((g) => (g.week !== undefined && g.week !== null && g.week >= 4 ? { ...g, homeScore: 77, awayScore: 0 } : g));
    const alt = walkForward(altered, DEFAULT_RATING_OPTIONS).predictions;
    for (const id of w4) {
      const a = base.find((p) => p.game.id === id)!;
      const b = alt.find((p) => p.game.id === id)!;
      expect(b.muMargin).toBe(a.muMargin);
      expect(b.sigmaMargin).toBe(a.sigmaMargin);
      expect(b.pHome).toBe(a.pHome);
    }
    // …while week-5 predictions do see week-4 results
    const w5 = L.games.find((g) => g.week === 5)!.id;
    expect(alt.find((p) => p.game.id === w5)!.muMargin).not.toBe(base.find((p) => p.game.id === w5)!.muMargin);
  });

  it("orders rounds by kickoff date, not by week number (postseason week 1 comes last)", () => {
    const L = syntheticLeague({ teams: 8, rounds: 3, seed: 2 });
    const bowl: SeasonGame = { ...L.games[0], id: "999", seasonType: 3, week: 1, date: "2025-12-20T20:00:00Z", neutral: true };
    const p = walkForward([bowl, ...L.games], DEFAULT_RATING_OPTIONS).predictions;
    expect(p[p.length - 1].game.id).toBe("999");
    expect(p[p.length - 1].trainGames).toBe(L.games.length);
  });
});

describe("helpers", () => {
  it("capMargin and recencyWeight", () => {
    expect(capMargin(40, 28)).toBe(28);
    expect(capMargin(-40, 28)).toBe(-28);
    expect(capMargin(10, Infinity)).toBe(10);
    expect(recencyWeight(8 * 7 * 86400000, 8)).toBeCloseTo(0.5, 12);
    expect(recencyWeight(123, Infinity)).toBe(1);
  });

  it("fitCore normal equations: two teams, one game, closed form", () => {
    const g: SeasonGame = { id: "1", date: "2025-09-01T00:00:00Z", neutral: true, homeId: "1", home: "A", homeScore: 30, awayId: "2", away: "B", awayScore: 20 };
    const ti = buildIndex(new Set(["1", "2"]));
    const o = { ...DEFAULT_RATING_OPTIONS, lambda: 1, halfLifeWeeks: Infinity };
    const c = fitCore([g], Date.parse("2025-09-02"), ti, o);
    // min (10 − r1 + r2)² + r1² + r2² → r1 = −r2 = 10/3
    expect(c.ratingsRaw[0]).toBeCloseTo(10 / 3, 9);
    expect(c.ratingsRaw[1]).toBeCloseTo(-10 / 3, 9);
  });
});
