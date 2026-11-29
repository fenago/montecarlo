---
name: sample-datasets
description: The four bundled sample datasets, their shapes and the question each demonstrates. Use when adding, changing or testing samples.
---

# Sample datasets (`public/samples/`)
| File | Rows | Model kind | Demo question |
|---|---|---|---|
| sales_pipeline.csv | deal, stage, amount, win_probability, close_month | rows (Bernoulli × amount) | What's the chance we close more than $400,000 this quarter? |
| project_estimates.csv | task, owner, optimistic_days, most_likely_days, pessimistic_days | rows (PERT, sum) | How likely are we to finish within 120 days? |
| monthly_financials.csv | month, revenue, expenses, new_customers | variables (profit = revenue − expenses, 12 periods, sum) | What will total profit be over the next 12 months? |
| inventory_demand.csv | date, units_demanded, lead_time_days | variables (demand over lead time vs stock) | What's the risk of a stockout if we hold 900 units? |
Keep values realistic and varied (skew, a few outliers). Each sample lists its question in `src/data/samples.ts`.

## Live sources
Exported as `LIVE_SOURCES` from `src/data/samples.ts` (kept separate from `SAMPLES`, which are bundled files).

| id | Loader | Dataset | Demo question |
|---|---|---|---|
| college-football | `loadMatchup(teamAId, teamBId, season)` in `src/data/sources/collegeFootball.ts` | "<A> vs <B> (<season>)": team, opponent, week, home_away (home/away/neutral), points_for, points_against — one row per completed game per team, A first | `matchupQuestion(a, b)` → "What's the chance <A> beats <B>?" |

- Data path: browser → `/api/cfb` (`netlify/functions/cfb.mts`) → ESPN's free, keyless API (`site.api.espn.com/.../college-football`). The browser never calls ESPN directly.
  - `GET /api/cfb?action=teams` → `[{id, name, abbreviation, logo}]` (FBS, `groups=80`), sorted by name.
  - `GET /api/cfb?action=games&team=<digits>&season=<2000–2100>` → `{team:{id,name}, season, games:[{date, week, opponent, opponentId, homeAway, pointsFor, pointsAgainst, won}]}`; completed regular + postseason games (fetched as seasontype 2 and 3, merged by event id).
  - 8 s upstream timeout, `Cache-Control: public, max-age=900`; errors are `{error}` with 400/405 (bad request) or 502 (ESPN down/odd).
- Pure ESPN → our-shape mappers live in `netlify/functions/lib/espn.ts` (tested with fixtures in `espn.test.ts`; ESPN can't be reached from CI/containers).
- `defaultSeason(now)` = current year from August on, else previous year.
- Profiling: team/opponent/home_away → category, week → number, points_for/points_against → number (no special role hints).
