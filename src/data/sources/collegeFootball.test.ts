import { afterEach, describe, expect, it, vi } from "vitest";
import { profileDataset } from "../profile";
import { buildMatchupDataset, defaultSeason, loadMatchup, matchupQuestion, type CfbGame } from "./collegeFootball";

const g = (date: string, week: number, opponent: string, pf: number, pa: number, homeAway: CfbGame["homeAway"] = "home"): CfbGame => ({
  date,
  week,
  opponent,
  opponentId: "1",
  homeAway,
  pointsFor: pf,
  pointsAgainst: pa,
  won: pf > pa,
});

const alabama = {
  team: { id: "333", name: "Alabama Crimson Tide" },
  season: 2025,
  games: [
    g("2025-09-06T16:00Z", 2, "UL Monroe", 73, 0),
    g("2025-08-30T19:30Z", 1, "Florida State Seminoles", 17, 31, "away"),
    g("2025-09-13T16:00Z", 3, "Wisconsin Badgers", 38, 14),
    g("2025-09-27T16:00Z", 5, "Georgia Bulldogs", 24, 21, "away"),
    g("2025-10-04T16:00Z", 6, "Vanderbilt Commodores", 30, 14),
  ],
};
const auburn = {
  team: { id: "2", name: "Auburn Tigers" },
  season: 2025,
  games: [
    g("2025-08-30T19:30Z", 1, "Baylor Bears", 38, 24, "away"),
    g("2025-09-06T16:00Z", 2, "Ball State Cardinals", 42, 10),
    g("2025-09-13T16:00Z", 3, "South Alabama Jaguars", 31, 15),
    g("2025-09-20T16:00Z", 4, "Oklahoma Sooners", 17, 24, "away"),
    g("2025-12-31T16:00Z", 15, "Bowl Opponent", 27, 27, "neutral"),
  ],
};

describe("defaultSeason", () => {
  it("uses this year from August, else last year", () => {
    expect(defaultSeason(new Date(2026, 7, 1))).toBe(2026);
    expect(defaultSeason(new Date(2026, 10, 29))).toBe(2026);
    expect(defaultSeason(new Date(2026, 6, 31))).toBe(2025);
    expect(defaultSeason(new Date(2027, 0, 5))).toBe(2026);
  });
});

describe("matchupQuestion", () => {
  it("phrases the question", () => {
    expect(matchupQuestion("Alabama Crimson Tide", "Auburn Tigers")).toBe("What's the chance Alabama Crimson Tide beats Auburn Tigers?");
  });
});

describe("buildMatchupDataset", () => {
  const ds = buildMatchupDataset(alabama, auburn);
  it("names the dataset and lays out columns", () => {
    expect(ds.name).toBe("Alabama Crimson Tide vs Auburn Tigers (2025)");
    expect(ds.columns).toEqual(["team", "opponent", "week", "home_away", "points_for", "points_against"]);
    expect(ds.rows).toHaveLength(10);
  });
  it("puts A's rows first, each team in date order", () => {
    expect(ds.rows.slice(0, 5).every((r) => r.team === "Alabama Crimson Tide")).toBe(true);
    expect(ds.rows.slice(5).every((r) => r.team === "Auburn Tigers")).toBe(true);
    expect(ds.rows[0]).toEqual({
      team: "Alabama Crimson Tide",
      opponent: "Florida State Seminoles",
      week: 1,
      home_away: "away",
      points_for: 17,
      points_against: 31,
    });
    expect(ds.rows[9].home_away).toBe("neutral");
  });
  it("profiles team as category and points as numbers", () => {
    const p = Object.fromEntries(profileDataset(ds).map((c) => [c.name, c]));
    expect(p.team.type).toBe("category");
    expect(p.team.distinct).toBe(2);
    expect(p.home_away.type).toBe("category");
    expect(p.points_for.type).toBe("number");
    expect(p.points_against.type).toBe("number");
    expect(p.points_for.numeric!.mean).toBeCloseTo((73 + 17 + 38 + 24 + 30 + 38 + 42 + 31 + 17 + 27) / 10, 10);
  });
  it("warns when a team has few or no games", () => {
    const w = buildMatchupDataset({ ...alabama, games: alabama.games.slice(0, 2) }, { ...auburn, games: [] }).warnings;
    expect(w.some((x) => /only 2/.test(x))).toBe(true);
    expect(w.some((x) => /No completed games/.test(x))).toBe(true);
  });
});

