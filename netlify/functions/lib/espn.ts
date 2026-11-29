/**
 * Pure mappers from ESPN's public college-football API to Monte Carlo Studio shapes.
 * No network here — see ../cfb.mts. Input is untrusted JSON, so every field is read defensively.
 */

import type { CfbGame, CfbGamesResponse, CfbTeam } from "../../../src/data/sources/collegeFootball";

export type { CfbGame, CfbGamesResponse, CfbTeam };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** Score is `{value, displayValue}` on the schedule endpoint and a plain string on scoreboards. */
export function scoreValue(score: unknown): number | null {
  if (typeof score === "number") return Number.isFinite(score) ? score : null;
  if (typeof score === "string") return score.trim() !== "" && Number.isFinite(Number(score)) ? Number(score) : null;
  const o = obj(score);
  if (typeof o.value === "number" && Number.isFinite(o.value)) return o.value;
  if (o.displayValue !== undefined) return scoreValue(o.displayValue);
  return null;
}

/** /teams?groups=80 → teams sorted by name. */
export function mapTeams(json: unknown): CfbTeam[] {
  const leagues = arr(obj(arr(obj(json).sports)[0]).leagues);
  const teams = arr(obj(leagues[0]).teams);
  const out: CfbTeam[] = [];
  const seen = new Set<string>();
  for (const t of teams) {
    const team = obj(obj(t).team);
    const id = str(team.id);
    const name = str(team.displayName) || str(team.location);
    if (!/^\d+$/.test(id) || !name || seen.has(id)) continue;
    seen.add(id);
    const logo = str(obj(arr(team.logos)[0]).href);
    out.push({ id, name, abbreviation: str(team.abbreviation), logo: logo || null });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const ALLOWED_SEASON_TYPES = /regular|post/i;

/** Map one schedule event to a game from `teamId`'s point of view; null if not a completed regular/postseason game. */
export function mapEvent(event: unknown, teamId: string): (CfbGame & { eventId: string }) | null {
  const e = obj(event);
  const seasonType = str(obj(e.seasonType).name);
  if (seasonType && !ALLOWED_SEASON_TYPES.test(seasonType)) return null;
  const comp = obj(arr(e.competitions)[0]);
  if (obj(obj(comp.status).type).completed !== true) return null;
  const competitors = arr(comp.competitors).map(obj);
  const us = competitors.find((c) => str(obj(c.team).id) === teamId);
  const them = competitors.find((c) => c !== us);
  if (!us || !them) return null;
  const pointsFor = scoreValue(us.score);
  const pointsAgainst = scoreValue(them.score);
  if (pointsFor === null || pointsAgainst === null) return null;
  const side = str(us.homeAway);
  const homeAway: CfbGame["homeAway"] = comp.neutralSite === true ? "neutral" : side === "away" ? "away" : "home";
  const weekNum = obj(e.week).number;
  return {
    eventId: str(e.id) || `${str(e.date)}-${str(obj(them.team).id)}`,
    date: str(e.date) || str(comp.date),
    week: typeof weekNum === "number" && Number.isFinite(weekNum) ? weekNum : null,
    opponent: str(obj(them.team).displayName) || str(obj(them.team).location) || "Unknown",
    opponentId: str(obj(them.team).id),
    homeAway,
    pointsFor,
    pointsAgainst,
    won: typeof us.winner === "boolean" ? us.winner : pointsFor > pointsAgainst,
  };
}

/**
 * One or more /teams/{id}/schedule responses (e.g. regular season + postseason) → games,
 * completed only, de-duplicated by event id, sorted by date.
 */
export function mapSchedule(jsons: unknown[], teamId: string, season: number): CfbGamesResponse {
  let name = "";
  const byId = new Map<string, CfbGame & { eventId: string }>();
  for (const json of jsons) {
    const j = obj(json);
    name ||= str(obj(j.team).displayName);
    for (const ev of arr(j.events)) {
      const g = mapEvent(ev, teamId);
      if (g && !byId.has(g.eventId)) byId.set(g.eventId, g);
    }
  }
  const games = [...byId.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ eventId: _eventId, ...g }) => g);
  return { team: { id: teamId, name: name || `Team ${teamId}` }, season, games };
}

/** Validate query params. Returns an error message or null. */
export function validateGamesParams(team: string | null, season: string | null): string | null {
  if (!team || !/^\d{1,6}$/.test(team)) return "team must be a numeric ESPN team id.";
  if (!season || !/^\d{4}$/.test(season) || +season < 2000 || +season > 2100) return "season must be a year between 2000 and 2100.";
  return null;
}

// ---------- Whole-season scoreboard (for opponent-adjusted ratings) ----------

/** One completed game in the shape of data/cfb/2025-games.json (home-team perspective). */
export interface SeasonGameOut {
  id: string;
  season: number;
  seasonType: number;
  week: number | null;
  date: string;
  neutral: boolean;
  homeId: string;
  home: string;
  homeScore: number;
  awayId: string;
  away: string;
  awayScore: number;
  homeConf: string | null;
  awayConf: string | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);

