import { describe, expect, it } from "vitest";
import { assignRounds, cleanGames, fbsTeamIds, teamNames } from "./games";
import type { SeasonGame } from "./types";

const g = (over: Partial<SeasonGame>): SeasonGame => ({
  id: "1",
  date: "2025-09-06T19:00Z",
  neutral: false,
  homeId: "10",
  home: "Home U",
  homeScore: 21,
  awayId: "20",
  away: "Away St",
  awayScore: 14,
  seasonType: 2,
  week: 2,
  ...over,
});

describe("cleanGames", () => {
  it("validates, de-duplicates by id and sorts by kickoff (mixed ISO precision)", () => {
    const r = cleanGames([
      g({ id: "3", date: "2025-09-13T01:00:00Z" }),
      g({ id: "2", date: "2025-09-06T16:00Z" }),
      g({ id: "2", date: "2025-09-06T16:00Z" }), // duplicate
      g({ id: "4", homeScore: 14, awayScore: 14 }), // tie: impossible with overtime
      g({ id: "5", homeId: "20" }), // team vs itself
      g({ id: "6", date: "not a date" }),
      g({ id: "7", homeScore: -1 }),
      g({ id: "8", homeScore: 21.0, awayScore: 3 }),
      null,
    ]);
    expect(r.games.map((x) => x.id)).toEqual(["2", "8", "3"]); // 16:00 before 19:00 on 6 Sep, then 13 Sep
    expect(r.duplicates).toBe(1);
    expect(r.rejected).toBe(5);
    expect(r.games.every((x) => Number.isInteger(x.homeScore))).toBe(true);
  });
});

describe("fbsTeamIds", () => {
  it("uses an explicit list first, then FBS conference ids, then games played", () => {
    const games = [g({ homeConf: "8", awayConf: "20" })];
    expect([...fbsTeamIds(games, ["99"])]).toEqual(["99"]);
    expect([...fbsTeamIds(games)]).toEqual(["10"]); // conf 20 = Big Sky (FCS)
    const noConf = [g({ id: "1" }), g({ id: "2", awayId: "30" }), g({ id: "3", awayId: "31" })];
    expect([...fbsTeamIds(noConf)]).toEqual(["10"]);
  });
});

describe("assignRounds", () => {
  it("regular season by week, postseason in 7-day windows, ordered by date (postseason week 1 last)", () => {
    const rounds = assignRounds([
      g({ id: "a", week: 1, date: "2025-08-30T19:00Z" }),
      g({ id: "b", week: 2, date: "2025-09-06T19:00Z" }),
      g({ id: "p1", seasonType: 3, week: 1, date: "2025-12-20T19:00Z" }),
      g({ id: "p2", seasonType: 3, week: 1, date: "2025-12-29T19:00Z" }),
      g({ id: "c", week: 1, date: "2025-08-28T23:00Z" }),
    ]);
    expect(rounds.map((r) => r.key)).toEqual(["W1", "W2", "P1", "P2"]);
    expect(rounds[0].cutoff).toBe(Date.parse("2025-08-28T23:00Z"));
    expect(rounds[0].games.map((x) => x.id)).toEqual(["c", "a"]);
    expect(rounds[2].postseason).toBe(true);
  });

  it("falls back to date windows without week info", () => {
    const rounds = assignRounds([g({ id: "a", week: null, seasonType: undefined }), g({ id: "b", week: null, seasonType: undefined, date: "2025-09-20T19:00Z" })]);
    expect(rounds.map((r) => r.key)).toEqual(["D1", "D3"]);
  });

  it("teamNames maps ids to names", () => {
    expect(teamNames([g({})]).get("20")).toBe("Away St");
  });
});
