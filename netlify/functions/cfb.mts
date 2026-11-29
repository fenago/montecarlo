/**
 * /api/cfb — proxy for ESPN's free, keyless college-football API.
 *   GET ?action=teams                       → CfbTeam[] (FBS, sorted by name)
 *   GET ?action=games&team=<id>&season=<y>  → { team, season, games } (completed regular + postseason games)
 * Errors → { error } with 4xx (bad request) or 502 (ESPN unreachable / bad response).
 */
import type { Config } from "@netlify/functions";
import { mapSchedule, mapTeams, validateGamesParams } from "./lib/espn";

const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/college-football";
const TIMEOUT_MS = 8000;

class UpstreamError extends Error {}

function json(status: number, body: unknown, cache = false): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cache ? "public, max-age=900" : "no-store",
    },
  });
}

async function getJson(url: string): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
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
    return json(400, { error: 'action must be "teams" or "games".' });
  } catch (e) {
    if (e instanceof UpstreamError) return json(502, { error: e.message });
    return json(502, { error: "Couldn't read ESPN's response." });
  }
};

export const config: Config = { path: "/api/cfb" };
