---
name: sports-data-feeds
description: Where college-football game data comes from and how to read it safely — ESPN's public (unofficial, keyless) endpoints, CollegeFootballData.com as an optional keyed source, and the repo fixture data/cfb/2025-games.json. Use when fetching, caching, validating or mapping game results for ratings or backtests.
---

# Sports data feeds (college football)

## 1. ESPN public API (no key, unofficial)
Base: `https://site.api.espn.com/apis/site/v2/sports/football/college-football`
| Purpose | Endpoint |
|---|---|
| FBS scoreboard by week | `/scoreboard?groups=80&seasontype=2&week={w}&dates={season}&limit=300` (`seasontype=3` = postseason) |
| FBS team list | `/teams?groups=80&limit=1000` (`groups=80` = FBS, `81` = FCS) |
| One team's schedule | `/teams/{id}/schedule?season={season}&seasontype={2\|3}` |
| One game (may include `pickcenter` lines) | `/summary?event={id}` |

Lighter payload: `https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=football&league=college-football&groups=80&dates={season}&week={w}`.

Shape notes:
- Event fields: `events[].competitions[0]` → `neutralSite`, `status.type.completed`, `competitors[]` with `homeAway`, `team.id`, `team.displayName`, `team.conferenceId`, `score`, `winner`.
- `score` is a string on scoreboards and `{value, displayValue}` on schedules. Reuse `scoreValue()` in `netlify/functions/lib/espn.ts`.
- `seasonType.type`/`.name` separates regular season, postseason and preseason. Drop preseason and anything not completed.

Rules, because this API is unofficial and can change or vanish without notice:
- Call it **server-side only** (the Netlify Function at `/api/cfb`). The browser only talks to our origin.
- Read every field defensively with the `obj/arr/str` helpers in `espn.ts`. Never trust types.
- Validate each mapped game: numeric ids, two distinct teams, finite non-negative scores, a parseable date. Count rejects and log the count.
- Cache: completed weeks are immutable, so cache them long (`Cache-Control: public, s-maxage=86400`). Cache the current week briefly (≤ 10 min). Use a fetch timeout of ~8 s and at most 1 retry. Pull a season's ~16 weeks with bounded concurrency (≤ 4).
- Degrade gracefully: on failure, fall back to the fixture or last good cache, and label it "data as of {date}" in the UI. Never return a silently partial season. Report which weeks are missing.
- Do not send user data or identifying headers. Use a generic User-Agent.

## 2. CollegeFootballData.com (optional, keyed)
`https://api.collegefootballdata.com` — for example `/games?year=2025&seasonType=regular`, `/lines?year=2025` (betting lines), `/teams/fbs?year=2025`. It needs `Authorization: Bearer <key>`, and the free tier is rate-limited.
- Keep the key in a server-side env var (e.g. `CFBD_API_KEY`). devops-engineer owns env vars, and `secrets-hygiene` applies. Never put the key in the client bundle.
- Team ids differ from ESPN's. Keep an explicit id-mapping table that is tested, and do not fuzzy-match names at runtime.
- Use it when lines are needed for cover-calibration backtests or as a second source to cross-check ESPN scores. Only add it if the user approves a new external dependency.

## 3. Repo fixture: `data/cfb/2025-games.json`
`{ source, season: 2025, games: Game[] }`: 942 completed 2025 games involving at least one FBS team, postseason included. Use it as the default input for `scripts/backtest-cfb.mjs` and tests, because it is deterministic and works offline.
```ts
interface FixtureGame {
  id: string;            // ESPN event id
  season: number;        // 2025
  seasonType: 2 | 3;     // 2 regular, 3 postseason
  week: number;          // postseason restarts at 1 — order by date, not week
  date: string;          // ISO, mixed precision ("2025-08-23T16:00Z" and "...T01:00:00Z") — parse with Date
  neutral: boolean;      // true → no HFA; home/away labels arbitrary
  homeId: string; home: string; homeScore: number;   // scores stored as floats (21.0)
  awayId: string; away: string; awayScore: number;
  homeConf?: string | null; awayConf?: string | null; // ESPN conference/group id; null usually = non-FBS opponent
}
```
- `homeConf`/`awayConf` can be null (228 null `homeConf` in the 2025 file). Treat null as "not FBS" only when the team never appears with a non-null conference. Cross-check against `teams?groups=80` when online.
- Before use, assert: ids unique, `homeId !== awayId`, scores are integers once rounded, and dates fall inside the season window.
- Refreshing the fixture: re-pull every week of `seasontype` 2 and 3, keep completed games only, update `source` with the fetch date, and note the new count here.