describe("loadMatchup", () => {
  afterEach(() => vi.unstubAllGlobals());
  const seasonGames = [
    { id: "1", season: 2025, seasonType: 2, week: 1, date: "2025-08-30T19:30Z", neutral: false, homeId: "52", home: "Florida State Seminoles", homeScore: 31, awayId: "333", away: "Alabama Crimson Tide", awayScore: 17, homeConf: "1", awayConf: "8" },
    { id: "2", season: 2025, seasonType: 2, week: 1, date: "2025-08-30T19:30Z", neutral: false, homeId: "239", home: "Baylor Bears", homeScore: 24, awayId: "2", away: "Auburn Tigers", awayScore: 38, homeConf: "4", awayConf: "8" },
    { id: "3", season: 2025, seasonType: 2, week: 2, date: "2025-09-06T16:00Z", neutral: false, homeId: "333", home: "Alabama Crimson Tide", homeScore: 73, awayId: "2433", away: "UL Monroe Warhawks", awayScore: 0, homeConf: "8", awayConf: "37" },
    { id: "4", season: 2025, seasonType: 2, week: 3, date: "2025-09-13T16:00Z", neutral: false, homeId: "2", home: "Auburn Tigers", homeScore: 31, awayId: "52", away: "Florida State Seminoles", awayScore: 15, homeConf: "8", awayConf: "1" },
  ];
  const seasonBody = { season: 2025, games: seasonGames, fbsTeamIds: ["52", "333", "239", "2", "2433"], fetchedAt: "2025-09-14T00:00:00Z", complete: true, missing: [] };

  it("fetches the whole season, fits ratings and attaches cfb-matchup meta", async () => {
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(url.includes("action=season") ? seasonBody : { error: "x" }), { status: url.includes("action=season") ? 200 : 500 }));
    vi.stubGlobal("fetch", fetchMock);
    const ds = await loadMatchup("333", "2", 2025, { site: 1 });
    expect(fetchMock).toHaveBeenCalledWith("/api/cfb?action=season&season=2025", expect.anything());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(ds.rows).toHaveLength(4); // 2 Alabama + 2 Auburn games
    expect(ds.rows[0]).toMatchObject({ team: "Alabama Crimson Tide", opponent: "Florida State Seminoles", home_away: "away", points_for: 17 });
    const meta = ds.meta as { kind: string; source: string; site: number; teams: { a: { name: string } }; context: { a: { games: number } }; table: unknown[] };
    expect(meta).toMatchObject({ kind: "cfb-matchup", source: "espn-live", site: 1, teams: { a: { name: "Alabama Crimson Tide" } } });
    expect(meta.context.a.games).toBe(2);
    expect(meta.table).toHaveLength(5);
  });

  it("warns when ESPN returned a partial season", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...seasonBody, complete: false, missing: ["20251001-20251007"] }), { status: 200 })));
    const ds = await loadMatchup("333", "2", 2025);
    expect(ds.warnings.some((w) => /didn't return every week/.test(w))).toBe(true);
  });

  it("falls back to the saved 2025 season when the live feed fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Couldn't reach ESPN." }), { status: 502 })));
    const ds = await loadMatchup("333", "61", 2025);
    expect((ds.meta as { source: string }).source).toBe("fixture");
    expect(ds.warnings.some((w) => /saved 2025 results \(as of [A-Z][a-z]{2} \d{1,2}, \d{4}\)/.test(w))).toBe(true);
    expect(ds.rows.length).toBeGreaterThan(20);
  });

  it("falls back to per-team schedules (no opponent adjustment) when no season is available", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("action=season")) return new Response(JSON.stringify({ error: "down" }), { status: 502 });
      const body = url.includes("team=333") ? alabama : auburn;
      return new Response(JSON.stringify(body), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const ds = await loadMatchup("333", "2", 2024);
    expect(fetchMock).toHaveBeenCalledWith("/api/cfb?action=games&team=333&season=2024", expect.anything());
    expect(ds.rows).toHaveLength(10);
    expect(ds.meta).toBeUndefined();
    expect(ds.warnings.some((w) => /without adjusting for opponents/.test(w))).toBe(true);
    expect(profileDataset(ds).length).toBe(6);
  });

  it("surfaces the function's error message when everything fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Couldn't reach ESPN." }), { status: 502 })));
    await expect(loadMatchup("333", "2", 2024)).rejects.toThrow(/Couldn't reach ESPN/);
  });
  it("rejects identical teams", async () => {
    await expect(loadMatchup("333", "333", 2025)).rejects.toThrow(/different/);
  });
});
