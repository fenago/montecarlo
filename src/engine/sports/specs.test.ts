import { describe, expect, it } from "vitest";
import { profileDataset } from "../../data/profile";
import { buildMatchupDataset, teamGamesFromSeason } from "../../data/sources/collegeFootball";
import { buildSpecFromChoice, proposeModel } from "../propose";
import { simulate } from "../simulate";
import { migrateSpec } from "../migrate";
import { validateSpec, type ProposalChoice } from "../spec";
import type { Dataset } from "../types";
import fixture from "../../../data/cfb/2025-games.json";
import { normCdf } from "../distributions";
import { predictPair, TOTAL_RANGE_NOTE } from "./predict";
import { fitRatings } from "./ratings";
import { buildCfbMeta, cfbHomeEdge, cfbSpecInfo, orientContext, parseCfbQuestion, readCfbMeta, wholeNumberNote, type CfbMatchupMeta } from "./specs";
import type { SeasonGame, Site } from "./types";

const games = (fixture as { games: SeasonGame[] }).games;
const UGA = "61";
const BAMA = "333";
const fit = fitRatings(games);

function matchup(site: Site | null = null): { dataset: Dataset; meta: CfbMatchupMeta } {
  const a = teamGamesFromSeason(games, UGA)!;
  const b = teamGamesFromSeason(games, BAMA)!;
  const meta = buildCfbMeta(fit, { id: UGA, name: a.team.name }, { id: BAMA, name: b.team.name }, { season: 2025, source: "fixture", asOf: "2026-11-29", site });
  return { dataset: { ...buildMatchupDataset(a, b), meta: meta as unknown as Record<string, unknown> }, meta };
}

