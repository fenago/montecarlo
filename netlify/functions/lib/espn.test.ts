import { describe, expect, it } from "vitest";
import { mapEvent, mapSchedule, mapTeams, scoreValue, validateGamesParams } from "./espn";

const competitor = (id: string, name: string, homeAway: string, score: unknown, winner?: boolean) => ({
  homeAway,
  team: { id, displayName: name },
  score,
  ...(winner === undefined ? {} : { winner }),
});

const event = (over: Record<string, unknown> = {}, comp: Record<string, unknown> = {}) => ({
  id: "401",
  date: "2025-08-30T19:30Z",
  week: { number: 1 },
  seasonType: { name: "Regular Season" },
  competitions: [
    {
      status: { type: { completed: true } },
      neutralSite: false,
      competitors: [
        competitor("52", "Florida State Seminoles", "home", { value: 31, displayValue: "31" }, true),
        competitor("333", "Alabama Crimson Tide", "away", { value: 17, displayValue: "17" }, false),
      ],
      ...comp,
    },
  ],
  ...over,
});

describe("scoreValue", () => {
  it("reads object, string and number scores", () => {
    expect(scoreValue({ value: 31, displayValue: "31" })).toBe(31);
    expect(scoreValue({ displayValue: "24" })).toBe(24);
    expect(scoreValue("17")).toBe(17);
    expect(scoreValue(3)).toBe(3);
    expect(scoreValue(undefined)).toBeNull();
    expect(scoreValue("")).toBeNull();
  });
});

describe("mapTeams", () => {
  it("maps and sorts teams, skipping junk", () => {
    const json = {
      sports: [
        {
          leagues: [
            {
              teams: [
                { team: { id: "333", displayName: "Alabama Crimson Tide", abbreviation: "ALA", logos: [{ href: "https://x/333.png" }] } },
                { team: { id: "2", displayName: "Auburn Tigers", abbreviation: "AUB" } },
                { team: { id: "333", displayName: "Dup" } },
                { team: { displayName: "No id" } },
                { team: { id: "52", location: "Florida State", abbreviation: "FSU", logos: [] } },
              ],
            },
          ],
        },
      ],
    };
    expect(mapTeams(json)).toEqual([
      { id: "333", name: "Alabama Crimson Tide", abbreviation: "ALA", logo: "https://x/333.png" },
      { id: "2", name: "Auburn Tigers", abbreviation: "AUB", logo: null },
      { id: "52", name: "Florida State", abbreviation: "FSU", logo: null },
    ]);
  });
  it("returns [] for unexpected shapes", () => {
    expect(mapTeams(null)).toEqual([]);
    expect(mapTeams({ sports: "x" })).toEqual([]);
  });
});

describe("mapEvent", () => {
  it("maps the Alabama @ Florida State 2025 opener from Alabama's side", () => {
    expect(mapEvent(event(), "333")).toEqual({
      eventId: "401",
      date: "2025-08-30T19:30Z",
      week: 1,
      opponent: "Florida State Seminoles",
      opponentId: "52",
      homeAway: "away",
      pointsFor: 17,
      pointsAgainst: 31,
      won: false,
    });
  });
  it("from Florida State's side, and neutral sites", () => {
    const g = mapEvent(event({}, { neutralSite: true }), "52")!;
    expect(g.homeAway).toBe("neutral");
    expect(g.won).toBe(true);
    expect(g.pointsFor).toBe(31);
  });
  it("falls back to comparing scores when winner is missing", () => {
    const e = event({}, { competitors: [competitor("1", "A", "home", "10"), competitor("2", "B", "away", "7")] });
    expect(mapEvent(e, "1")!.won).toBe(true);
    expect(mapEvent(e, "2")!.won).toBe(false);
  });
  it("skips incomplete, preseason, unscored or foreign games", () => {
    expect(mapEvent(event({}, { status: { type: { completed: false } } }), "333")).toBeNull();
    expect(mapEvent(event({ seasonType: { name: "Preseason" } }), "333")).toBeNull();
    expect(mapEvent(event({}, { competitors: [competitor("333", "A", "home", undefined), competitor("1", "B", "away", 3)] }), "333")).toBeNull();
    expect(mapEvent(event(), "999")).toBeNull();
    expect(mapEvent(null, "333")).toBeNull();
  });
  it("keeps postseason games", () => {
    expect(mapEvent(event({ seasonType: { name: "Postseason" } }), "333")).not.toBeNull();
  });
});

describe("mapSchedule", () => {
  it("merges responses, de-duplicates, filters and sorts", () => {
    const regular = {
      team: { displayName: "Alabama Crimson Tide" },
      events: [
        event({ id: "402", date: "2025-09-06T16:00Z", week: { number: 2 } }, {
          competitors: [competitor("333", "Alabama Crimson Tide", "home", { value: 73 }, true), competitor("9", "UL Monroe", "away", { value: 0 }, false)],
        }),
        event(),
        event({ id: "499", date: "2025-11-29T20:00Z" }, { status: { type: { completed: false } } }),
      ],
    };
    const post = { team: { displayName: "Alabama Crimson Tide" }, events: [event()] };
    const r = mapSchedule([regular, post], "333", 2025);
    expect(r.team).toEqual({ id: "333", name: "Alabama Crimson Tide" });
    expect(r.season).toBe(2025);
    expect(r.games.map((g) => [g.week, g.opponent, g.pointsFor, g.pointsAgainst, g.won])).toEqual([
      [1, "Florida State Seminoles", 17, 31, false],
      [2, "UL Monroe", 73, 0, true],
    ]);
    expect(r.games[0]).not.toHaveProperty("eventId");
  });
  it("handles empty input", () => {
    expect(mapSchedule([{}], "5", 2024)).toEqual({ team: { id: "5", name: "Team 5" }, season: 2024, games: [] });
  });
});

describe("validateGamesParams", () => {
  it("accepts good params and rejects bad ones", () => {
    expect(validateGamesParams("333", "2025")).toBeNull();
    expect(validateGamesParams(null, "2025")).toMatch(/team/);
    expect(validateGamesParams("33a", "2025")).toMatch(/team/);
    expect(validateGamesParams("../x", "2025")).toMatch(/team/);
    expect(validateGamesParams("333", "1999")).toMatch(/season/);
    expect(validateGamesParams("333", "2101")).toMatch(/season/);
    expect(validateGamesParams("333", "20x5")).toMatch(/season/);
    expect(validateGamesParams("333", null)).toMatch(/season/);
  });
});
