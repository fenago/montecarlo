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