describe("parseCfbQuestion", () => {
  it("separates totals from margins (\"over\" alone is not a total)", () => {
    expect(parseCfbQuestion("What's the chance Georgia beats Alabama?")).toEqual({ market: "margin" });
    expect(parseCfbQuestion("Will Georgia win over Alabama?").market).toBe("margin");
    expect(parseCfbQuestion("Will Georgia beat Alabama by over 7?").market).toBe("margin");
    expect(parseCfbQuestion("Georgia +7: do they cover?")).toEqual({ market: "margin", spreadTarget: -7 });
    expect(parseCfbQuestion("Will the total go over 52.5?")).toMatchObject({ market: "total", totalLine: 52.5, totalDirection: "above" });
    expect(parseCfbQuestion("Georgia vs Alabama under 48 points")).toMatchObject({ market: "total", totalLine: 48, totalDirection: "below" });
    expect(parseCfbQuestion("How many total points will be scored?")).toEqual({ market: "total", totalDirection: "above" });
  });

  it("reads 'lose' and 'fewer than' in the right direction (statistician review fix)", () => {
    expect(parseCfbQuestion("Will Georgia lose by fewer than 7?")).toEqual({ market: "margin", spreadTarget: -6.5, spreadDirection: "above", strict: 7 });
    expect(parseCfbQuestion("Will Georgia lose by under 3?")).toEqual({ market: "margin", spreadTarget: -2.5, spreadDirection: "above", strict: 3 });
    expect(parseCfbQuestion("Will Georgia lose by more than 7?")).toEqual({ market: "margin", spreadTarget: -7.5, spreadDirection: "below", strict: 7 });
    // strict "more than N" on a whole N is ≥ N + 1 (> N + 0.5); half-point numbers are used as given
    expect(parseCfbQuestion("Will Georgia beat Alabama by more than 7?")).toEqual({ market: "margin", spreadTarget: 7.5, spreadDirection: "above", strict: 7 });
    expect(parseCfbQuestion("Will Georgia win by over 3?")).toEqual({ market: "margin", spreadTarget: 3.5, spreadDirection: "above", strict: 3 });
    expect(parseCfbQuestion("Will Georgia win by more than 6.5?")).toEqual({ market: "margin" });
    expect(parseCfbQuestion("Will Georgia lose by more than 6.5?")).toEqual({ market: "margin", spreadTarget: -6.5, spreadDirection: "below" });
    // "at least N" / "N or more" is ≥ N: margins are whole numbers, so > N − 0.5
    expect(parseCfbQuestion("Will Georgia beat Alabama by at least 10?")).toEqual({ market: "margin", spreadTarget: 9.5, spreadDirection: "above", atLeast: 10 });
    expect(parseCfbQuestion("Will Georgia win by 7 or more?")).toEqual({ market: "margin", spreadTarget: 6.5, spreadDirection: "above", atLeast: 7 });
    expect(parseCfbQuestion("Will Georgia win by at least 6.5?")).toEqual({ market: "margin", spreadTarget: 6.5, spreadDirection: "above", atLeast: 6.5 });
    expect(parseCfbQuestion("Will Georgia lose by at least 3?")).toEqual({ market: "margin", spreadTarget: -2.5, spreadDirection: "below", atLeast: 3 });
    expect(parseCfbQuestion("Will Georgia lose by 14 or more?")).toEqual({ market: "margin", spreadTarget: -13.5, spreadDirection: "below", atLeast: 14 });
    // "N points or more" (statistician wave-4 re-review: previously fell through to the generic > N)
    expect(parseCfbQuestion("Will Georgia win by 7 points or more?")).toEqual({ market: "margin", spreadTarget: 6.5, spreadDirection: "above", atLeast: 7 });
    expect(parseCfbQuestion("Will Georgia lose by 3 points or more?")).toEqual({ market: "margin", spreadTarget: -2.5, spreadDirection: "below", atLeast: 3 });
    expect(parseCfbQuestion("Will Georgia lose to Alabama?")).toEqual({ market: "margin", spreadTarget: 0, spreadDirection: "below" });
    expect(parseCfbQuestion("Will they score fewer than 45 total points?")).toMatchObject({ market: "total", totalLine: 45, totalDirection: "below", totalCut: 44.5 });
    // totals continuity correction: strict → ±0.5 away from N, inclusive → ±0.5 towards it; O/U book lines and x.5 untouched
    expect(parseCfbQuestion("Will the total go over 52 points?")).toMatchObject({ totalLine: 52, totalDirection: "above", totalCut: 52.5 });
    expect(parseCfbQuestion("Will they score at least 50 total points?")).toEqual({ market: "total", totalLine: 50, totalDirection: "above", totalCut: 49.5, totalInclusive: true });
    expect(parseCfbQuestion("Will they score at most 45 total points?")).toEqual({ market: "total", totalLine: 45, totalDirection: "below", totalCut: 45.5, totalInclusive: true });
    expect(parseCfbQuestion("Georgia vs Alabama o/u 52")).toEqual({ market: "total", totalLine: 52, totalDirection: "above" });
    expect(parseCfbQuestion("Will the total go over 52.5?")).not.toHaveProperty("totalCut");
    expect(parseCfbQuestion("Will the total be less than 50 points?")).toMatchObject({ market: "total", totalLine: 50, totalDirection: "below" });
    expect(parseCfbQuestion("Will they score no more than 45 total points?")).toMatchObject({ totalDirection: "below", totalCut: 45.5, totalInclusive: true });
    expect(parseCfbQuestion("over/under 52.5 total?")).toMatchObject({ totalLine: 52.5, totalDirection: "above" });
    // statistician wave-5 fix: the stated line must not be dropped (previously replaced by ⌊μ_T⌋ + 0.5), and
    // "combine for … points" is a total, not a margin of 52
    expect(parseCfbQuestion("Will the total be 50 or more?")).toEqual({ market: "total", totalLine: 50, totalDirection: "above", totalCut: 49.5, totalInclusive: true });
    expect(parseCfbQuestion("45 or fewer total points?")).toEqual({ market: "total", totalLine: 45, totalDirection: "below", totalCut: 45.5, totalInclusive: true });
    expect(parseCfbQuestion("Will both teams score more than 52 combined?")).toEqual({ market: "total", totalLine: 52, totalDirection: "above", totalCut: 52.5 });
    expect(parseCfbQuestion("Will Georgia and Alabama combine for more than 52 points?")).toEqual({ market: "total", totalLine: 52, totalDirection: "above", totalCut: 52.5 });
    expect(parseCfbQuestion("Will the 2025 Georgia vs Alabama total be 50 or more?")).toMatchObject({ totalLine: 50, totalCut: 49.5 });
  });
});

