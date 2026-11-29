/**
 * /api/cfb — proxy for ESPN's free, keyless college-football API.
 *   GET ?action=teams                       → CfbTeam[] (FBS, sorted by name)
 *   GET ?action=games&team=<id>&season=<y>  → { team, season, games } (completed regular + postseason games)
 *   GET ?action=season&season=<y>           → SeasonResponse: every completed FBS-involved game of the season
 *        { season, games, fbsTeamIds, fetchedAt, complete, missing: string[], rejected, neutralGuessed }
 *        (7-day windows of the light scoreboard/header endpoint, fetched in parallel within Netlify's 10 s limit;
 *        `complete: false` + `missing` lists windows that failed — never a silently partial season)
 * Errors → { error } with 4xx (bad request) or 502 (ESPN unreachable / bad response).
 */
import type { Config } from "@netlify/functions";
import { mapScoreboardEvents, mapSchedule, mapTeams, mergeSeason, seasonWindows, validateGamesParams, validateSeasonParam, type SeasonGameOut } from "./lib/espn";

const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/college-football";
const HEADER = "https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=football&league=college-football&groups=80&limit=400";
const TIMEOUT_MS = 8000;
const SEASON_DEADLINE_MS = 9000; // Netlify's synchronous limit is 10 s
const SEASON_REQUEST_TIMEOUT_MS = 4500;
const SEASON_CONCURRENCY = 6;
const SEASON_CACHE = "public, max-age=3600, stale-while-revalidate=86400";

class UpstreamError extends Error {}

function json(status: number, body: unknown, cache: boolean | string = false): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": typeof cache === "string" ? cache : cache ? "public, max-age=900" : "no-store",
    },
  });
}

async function getJson(url: string, timeoutMs = TIMEOUT_MS): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new UpstreamError(`ESPN responded with HTTP ${res.status}.`);
    return await res.json();
  } catch (e) {
    if (e instanceof UpstreamError) throw e;
    throw new UpstreamError(ctrl.signal.aborted ? "ESPN took too long to respond." : "Couldn't reach ESPN.");
  } finally {
    clearTimeout(timer);
  }
}

export default async (req: Request): Promise<Response> => {
  if (req.method !== "GET") return json(405, { error: "Use GET." });
  const q = new URL(req.url).searchParams;
  const action = q.get("action");
  try {
    if (action === "teams") {
      const teams = mapTeams(await getJson(`${ESPN}/teams?groups=80&limit=200`));
      if (teams.length === 0) return json(502, { error: "ESPN returned no teams." });
      return json(200, teams, true);
    }
    if (action === "games") {
      const team = q.get("team");
      const season = q.get("season");
      const invalid = validateGamesParams(team, season);
      if (invalid) return json(400, { error: invalid });
      const base = `${ESPN}/teams/${team}/schedule?season=${season}`;
      // regular season (type 2) is required; postseason (type 3) is best-effort
      const [regular, post] = await Promise.all([
        getJson(`${base}&seasontype=2`),
        getJson(`${base}&seasontype=3`).catch(() => null),
      ]);
      return json(200, mapSchedule(post ? [regular, post] : [regular], team!, Number(season)), true);
    }
    if (action === "season") {
      const season = q.get("season");
      const invalid = validateSeasonParam(season);
      if (invalid) return json(400, { error: invalid });
      const body = await fetchSeason(Number(season));
      if (body.games.length === 0) return json(502, { error: "ESPN returned no completed games for that season." });
      return json(200, body, body.complete ? SEASON_CACHE : "public, max-age=300");
    }
    return json(400, { error: 'action must be "teams", "games" or "season".' });
  } catch (e) {
    if (e instanceof UpstreamError) return json(502, { error: e.message });
    return json(502, { error: "Couldn't read ESPN's response." });
  }
};

/** All weekly windows in parallel (bounded), one retry while time allows, plus the FBS team list. */
async function fetchSeason(season: number) {
  const started = Date.now();
  const windows = seasonWindows(season);
  const results: (SeasonGameOut[] | null)[] = new Array(windows.length).fill(null);
  let rejected = 0;
  let neutralGuessed = 0;
  const fetchWindow = async (i: number) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = SEASON_DEADLINE_MS - (Date.now() - started);
      if (left < 1000) return;
      try {
        const w = windows[i];
        const raw = await getJson(`${HEADER}&dates=${w.from}-${w.to}`, Math.min(SEASON_REQUEST_TIMEOUT_MS, left));
        const m = mapScoreboardEvents(raw, season);
        results[i] = m.games;
        rejected += m.rejected;
        neutralGuessed += m.neutralGuessed;
        return;
      } catch {
        /* retry once */
      }
    }
  };
  let next = 0;
  const worker = async () => {
    while (next < windows.length) await fetchWindow(next++);
  };
  const teamsP = getJson(`${ESPN}/teams?groups=80&limit=200`, SEASON_REQUEST_TIMEOUT_MS)
    .then((t) => mapTeams(t).map((x) => x.id))
    .catch(() => [] as string[]);
  await Promise.all(Array.from({ length: SEASON_CONCURRENCY }, worker));
  const fbsTeamIds = await teamsP;
  const missing = windows.filter((_, i) => results[i] === null).map((w) => w.label);
  if (rejected > 0 || neutralGuessed > 0) console.warn(`cfb season ${season}: rejected ${rejected} events, guessed neutral flag for ${neutralGuessed}`);
  return {
    season,
    games: mergeSeason(results.filter((r): r is SeasonGameOut[] => r !== null), season),
    fbsTeamIds,
    fetchedAt: new Date().toISOString(),
    complete: missing.length === 0,
    missing,
    rejected,
    neutralGuessed,
  };
}

export const config: Config = { path: "/api/cfb" };
