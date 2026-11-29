/**
 * Live source: college-football game results via our /api/cfb Netlify Function (which proxies ESPN's
 * free public API). The browser only talks to our own origin.
 */
import type { CellValue, Dataset } from "../../engine/types";
import { cleanGames, kickoff } from "../../engine/sports/games";
import { formatAsOfDate } from "../../engine/sports/format";
import { fitRatings, optionsText } from "../../engine/sports/ratings";
import { buildCfbMeta } from "../../engine/sports/specs";
import type { SeasonGame, Site } from "../../engine/sports/types";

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

/** /api/cfb?action=season — every completed FBS-involved game of a season (see netlify/functions/cfb.mts). */
export interface SeasonResponse {
  season: number;
  games: SeasonGame[];
  fbsTeamIds: string[];
  fetchedAt: string;
  complete: boolean;
  missing: string[];
  rejected?: number;
  neutralGuessed?: number;
}

export function fetchSeason(season: number): Promise<SeasonResponse> {
  if (!Number.isInteger(season)) return Promise.reject(new Error("Invalid season."));
  return getJson<SeasonResponse>(`${API}?action=season&season=${season}`);
}

/** Saved seasons shipped with the app (lazy chunk, loaded only when the live feed fails). */
export async function loadSeasonFixture(season: number): Promise<{ games: SeasonGame[]; asOf: string } | null> {
  if (season !== 2025) return null;
  const mod = (await import("../../../data/cfb/2025-games.json")) as unknown as { default?: { source?: string; games: SeasonGame[] }; games?: SeasonGame[]; source?: string };
  const data = mod.default ?? (mod as { games: SeasonGame[]; source?: string });
  const fetched = /fetched (\d{4}-\d{2}-\d{2})/.exec(data.source ?? "")?.[1] ?? "";
  return { games: data.games, asOf: fetched || data.games[data.games.length - 1]?.date.slice(0, 10) || "" };
}

/** Rows (team A's games first, then B's) from season games, same columns as buildMatchupDataset. */
export function teamGamesFromSeason(games: readonly SeasonGame[], teamId: string): TeamGames | null {
  const mine = games.filter((g) => g.homeId === teamId || g.awayId === teamId).sort((x, y) => kickoff(x) - kickoff(y));
  if (mine.length === 0) return null;
  const first = mine[0];
  const name = first.homeId === teamId ? first.home : first.away;
  return {
    team: { id: teamId, name },
    season: first.season,
    games: mine.map((g) => {
      const home = g.homeId === teamId;
      const pf = home ? g.homeScore : g.awayScore;
      const pa = home ? g.awayScore : g.homeScore;
      return {
        date: g.date,
        week: g.week ?? null,
        opponent: home ? g.away : g.home,
        opponentId: home ? g.awayId : g.homeId,
        homeAway: g.neutral ? "neutral" : home ? "home" : "away",
        pointsFor: pf,
        pointsAgainst: pa,
        won: pf > pa,
      };
    }),
  };
}

export interface LoadMatchupOptions {
  /** Team A's site if known: +1 A at home, 0 neutral, −1 A away. */
  site?: Site;
}

/**
 * Load a matchup. Preferred path: the whole season (live, else the saved fixture) → opponent-adjusted ratings
 * fitted in the browser → dataset rows for the two teams + `meta` (kind "cfb-matchup") for the proposer.
 * If no season is available, falls back to the two teams' own schedules (no opponent adjustment) with a warning.
 */
export async function loadMatchup(teamAId: string, teamBId: string, season: number, opts: LoadMatchupOptions = {}): Promise<Dataset> {
  if (teamAId === teamBId) throw new Error("Pick two different teams.");
  const warnings: string[] = [];
  let games: SeasonGame[] | null = null;
  let fbs: string[] | null = null;
  let source: "espn-live" | "fixture" = "espn-live";
  let asOf = "";
  try {
    const live = await fetchSeason(season);
    const clean = cleanGames(Array.isArray(live?.games) ? live.games : []).games;
    if (clean.length === 0) throw new Error("empty season");
    games = clean;
    fbs = Array.isArray(live.fbsTeamIds) && live.fbsTeamIds.length ? live.fbsTeamIds : null;
    asOf = live.fetchedAt || new Date().toISOString();
    if (live.complete === false && live.missing?.length)
      warnings.push(`ESPN didn't return every week (${live.missing.length} of the season's weekly windows are missing), so ratings use the games we got.`);
  } catch {
    const fx = await loadSeasonFixture(season).catch(() => null);
    if (fx) {
      games = cleanGames(fx.games).games;
      source = "fixture";
      asOf = fx.asOf;
      warnings.push(`Live results weren't available, so we used saved ${season} results (as of ${formatAsOfDate(fx.asOf)}).`);
    }
  }

  if (games) {
    const a = teamGamesFromSeason(games, teamAId);
    const b = teamGamesFromSeason(games, teamBId);
    if (a && b) {
      const ds = buildMatchupDataset(a, b);
      const fit = fitRatings(games, { fbsTeamIds: fbs });
      const meta = buildCfbMeta(fit, { id: teamAId, name: a.team.name }, { id: teamBId, name: b.team.name }, {
        season,
        source,
        asOf,
        site: opts.site ?? null,
        warnings,
        hyperparameters: optionsText(fit.options),
      });
      return { ...ds, warnings: [...warnings, ...ds.warnings], meta: meta as unknown as Record<string, unknown> };
    }
    if (!a && !b) throw new Error(`No completed games found for either team in ${season}.`);
    warnings.push(`One of the teams has no completed ${season} games yet, so ratings can't be compared.`);
  }

  // Fallback: each team's own schedule (the older, non-opponent-adjusted model).
  const [a, b] = await Promise.all([fetchGames(teamAId, season), fetchGames(teamBId, season)]);
  const ds = buildMatchupDataset(a, b);
  if (ds.rows.length === 0) throw new Error(`No completed games found for either team in ${season}.`);
  if (!games) warnings.push("We couldn't load the whole season, so this matchup uses each team's own scores without adjusting for opponents.");
  return { ...ds, warnings: [...warnings, ...ds.warnings] };
}