describe("wholeNumberNote (why a half-point cut-off is used)", () => {
  const note = (q: string) => wholeNumberNote(parseCfbQuestion(q));
  it("explains each margin correction in plain words", () => {
    expect(note("Will Georgia beat Alabama by more than 7?")).toBe(
      "Scores are whole numbers, so 'more than 7' means winning by 8 or more — we use 7.5 as the cut-off.",
    );
    expect(note("Will Georgia win by at least 10?")).toBe(
      "Scores are whole numbers, so 'win by at least 10' includes winning by exactly 10 — we use 9.5 as the cut-off.",
    );
    expect(note("Will Georgia lose by 7 or more?")).toBe(
      "Scores are whole numbers, so 'lose by at least 7' includes losing by exactly 7 — we use 6.5 as the cut-off.",
    );
    expect(note("Will Georgia lose by more than 7?")).toBe(
      "Scores are whole numbers, so 'lose by more than 7' means losing by 8 or more — we use 7.5 as the cut-off.",
    );
    expect(note("Will Georgia lose by fewer than 7?")).toBe(
      "Scores are whole numbers, so 'lose by fewer than 7' means losing by 6 or less (or winning) — we use 6.5 as the cut-off.",
    );
  });
  it("explains each total correction in plain words", () => {
    expect(note("Will Georgia and Alabama score over 54 total points?")).toBe(
      "Scores are whole numbers, so 'over 54' means a total of 55 or more points — we use 54.5 as the cut-off.",
    );
    expect(note("Will Georgia and Alabama score at least 55 total points?")).toBe(
      "Scores are whole numbers, so 'at least 55' means a total of 55 or more points — we use 54.5 as the cut-off.",
    );
    expect(note("Will Georgia and Alabama score under 48 total points?")).toBe(
      "Scores are whole numbers, so 'under 48' means a total of 47 or fewer points — we use 47.5 as the cut-off.",
    );
    expect(note("Will Georgia and Alabama score at most 45 total points?")).toBe(
      "Scores are whole numbers, so 'at most 45' means a total of 45 or fewer points — we use 45.5 as the cut-off.",
    );
  });
  it("is null when no correction was made (half-point numbers, book lines, plain win, signed spreads)", () => {
    for (const q of [
      "Will Georgia beat Alabama?",
      "Will Georgia lose?",
      "Georgia +3.5 vs Alabama",
      "Will Georgia win by at least 6.5?",
      "Will Georgia beat Alabama by more than 7.5?",
      "Will Georgia and Alabama go under 45.5 total points?",
      "Georgia vs Alabama o/u 52",
    ])
      expect(note(q)).toBeNull();
  });
});

describe("meta", () => {
  it("readCfbMeta accepts the loader's meta and rejects anything else", () => {
    const { dataset } = matchup();
    expect(readCfbMeta(dataset)?.teams.a.id).toBe(UGA);
    expect(readCfbMeta({ meta: { kind: "other" } })).toBeNull();
    expect(readCfbMeta({ meta: { kind: "cfb-matchup", teams: {} } })).toBeNull();
    expect(readCfbMeta({})).toBeNull();
  });

  it("orientContext swaps teams, mirrors the site and keeps the prediction consistent", () => {
    const { meta } = matchup(1);
    const fwd = orientContext(meta, meta.teams.a.name);
    const rev = orientContext(meta, meta.teams.b.name);
    expect(rev.swapped).toBe(true);
    expect(rev.site).toBe(-1);
    const p = predictPair(fwd.ctx, fwd.site);
    const q = predictPair(rev.ctx, rev.site);
    expect(p.muMargin).toBeCloseTo(-q.muMargin, 9);
    expect(p.sigmaMargin).toBeCloseTo(q.sigmaMargin, 9);
    expect(cfbHomeEdge(meta, meta.teams.a.name, 1)).toBeCloseTo(fit.hfa, 2);
    expect(meta.table[0].rank).toBe(1);
    expect(meta.table.length).toBe(fit.fbsTeamIds.length);
  });
});

