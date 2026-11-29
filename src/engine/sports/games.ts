/**
 * Season game hygiene: validation, de-duplication, kickoff ordering, FBS membership and rounds.
 * Postseason `week` restarts at 1, so everything here orders by kickoff date.
 */
import type { SeasonGame } from "./types";

/** ESPN group ids of the FBS conferences (incl. FBS Independents = 18, Pac-12 = 9). */
export const FBS_CONFERENCE_IDS = new Set(["1", "4", "5", "8", "9", "12", "15", "17", "18", "37", "151"]);

export const FCS_ID = "FCS";

export function kickoff(g: Pick<SeasonGame, "date">): number {
  return Date.parse(g.date);
}

export interface CleanResult {
  games: SeasonGame[];
  rejected: number;
  duplicates: number;
}

/**
 * Keep valid completed games only: numeric distinct ids, finite non-negative integer scores, a parseable
 * date, no tie (college football has overtime). De-duplicates by event id and sorts by kickoff.
 */
export function cleanGames(input: readonly unknown[]): CleanResult {
  const byId = new Map<string, SeasonGame>();
  let rejected = 0;
  let duplicates = 0;
  for (const raw of input) {
    const g = raw as Partial<SeasonGame> | null;
    if (!g || typeof g !== "object") {
      rejected++;
      continue;
    }
    const id = String(g.id ?? "");
    const homeId = String(g.homeId ?? "");
    const awayId = String(g.awayId ?? "");
    const hs = typeof g.homeScore === "number" ? Math.round(g.homeScore) : NaN;
    const as = typeof g.awayScore === "number" ? Math.round(g.awayScore) : NaN;
    const t = typeof g.date === "string" ? Date.parse(g.date) : NaN;
    if (!id || !/^\d+$/.test(homeId) || !/^\d+$/.test(awayId) || homeId === awayId || !Number.isFinite(t)) {
      rejected++;
      continue;
    }
    if (!Number.isFinite(hs) || !Number.isFinite(as) || hs < 0 || as < 0 || hs === as) {
      rejected++;
      continue;
    }
    if (byId.has(id)) {
      duplicates++;
      continue;
    }
    byId.set(id, {
      id,
      ...(typeof g.season === "number" ? { season: g.season } : {}),
      ...(typeof g.seasonType === "number" ? { seasonType: g.seasonType } : {}),
      week: typeof g.week === "number" ? g.week : null,
      date: g.date as string,
      neutral: g.neutral === true,
      homeId,
      home: String(g.home ?? `Team ${homeId}`),
      homeScore: hs,
      awayId,
      away: String(g.away ?? `Team ${awayId}`),
      awayScore: as,
      homeConf: g.homeConf ?? null,
      awayConf: g.awayConf ?? null,
    });
  }
  const games = [...byId.values()].sort((a, b) => kickoff(a) - kickoff(b) || a.id.localeCompare(b.id));
  return { games, rejected, duplicates };
}

/**
 * FBS team ids. Preference: an explicit list (ESPN teams?groups=80); otherwise any team seen with an FBS
 * conference id. Conference membership is pre-season knowledge, so using it in a backtest is not leakage.
 */
export function fbsTeamIds(games: readonly SeasonGame[], explicit?: Iterable<string> | null): Set<string> {
  if (explicit) {
    const s = new Set([...explicit].map(String));
    if (s.size > 0) return s;
  }
  const out = new Set<string>();
  for (const g of games) {
    if (g.homeConf && FBS_CONFERENCE_IDS.has(String(g.homeConf))) out.add(g.homeId);
    if (g.awayConf && FBS_CONFERENCE_IDS.has(String(g.awayConf))) out.add(g.awayId);
  }
  if (out.size > 0) return out;
  // Last resort (no conference data at all): FBS teams play a full schedule, FCS teams 1–2 FBS games.
  const n = new Map<string, number>();
  for (const g of games) for (const id of [g.homeId, g.awayId]) n.set(id, (n.get(id) ?? 0) + 1);
  const most = Math.max(0, ...n.values());
  for (const [id, c] of n) if (c >= Math.max(2, most / 2)) out.add(id);
  return out;
}

export interface Round {
  key: string; // "W4" regular-season week 4, "P1" first postseason window
  label: string;
  cutoff: number; // earliest kickoff in the round (ms); train = games strictly before
  games: SeasonGame[];
  regularWeek: number | null;
  postseason: boolean;
}

const WEEK_MS = 7 * 24 * 3600 * 1000;

/**
 * Group games into prediction rounds: regular season by ESPN week (seasonType 2); postseason in 7-day
 * windows from the first postseason kickoff. Games without week info fall back to 7-day windows from the
 * season's first kickoff. Rounds are returned in kickoff order.
 */
export function assignRounds(games: readonly SeasonGame[]): Round[] {
  const sorted = [...games].sort((a, b) => kickoff(a) - kickoff(b));
  const map = new Map<string, Round>();
  const first = sorted.length ? kickoff(sorted[0]) : 0;
  const post = sorted.filter((g) => g.seasonType === 3);
  const firstPost = post.length ? kickoff(post[0]) : 0;
  for (const g of sorted) {
    let key: string;
    let label: string;
    let regularWeek: number | null = null;
    let postseason = false;
    if (g.seasonType === 3) {
      const k = Math.floor((kickoff(g) - firstPost) / WEEK_MS) + 1;
      key = `P${k}`;
      label = `Postseason ${k}`;
      postseason = true;
    } else if (typeof g.week === "number" && g.seasonType !== undefined) {
      key = `W${g.week}`;
      label = `Week ${g.week}`;
      regularWeek = g.week;
    } else {
      const k = Math.floor((kickoff(g) - first) / WEEK_MS) + 1;
      key = `D${k}`;
      label = `Window ${k}`;
      regularWeek = k;
    }
    let r = map.get(key);
    if (!r) {
      r = { key, label, cutoff: kickoff(g), games: [], regularWeek, postseason };
      map.set(key, r);
    }
    r.games.push(g);
    r.cutoff = Math.min(r.cutoff, kickoff(g));
  }
  return [...map.values()].sort((a, b) => a.cutoff - b.cutoff);
}

/** Team id → display name, from the games. */
export function teamNames(games: readonly SeasonGame[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const g of games) {
    m.set(g.homeId, g.home);
    m.set(g.awayId, g.away);
  }
  return m;
}
