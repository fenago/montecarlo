/**
 * Live source: college-football game results via our /api/cfb Netlify Function (which proxies ESPN's
 * free public API). The browser only talks to our own origin.
 */
import type { CellValue, Dataset } from "../../engine/types";

export interface CfbTeam {
  id: string;
  name: string;
  abbreviation: string;
  logo: string | null;
}

export interface CfbGame {
  date: string; // ISO timestamp
  week: number | null;
  opponent: string;
  opponentId: string;
  homeAway: "home" | "away" | "neutral";
  pointsFor: number;
  pointsAgainst: number;
  won: boolean;
}

export interface CfbGamesResponse {
  team: { id: string; name: string };
  season: number;
  games: CfbGame[];
}

export interface TeamGames {
  team: { id: string; name: string };
  games: CfbGame[];
  season?: number;
}

const API = "/api/cfb";

async function getJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: "application/json" } });
  } catch {
    throw new Error("Couldn't reach the college-football data service. Check your connection and try again.");
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* fall through */
  }
  if (!res.ok) {
    const msg = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : `HTTP ${res.status}`;
    throw new Error(`College-football data unavailable: ${msg}`);
  }
  return body as T;
}

/** Season to show by default: this year from August on, otherwise last year. */
export function defaultSeason(now: Date = new Date()): number {
  return now.getMonth() + 1 >= 8 ? now.getFullYear() : now.getFullYear() - 1;
}

export function fetchTeams(): Promise<CfbTeam[]> {
  return getJson<CfbTeam[]>(`${API}?action=teams`);
}

export function fetchGames(teamId: string, season: number): Promise<CfbGamesResponse> {
  if (!/^\d+$/.test(teamId)) return Promise.reject(new Error("Invalid team id."));
  return getJson<CfbGamesResponse>(`${API}?action=games&team=${encodeURIComponent(teamId)}&season=${season}`);
}

export function matchupQuestion(aName: string, bName: string): string {
  return `What's the chance ${aName} beats ${bName}?`;
}

const COLUMNS = ["team", "opponent", "week", "home_away", "points_for", "points_against"];

/**
 * One row per completed game per team, team A's rows first (each team's games in date order).
 * Columns: team, opponent, week, home_away ("home" | "away" | "neutral"), points_for, points_against.
 */
export function buildMatchupDataset(a: TeamGames, b: TeamGames): Dataset {
  const season = a.season ?? b.season ?? a.games[0]?.date.slice(0, 4) ?? "";
  const rows: Record<string, CellValue>[] = [];
  for (const side of [a, b]) {
    const games = [...side.games].sort((x, y) => x.date.localeCompare(y.date));
    for (const g of games)
      rows.push({
        team: side.team.name,
        opponent: g.opponent,
        week: g.week,
        home_away: g.homeAway,
        points_for: g.pointsFor,
        points_against: g.pointsAgainst,
      });
  }
  const warnings: string[] = [];
  for (const side of [a, b])
    if (side.games.length === 0) warnings.push(`No completed games found for ${side.team.name} this season.`);
    else if (side.games.length < 4)
      warnings.push(`${side.team.name} has only ${side.games.length} completed game(s), so estimates will be rough.`);
  return { name: `${a.team.name} vs ${b.team.name} (${season})`, columns: [...COLUMNS], rows, warnings };
}

/** Fetch both teams' completed games for a season and build the matchup dataset. */
export async function loadMatchup(teamAId: string, teamBId: string, season: number): Promise<Dataset> {
  if (teamAId === teamBId) throw new Error("Pick two different teams.");
  const [a, b] = await Promise.all([fetchGames(teamAId, season), fetchGames(teamBId, season)]);
  const ds = buildMatchupDataset(a, b);
  if (ds.rows.length === 0) throw new Error(`No completed games found for either team in ${season}.`);
  return ds;
}