/**
 * Events from either the light `apis/v2/scoreboard/header` payload (sports[0].leagues[0].events, competitors on
 * the event) or the regular `scoreboard` payload (events[].competitions[0].competitors). Completed regular-season
 * and postseason games only. Returns the games plus how many events were rejected by validation.
 */
export function mapScoreboardEvents(json: unknown, season: number): { games: SeasonGameOut[]; rejected: number; neutralGuessed: number } {
  const j = obj(json);
  const headerEvents = arr(obj(arr(obj(arr(j.sports)[0]).leagues)[0]).events);
  const events = headerEvents.length ? headerEvents : arr(j.events);
  const games: SeasonGameOut[] = [];
  let rejected = 0;
  let neutralGuessed = 0;
  for (const ev of events) {
    const e = obj(ev);
    const comp = obj(arr(e.competitions)[0]);
    const seasonType = num(e.seasonType) ?? num(obj(e.seasonType).type) ?? num(obj(e.season).type) ?? null;
    if (seasonType !== 2 && seasonType !== 3) continue; // preseason / unknown: not a counted game
    const statusType = obj(obj(e.fullStatus).type);
    const completed =
      statusType.completed === true ||
      obj(obj(e.status).type).completed === true ||
      obj(obj(comp.status).type).completed === true ||
      (typeof e.status === "string" && e.status === "post" && Object.keys(statusType).length === 0);
    if (!completed) continue;
    const competitors = (arr(e.competitors).length ? arr(e.competitors) : arr(comp.competitors)).map(obj);
    const home = competitors.find((c) => str(c.homeAway) === "home");
    const away = competitors.find((c) => str(c.homeAway) === "away");
    const idOf = (c: Obj) => str(c.id) || str(obj(c.team).id);
    const nameOf = (c: Obj) => str(c.displayName) || str(obj(c.team).displayName) || str(obj(c.team).location);
    const confOf = (c: Obj) => str(c.conferenceId) || str(obj(c.team).conferenceId) || str(obj(c.group).id) || null;
    const date = str(e.date) || str(comp.date);
    if (!home || !away) {
      rejected++;
      continue;
    }
    const hs = scoreValue(home.score);
    const as = scoreValue(away.score);
    const hid = idOf(home);
    const aid = idOf(away);
    if (
      !/^\d+$/.test(str(e.id)) ||
      !/^\d+$/.test(hid) ||
      !/^\d+$/.test(aid) ||
      hid === aid ||
      hs === null ||
      as === null ||
      hs < 0 ||
      as < 0 ||
      !Number.isFinite(Date.parse(date))
    ) {
      rejected++;
      continue;
    }
    const neutralRaw = typeof e.neutralSite === "boolean" ? e.neutralSite : typeof comp.neutralSite === "boolean" ? comp.neutralSite : null;
    if (neutralRaw === null) neutralGuessed++;
    const weekRaw = num(e.week) ?? num(obj(e.week).number);
    games.push({
      id: str(e.id),
      season,
      seasonType,
      week: weekRaw,
      date,
      // Unknown site flag: bowls are almost all neutral, regular-season games almost all on campus.
      neutral: neutralRaw ?? seasonType === 3,
      homeId: hid,
      home: nameOf(home) || `Team ${hid}`,
      homeScore: Math.round(hs),
      awayId: aid,
      away: nameOf(away) || `Team ${aid}`,
      awayScore: Math.round(as),
      homeConf: confOf(home),
      awayConf: confOf(away),
    });
  }
  return { games, rejected, neutralGuessed };
}

export interface DateWindow {
  label: string; // "20250820-20250826"
  from: string;
  to: string;
}

const ymd = (d: Date) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;

/** 7-day date windows covering a college-football season: 20 Aug of `season` to 31 Jan of the next year. */
export function seasonWindows(season: number): DateWindow[] {
  const out: DateWindow[] = [];
  const end = Date.UTC(season + 1, 0, 31);
  for (let t = Date.UTC(season, 7, 20); t <= end; t += 7 * 86400000) {
    const from = ymd(new Date(t));
    const to = ymd(new Date(Math.min(end, t + 6 * 86400000)));
    out.push({ label: `${from}-${to}`, from, to });
  }
  return out;
}

export function validateSeasonParam(season: string | null): string | null {
  if (!season || !/^\d{4}$/.test(season) || +season < 2000 || +season > 2100) return "season must be a year between 2000 and 2100.";
  return null;
}

/**
 * Merge window results: keep kickoffs inside the season (1 Aug – end of Feb), de-duplicate by event id,
 * sort by kickoff. (An empty date window can echo the "current" scoreboard, so the date filter matters.)
 */
export function mergeSeason(parts: SeasonGameOut[][], season: number): SeasonGameOut[] {
  const lo = Date.UTC(season, 7, 1);
  const hi = Date.UTC(season + 1, 2, 1);
  const byId = new Map<string, SeasonGameOut>();
  for (const p of parts)
    for (const g of p) {
      const t = Date.parse(g.date);
      if (t >= lo && t < hi && !byId.has(g.id)) byId.set(g.id, g);
    }
  return [...byId.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || a.id.localeCompare(b.id));
}