describe("proposeModel with a CFB season fit", () => {
  it("builds a valid margin spec: rating_edge + home_edge + noise, MC agrees with the closed form", () => {
    const { dataset, meta } = matchup(0);
    const profiles = profileDataset(dataset);
    const prop = proposeModel("What's the chance Alabama Crimson Tide beats Georgia Bulldogs?", dataset, profiles);
    const v = validateSpec(prop.spec, profiles);
    expect(v.ok).toBe(true);
    const s = prop.spec;
    expect(s.template).toBe("matchup");
    expect(s.output.label).toBe("Alabama Crimson Tide win margin");
    expect(s.target).toEqual({ value: 0, direction: "above", label: "Win" });
    const m = s.model;
    if (m.kind !== "variables") throw new Error("variables");
    expect(m.expression).toBe("rating_edge + home_edge + noise");
    expect(m.inputs.map((i) => i.id)).toEqual(["rating_edge", "home_edge", "noise"]);
    expect(s.parameters.map((p) => p.id)).toEqual(["trials", "target", "homeEdge", "noiseSd"]);
    expect(s.assumptions.join(" ")).toMatch(/Injuries, quarterback changes/);
    expect(cfbSpecInfo(s)).toEqual({ market: "margin", a: "Alabama Crimson Tide", b: "Georgia Bulldogs" });
    const { ctx, site } = orientContext(meta, "Alabama Crimson Tide");
    const p = predictPair(ctx, site);
    const r = simulate({ ...s, trials: 100_000 }, dataset);
    const se = Math.sqrt((p.pWinA * (1 - p.pWinA)) / 100_000);
    expect(Math.abs(r.probability! - p.pWinA)).toBeLessThan(3 * se + 1e-3); // +rounding of spec parameters
    expect(Math.abs(r.stats.sd - p.sigmaMargin)).toBeLessThan(0.3);
  });

  it("reads spreads and venue: 'by more than 7' at home", () => {
    const { dataset } = matchup(1);
    const profiles = profileDataset(dataset);
    const s = proposeModel("Will Georgia beat Alabama by more than 7?", dataset, profiles).spec;
    expect(s.target).toEqual({ value: 7.5, direction: "above", label: "Win by more than 7" });
    expect(s.assumptions.join(" ")).not.toMatch(/push/);
    expect(s.assumptions).toContain("Scores are whole numbers, so 'more than 7' means winning by 8 or more — we use 7.5 as the cut-off.");
    if (s.model.kind !== "variables") throw new Error("variables");
    expect(s.model.inputs[1].dist).toEqual({ type: "constant", value: Math.round(fit.hfa * 100) / 100 });
    const plus = proposeModel("Georgia +3.5 vs Alabama", dataset, profiles).spec;
    expect(plus.target?.value).toBe(-3.5);
  });

  it("'by at least 10' is simulated as ≥ 10 (margin > 9.5) and labelled as asked", () => {
    const { dataset } = matchup(1);
    const profiles = profileDataset(dataset);
    const s = proposeModel("Will Georgia beat Alabama by at least 10?", dataset, profiles).spec;
    expect(s.target).toEqual({ value: 9.5, direction: "above", label: "Win by at least 10" });
    expect(s.assumptions.join(" ")).not.toMatch(/push/);
    const lose = proposeModel("Will Georgia lose by 7 or more?", dataset, profiles).spec;
    expect(lose.target).toEqual({ value: -6.5, direction: "below", label: "Lose by at least 7" });
  });

  it("'lose by more than 7' simulates P(margin ≤ −8), i.e. margin < −7.5, and matches the closed form", () => {
    const { dataset, meta } = matchup(0);
    const profiles = profileDataset(dataset);
    const s = proposeModel("Will Georgia lose by more than 7?", dataset, profiles).spec;
    expect(validateSpec(s, profiles).ok).toBe(true);
    expect(s.target).toEqual({ value: -7.5, direction: "below", label: "Lose by more than 7" });
    const { ctx, site } = orientContext(meta, "Georgia Bulldogs");
    const p = predictPair(ctx, site);
    const exact = normCdf((-7.5 - p.muMargin) / p.sigmaMargin);
    const r = simulate({ ...s, trials: 100_000 }, dataset);
    expect(Math.abs(r.probability! - exact)).toBeLessThan(3 * Math.sqrt((exact * (1 - exact)) / 100_000) + 1e-3);
    const fewer = proposeModel("Will Georgia lose by fewer than 7?", dataset, profiles).spec;
    expect(fewer.target).toEqual({ value: -6.5, direction: "above", label: "Lose by fewer than 7 (or win)" });
  });

  it("emits full v2 variables models (dependence, paramUncertainty, no sampling) and cfbSpecInfo still reads them", () => {
    const { dataset } = matchup(0);
    const profiles = profileDataset(dataset);
    for (const q of ["Will Georgia beat Alabama?", "Will Georgia and Alabama score over 50 total points?"]) {
      const s = proposeModel(q, dataset, profiles).spec;
      if (s.model.kind !== "variables") throw new Error("variables");
      expect(s.model.dependence).toEqual({ method: "independent", source: "default" });
      expect(s.model.paramUncertainty).toBe("off");
      expect(s.model).not.toHaveProperty("sampling");
      for (const i of s.model.inputs) expect(i.dist).not.toHaveProperty("truncateAtZero");
      expect(cfbSpecInfo(s)?.a).toBe("Georgia Bulldogs");
      expect(migrateSpec(s).model).toEqual(s.model);
    }
  });

  it("whole-number totals get a continuity correction: 'over 50' → > 50.5, 'at least 50' → > 49.5", () => {
    const { dataset } = matchup(0);
    const profiles = profileDataset(dataset);
    const over = proposeModel("Will Georgia and Alabama score over 50 total points?", dataset, profiles).spec;
    expect(over.target).toEqual({ value: 50.5, direction: "above", label: "Over 50" });
    const atl = proposeModel("Will Georgia and Alabama score at least 50 total points?", dataset, profiles).spec;
    expect(atl.target).toEqual({ value: 49.5, direction: "above", label: "At least 50" });
    const most = proposeModel("Will Georgia and Alabama score at most 45 total points?", dataset, profiles).spec;
    expect(most.target).toEqual({ value: 45.5, direction: "below", label: "At most 45" });
    expect(most.assumptions.join(" ")).not.toMatch(/push/);
    expect(atl.assumptions).toContain("Scores are whole numbers, so 'at least 50' means a total of 50 or more points — we use 49.5 as the cut-off.");
    expect(over.assumptions.filter((a) => a.startsWith("Scores are whole numbers"))).toHaveLength(1);
  });

  it("builds a total-points spec for over/under questions", () => {
    const { dataset, meta } = matchup(0);
    const profiles = profileDataset(dataset);
    const prop = proposeModel("Will Georgia and Alabama go under 45.5 total points?", dataset, profiles);
    expect(validateSpec(prop.spec, profiles).ok).toBe(true);
    const s = prop.spec;
    expect(s.template).toBe("single-metric");
    expect(s.target).toEqual({ value: 45.5, direction: "below", label: "Under 45.5" });
    if (s.model.kind !== "variables") throw new Error("variables");
    expect(s.model.expression).toBe("expected_total + noise_total");
    expect(s.parameters.map((p) => p.id)).toEqual(["trials", "target", "noiseSd"]);
    const p = predictPair(meta.context, 0);
    const r = simulate({ ...s, trials: 50_000 }, dataset);
    expect(Math.abs(r.stats.mean - p.muTotal)).toBeLessThan(0.5);
    expect(Math.abs(r.stats.sd - p.sigmaTotal)).toBeLessThan(0.4);
    // no number in the question → a half-point line near the expectation
    const q = proposeModel("How many total points will Georgia and Alabama score?", dataset, profiles).spec;
    expect(Math.abs(q.target!.value - p.muTotal)).toBeLessThanOrEqual(0.5);
    expect(q.target!.value % 1).toBeCloseTo(0.5, 9);
  });

  it("total-points specs carry the totals-range caveat (C6); margin specs do not", () => {
    const { dataset } = matchup(0);
    const profiles = profileDataset(dataset);
    for (const q of [
      "Will Georgia and Alabama go under 45.5 total points?",
      "Will Georgia and Alabama score over 50 total points?",
      "How many total points will Georgia and Alabama score?",
    ]) {
      const s = proposeModel(q, dataset, profiles).spec;
      expect(s.template).toBe("single-metric");
      expect(s.assumptions.filter((a) => a === TOTAL_RANGE_NOTE)).toHaveLength(1);
    }
    const m = proposeModel("Will Georgia beat Alabama?", dataset, profiles).spec;
    expect(m.assumptions).not.toContain(TOTAL_RANGE_NOTE);
    expect(m.assumptions.join(" ")).not.toMatch(/whole numbers/);
  });

  it("a Claude-style choice goes through the same builder; wrong team names are rejected", () => {
    const { dataset } = matchup(0);
    const profiles = profileDataset(dataset);
    const choice: ProposalChoice = {
      template: "matchup",
      title: "Georgia vs Alabama",
      explanation: "Ratings-based game simulation.",
      assumptions: [],
      columns: { label: null, amount: null, probability: null, low: null, mode: null, high: null },
      inputs: [],
      expression: null,
      horizon: null,
      periodLabel: null,
      aggregate: null,
      output: { label: "Georgia win margin", unit: "number" },
      target: { value: 0, direction: "above", label: null },
      matchup: { teamColumn: "team", pointsFor: "points_for", pointsAgainst: "points_against", teamA: "Georgia Bulldogs", teamB: "Alabama Crimson Tide" },
      confidence: "high",
      alternatives: [],
    };
    const s = buildSpecFromChoice(choice, dataset, profiles);
    expect(validateSpec(s, profiles).ok).toBe(true);
    expect(s.model.kind === "variables" && s.model.expression).toBe("rating_edge + home_edge + noise");
    expect(() => buildSpecFromChoice({ ...choice, matchup: { ...choice.matchup!, teamA: "Auburn Tigers" } }, dataset, profiles)).toThrow(/teams must be/);
  });

  it("explanations stay within 80 words for long team names", () => {
    const [ida, idb] = fit.teams
      .filter((t) => t.teamId !== "FCS")
      .sort((x, y) => y.name.split(/\s+/).length - x.name.split(/\s+/).length || y.name.length - x.name.length)
      .slice(0, 2)
      .map((t) => t.teamId);
    const a = teamGamesFromSeason(games, ida)!;
    const b = teamGamesFromSeason(games, idb)!;
    const meta = buildCfbMeta(fit, { id: ida, name: a.team.name }, { id: idb, name: b.team.name }, { season: 2025, source: "espn-live", asOf: "2026-01-20" });
    const ds = { ...buildMatchupDataset(a, b), meta: meta as unknown as Record<string, unknown> };
    const profiles = profileDataset(ds);
    for (const q of ["Who wins?", "Will they cover +7?", "over 60.5 total points?"]) {
      const v = validateSpec(proposeModel(q, ds, profiles).spec, profiles);
      expect(v.ok ? [] : v.errors).toEqual([]);
    }
  });
});
