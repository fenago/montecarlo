# College-football matchup model

Owner: sports-analytics-modeler · Last updated: 2026-11-29 · Status: **approved with conditions** by monte-carlo-statistician on 2026-11-29 (see "Statistician review" at the end)

## Summary for Dr. Lee

The old matchup model averaged each team's own points scored and allowed. It never asked who those points came against. It simulated the two scores independently, used a guessed 2.5-point home edge, and was never checked against results.

The new model rates every FBS team from **every game of the season**. It credits a win by the margin, adjusted for the opponent's strength and for where the game was played. In effect it is a regularised least-squares "power rating". The fitted home edge is 3.0 points. A second rating per team covers scoring environment, and that one drives total-points questions. Each answer combines two uncertainties: the game-day swing (about 15 points of margin, one SD) and how unsure we still are about the ratings. Early in the season the second one is large.

**Does it work?** We replayed 2025 week by week. Each prediction used only games that had already kicked off. The hyperparameters were chosen on weeks 4–8. The headline test covers weeks 9 onward plus the postseason (405 games):

| Model | Brier ↓ | Log loss ↓ | Accuracy | Margin MAE ↓ | Calibration error (ECE) ↓ |
|---|---:|---:|---:|---:|---:|
| Coin flip | 0.250 | 0.693 | 50.0% | 16.3 | 0.063 |
| Home team always | 0.261 | 0.717 | 54.9% | 17.4 | 0.120 |
| Old app model (no venue) | 0.200 | 0.586 | 70.6% | 13.5 | 0.088 |
| Old app model + 2.5 home edge | 0.198 | 0.581 | 69.9% | 13.3 | 0.074 |
| **New ratings model** | **0.181** | **0.531** | **70.6%** | **12.0** | **0.041** |

- Against the old model, the new one improves Brier by 0.017. The round-clustered bootstrap 95% CI is −0.028 to −0.006. Margin MAE improves by 1.3 points (CI −2.3 to −0.5). Both CIs exclude zero, so **the gate is passed**.
- Straight-up accuracy is **not** better: 70.6% for both. The gain comes from **better-sized probabilities** (calibration error halves) and **better margins**, not from picking more winners.
- Calibration: across the test games, the model's 70–80% calls came true 70% of the time, its 80–90% calls 91%, and its 90%+ calls 100%. Every decile's Wilson 95% CI contains the predicted mean.
- **Totals:** the new model is **no better than the old points average at predicting the total** (MAE 13.13 vs 13.17; CI includes 0). Its spread *is* calibrated: 65% of totals fall within ±1σ against a 68% target, and 78% within ±1.28σ against 80%. The old model never produced a σ for totals. Read over/under answers as "honest uncertainty, no edge".
- **Weeks 1–3 are weak.** The ratings start at "everyone is average", with no preseason prior from last year. Week-1 predictions are essentially home-field only, and the σ shown in weeks 1–3 is too narrow (59% inside ±1σ against a 68% target). The app says so in the assumptions.

## What the model does

### Margin ratings (ridge regression)
For game *g* with home team *h*, away team *a* and site *s_g* (1 = on campus, 0 = neutral):

```
margin_g = HFA·s_g + r_h − r_a + ε_g,            ε_g ~ N(0, σ²)
min Σ_g w_g (margin_g − HFA·s_g − r_h + r_a)² + λ Σ_i r_i² + λ_FCS r_FCS² + λ_H (HFA − 2.5)²
```
- **λ = 1**, in games-equivalent: one phantom game against an average team that ended level. Under the Bayesian reading this is a prior SD of team strength of σ/√λ ≈ 15 points, which is about the real spread of FBS ratings.
- **Non-FBS opponents** are pooled into one "FCS" pseudo-team with a light penalty (λ_FCS = 0.5). FBS membership comes from ESPN `teams?groups=80` when live. For the fixture it comes from FBS conference ids (1, 4, 5, 8, 9, 12, 15, 17, 18, 37, 151), which is pre-season knowledge. Note that the data's "non-null conference ⇒ FBS" rule is wrong: FCS teams carry conference ids too.
- **HFA** is pulled towards 2.5 with λ_H = 300 games-equivalent. That holds it near 2.5 early, when it is confounded with FBS teams hosting FCS teams (a lightly penalised fit, λ_H = 10 with a capped target, gave 11–12 points after week 1). It lets the data move it later. The season-end value is 3.0.
- **Recency:** w_g = 0.5^(Δweeks/8), with Δ computed from kickoff dates and never from the `week` field.
- **Margin-of-victory cap:** tested (21, 28, 35) and **not used**. No capped configuration made the tie band on the tuning weeks (best capped: Brier 0.1828, MAE 13.57). Capping also needs a slope recalibration back to points, and that inflated HFA.
- Ratings are shown on a points scale with the FBS mean = 0. "Georgia 13.4" means 13.4 points better than an average FBS team on a neutral field.
- Solver: dense (n+1)² normal equations (n ≈ 137), Cholesky, and the explicit inverse factor L⁻¹. Any variance xᵀA⁻¹x then costs O(n). A full fit takes well under 10 ms in the browser.

### Totals (the offense/defense model)
```
pts_h = μ + o_h − d_a + (HFA/2)s,   pts_a = μ + o_a − d_h − (HFA/2)s
```
With equal ridge on *o* and *d*, this splits **exactly** into the margin model above (r = o + d) and a separate total model:
```
total_g = c + t_h + t_a + ε,   t = o − d,   min Σ w (…)² + λ_T Σ t_i² + 1·(c − 56)²
```
So the app fits two (n+1)-dimensional systems instead of one 2n-dimensional system. It shows offense = (r + t)/2 and defense = (r − t)/2. λ_T = 5 was tuned. A unit test checks that off + def = rating.

### Predictive distribution
```
μ_M = r_A − r_B + HFA·site_A
σ_M² = σ_ε² + κ_M · s²·xᵀA⁻¹x        (x = e_A − e_B + site·e_HFA)
P(A wins) = Φ(μ_M / σ_M)              (overtime ⇒ no ties)
μ_T = c + t_A + t_B,   σ_T² = σ_T,ε² + κ_T · s_T²·xᵀA_T⁻¹x
```
- **σ_ε** is the in-sample weighted residual SD with an effective-degrees-of-freedom correction, (ν₀σ₀² + RSS_w) / (ν₀ + Σw − tr H), where tr H = (n+1) − Σ Λ_ii (A⁻¹)_ii. It is blended with a prior σ₀ = 15 (margin) or 17 (total) at weight ν₀ = 30 games. The priors are general CFB knowledge, not fitted to 2025. During the 2025 test weeks σ_ε averaged 15.0, and at season end it is 16.2.
- I first tried σ from out-of-sample residuals by method of moments, (Σe² − v)/n. It over-inflated σ, because week 1–3 errors carry ridge *bias* that v does not include, so I dropped it. The walk-forward PIT and coverage are now the out-of-sample check.
- **κ (rating-variance scale):** the weighted-ridge posterior s²A⁻¹ treats down-weighted old games as if they were noisy, and that overstates rating uncertainty. κ_M = 0.5 and κ_T = 0.25 were chosen by Gaussian log score on weeks 4–8. 0.25 is the bottom of the grid, kept as a floor so early-season uncertainty never disappears.
- ρ(margin residual, total residual) = 0.12 at season end. It is not used by the spec, which treats margin and total as separate questions. The MC helper `simulateGame` supports joint questions.

### How the app uses it (variables model on the existing contract)
- **Margin / win / spread:** `rating_edge ~ N(r_A − r_B, √(κ s² xᵀA⁻¹x))` + `home_edge = HFA × site` (a constant, the venue slider) + `noise ~ N(0, σ_ε)`. The expression is `rating_edge + home_edge + noise` and the target is the spread (0 = win). "+7" means A must not lose by 7 or more, so the target is −7.
- **Total:** `expected_total ~ N(μ_T, √(κ_T s_T² xᵀA_T⁻¹x))` + `noise_total ~ N(0, σ_T,ε)`. The expression is `expected_total + noise_total`, and the target is the line with direction over/under. With no number in the question, the line is μ_T rounded to x.5.
- Whole-number spreads and totals can push. The simulation treats the score as continuous, and the spec's assumptions say so. `lineProbabilities()` gives exact cover/push/lose with a ±0.5 continuity correction for any UI that wants them.
- Monte Carlo agrees with the closed form within 3 SE. This is a unit test across five (μ, σ) pairs including μ = 0, and the spec path is also checked end to end through `simulate()`.

### Where the fit runs, and the data
- **Decision: the browser fits the ratings; the function only fetches.** `GET /api/cfb?action=season&season=YYYY` pulls 24 seven-day windows from the light `scoreboard/header` endpoint. It runs 6 requests at a time, each with a 4.5 s timeout and one retry, inside a 9 s deadline. It fetches the FBS team list in parallel, de-duplicates by event id and returns `{ games, fbsTeamIds, fetchedAt, complete, missing }`. It never returns a silently partial season: missing windows are listed, the client warns, and partial responses are only cached for 5 minutes. A complete season is cached with `public, max-age=3600, stale-while-revalidate=86400`. Reasons:
  - the fit takes milliseconds for about 140 teams;
  - keeping it client-side keeps the function well inside the 10 s limit;
  - one cached season response serves every matchup;
  - the model code is the same TypeScript that the backtest runs.
- **Fallbacks:**
  1. If the live season fails and the season is 2025, the saved `data/cfb/2025-games.json` loads as a lazy 24 KB-gzip chunk, labelled "data as of 2026-11-29".
  2. Otherwise the app falls back to the two teams' own schedules and the **old** model, with an explicit warning that the scores aren't adjusted for opponents.
- Header payload caveat: I could not reach ESPN from this container. The mapper accepts both header and scoreboard shapes defensively. If `neutralSite` is missing it guesses (bowls neutral, regular season on campus) and counts those guesses. **Check the first deployed response** for `neutralGuessed` and `rejected`.

## Backtest protocol
- Rounds: each regular-season ESPN week, then 7-day postseason windows from the first bowl. Cutoff = the round's earliest kickoff. **Train = games with kickoff < cutoff.** That includes ratings, HFA, σ, κ and both baselines' averages. A unit test changes week 4+ scores and checks that week-4 predictions are bit-for-bit unchanged.
- Segments: **burn-in** weeks 1–3 (prior-driven, reported separately), **tuning** weeks 4–8 (all hyperparameters chosen here), **test** week 9+ and the postseason (headline). The test segment includes weeks 15–16 and the bowls.
- Baselines, on the same games:
  - coin flip;
  - home team (training home win rate and mean home margin; 0.5 and 0 at neutral sites);
  - the **old app model** reproduced exactly: (PF_A + PA_B)/2 normals clamped at 0, the same small-sample SD blending, P(A > B) by quadrature;
  - the old model with no home edge, and with the ±2.5 the app adds when a venue is set.
- Differences are reported as per-game loss differences with a **round-clustered bootstrap** (2,000 reps, seed 2025).

## Hyperparameters and how they were chosen
Grid on weeks 4–8 only, run in three stages from a fixed base (κ = 1), with `npm run backtest:cfb -- --tune` (about 18 s):
1. λ ∈ {0.25, 0.5, 1, 2, 3, 5} × half-life ∈ {4, 8, 16, ∞} × cap ∈ {21, 28, 35, ∞} × λ_H ∈ {10, 30, 100, 300, 1000}, 480 configs, scored by Brier. Brier differences under 0.001 are noise on 286 games, so configs within 0.001 of the best count as ties and are broken by margin MAE. → **λ = 1, H = 8, no cap, λ_H = 300** (Brier 0.1823, MAE 13.13; the best raw Brier was 0.1816 with MAE 13.60).
2. λ_T ∈ {2, 3, 5, 8, 12} by total MAE → **5**.
3. κ_M, κ_T ∈ {0.25, 0.5, 0.75, 1} by Gaussian log score → **0.5 / 0.25**.

Not tuned, set from general CFB knowledge before looking at 2025: H0 = 2.5, σ₀ = 15/17, ν₀ = 30, λ_FCS = 0.5, the points prior of 28, and the FBS conference list.

Honest caveat: the Brier surface is flat (0.1816–0.1827 across the top 20 of 480 configs). With a single season, tuning and testing are split in time but drawn from the same season, so expect a slightly worse result on a new season. The test numbers above were not used for any choice.

## Known limits
- **Not modelled:** injuries, quarterback changes, opt-outs (bowl season especially: postseason round 1 MAE was 15.5), weather, motivation (rivalries, nothing to play for), coaching changes and the transfer portal. Each spec's `assumptions` lists these.
- **No preseason prior.** There is only one season of data, so ratings start at 0 and weeks 1–3 are weak, with σ too narrow then. A prior from the previous season's final ratings, regressed 40–60% to the mean, is supported in `fitCore(…, priors)` but not wired up. It needs the 2024 season and a backtest.
- **FCS pooling:** all non-FBS opponents share one rating (−30.5 points vs an average FBS team at season end). A strong FCS team (e.g. North Dakota State) is treated as average-FCS.
- **σ slightly too wide** in weeks 4+ (71% inside ±1σ against a 68.3% target, and 82% against 80%). Probabilities are well calibrated anyway, but the 80% ranges shown are a little conservative.
- **Normal margins:** CFB margins cluster on 3, 7, 10 and 14. Spread probabilities on or next to key numbers are approximate. There are no sportsbook lines in the data, so cover calibration against real lines is not tested.
- **Totals have no edge** over a simple points average (see above).
- Neutral-site and home flags come from ESPN. In the live season mapper an unknown flag is guessed and counted.

## Review request for monte-carlo-statistician
Please review the method, numbers and diff. In particular:
1. σ_ε: in-sample weighted RSS / (ν₀ + Σw − tr H), blended with a prior. Is the dof correction right for **weighted** ridge with w ≤ 1, or should Σw be replaced by (Σw)²/Σw² (Kish effective N)?
2. κ_M = 0.5, κ_T = 0.25 scaling of s²A⁻¹. Would a sandwich estimator, (XᵀWX + Λ)⁻¹ XᵀW²X (XᵀWX + Λ)⁻¹ · s², be more defensible than a tuned scalar?
3. Burn-in under-dispersion (weeks 1–3). Is it acceptable to disclose, or should κ depend on games played (e.g. κ = 1 until each team has 4 games)?
4. The spec draws `rating_edge` and `noise` independently with the existing samplers (`normal`). No new RNG or sampler was written. `simulateGame` uses `createRng` (mulberry32 + Box–Muller).
5. The bootstrap resamples whole rounds. Are rounds the right cluster, or should it be teams?

Files: `src/engine/sports/{ratings,predict,montecarlo,metrics,backtest,naive,games,linalg,specs,report}.ts`, `scripts/backtest-cfb.mjs`, and the full JSON in [`college-football-backtest.json`](college-football-backtest.json).

Reproduce: `npm run backtest:cfb` (about 0.4 s) prints everything below and rewrites the JSON. `npm run backtest:cfb -- --tune` re-runs the grid and checks that the winner matches the committed defaults.

## Full backtest output (`npm run backtest:cfb`)

Source: ESPN public scoreboard API (site.api.espn.com / site.web.api.espn.com), fetched 2026-11-29 — data/cfb/2025-games.json (942 games). Generated 2026-11-29T16:09:59.433Z. Bootstrap seed 2025.

Hyperparameters: λ = 1, half-life = 8 weeks, MOV cap = ∞, λ_H = 300 (H0 = 2.5), λ_FCS = 0.5, λ_total = 5, κ_margin = 0.5, κ_total = 0.25, σ priors = 15/17 pts (weight 30 games).

### test: week 9+ and postseason (headline) (N = 405)

| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coin flip | 405 | 0.2500 | 0.6931 | 50.0% | 16.31 | 20.56 | 0.063 | 13.45 |
| home team | 405 | 0.2607 | 0.7171 | 54.9% | 17.35 | 21.37 | 0.120 | 13.45 |
| naive pts-avg (current app, no venue) | 405 | 0.2002 | 0.5856 | 70.6% | 13.49 | 17.08 | 0.088 | 13.17 |
| naive pts-avg + 2.5 home edge (app with venue set) | 405 | 0.1984 | 0.5811 | 69.9% | 13.33 | 16.77 | 0.074 | 13.17 |
| ratings model | 405 | 0.1814 | 0.5310 | 70.6% | 12.01 | 15.15 | 0.041 | 13.13 |

Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:

| Baseline | Metric | Mean diff | 95% CI | Verdict |
|---|---|---:|---|---|
| naive pts-avg (current app, no venue) | brier | -0.0188 | -0.0339 to -0.0041 | model better |
| naive pts-avg (current app, no venue) | logLoss | -0.0546 | -0.0921 to -0.0180 | model better |
| naive pts-avg (current app, no venue) | absError | -1.4813 | -2.5533 to -0.5425 | model better |
| naive pts-avg (current app, no venue) | totalAbsError | -0.0415 | -0.2626 to 0.1415 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | brier | -0.0170 | -0.0282 to -0.0058 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | logLoss | -0.0502 | -0.0789 to -0.0204 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | absError | -1.3206 | -2.2713 to -0.4969 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | totalAbsError | -0.0415 | -0.2626 to 0.1415 | no clear difference |
| home team | brier | -0.0794 | -0.0998 to -0.0541 | model better |
| home team | logLoss | -0.1861 | -0.2319 to -0.1259 | model better |
| home team | absError | -5.3430 | -6.3259 to -3.8704 | model better |
| home team | totalAbsError | -0.3231 | -0.6769 to 0.0031 | no clear difference |

σ check — margin: predicted σ (RMS) 16.1 vs empirical RMSE 15.2; |error| ≤ 1σ 70.6% (target 68.3%), ≤ 1.28σ 82.5% (target 80%); PIT deciles 34 / 43 / 44 / 44 / 44 / 50 / 38 / 33 / 38 / 37.
σ check — total: predicted σ 15.5 vs empirical RMSE 16.1; ≤ 1σ 65.2%, ≤ 1.28σ 77.8%; PIT deciles 46 / 50 / 47 / 37 / 41 / 33 / 34 / 33 / 40 / 44.
Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings 0.2484, naive 0.2499, coin 0.2500.

Calibration, ratings model, home-team perspective (10 equal-width bins):

| Bin | n | Mean predicted | Observed | Wilson 95% CI |
|---|---:|---:|---:|---|
| 0.0–0.1 | 11 | 0.069 | 0.000 | 0.000–0.259 |
| 0.1–0.2 | 17 | 0.161 | 0.118 | 0.033–0.343 |
| 0.2–0.3 | 23 | 0.260 | 0.217 | 0.097–0.419 |
| 0.3–0.4 | 48 | 0.353 | 0.313 | 0.199–0.453 |
| 0.4–0.5 | 55 | 0.453 | 0.473 | 0.347–0.602 |
| 0.5–0.6 | 69 | 0.555 | 0.522 | 0.406–0.635 |
| 0.6–0.7 | 52 | 0.644 | 0.615 | 0.480–0.735 |
| 0.7–0.8 | 46 | 0.750 | 0.696 | 0.552–0.809 |
| 0.8–0.9 | 43 | 0.840 | 0.907 | 0.784–0.963 |
| 0.9–1.0 | 41 | 0.952 | 1.000 | 0.914–1.000 |

ECE 0.041.

Calibration, ratings model, folded to the favourite (p ≥ 0.5):

| Bin | n | Mean predicted | Observed | Wilson 95% CI |
|---|---:|---:|---:|---|
| 0.0–0.1 | 0 | – | – | – |
| 0.1–0.2 | 0 | – | – | – |
| 0.2–0.3 | 0 | – | – | – |
| 0.3–0.4 | 0 | – | – | – |
| 0.4–0.5 | 0 | – | – | – |
| 0.5–0.6 | 124 | 0.552 | 0.524 | 0.437–0.610 |
| 0.6–0.7 | 100 | 0.646 | 0.650 | 0.553–0.736 |
| 0.7–0.8 | 69 | 0.747 | 0.725 | 0.610–0.816 |
| 0.8–0.9 | 60 | 0.840 | 0.900 | 0.799–0.953 |
| 0.9–1.0 | 52 | 0.948 | 1.000 | 0.931–1.000 |

ECE 0.029.

For comparison, naive + 2.5 home edge ECE 0.074.

### test, FBS vs FBS only (N = 397)

| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coin flip | 397 | 0.2500 | 0.6931 | 50.0% | 15.89 | 19.97 | 0.059 | 13.49 |
| home team | 397 | 0.2620 | 0.7198 | 54.5% | 17.05 | 21.05 | 0.124 | 13.49 |
| naive pts-avg (current app, no venue) | 397 | 0.2021 | 0.5904 | 70.3% | 13.22 | 16.69 | 0.087 | 13.16 |
| naive pts-avg + 2.5 home edge (app with venue set) | 397 | 0.2007 | 0.5867 | 69.3% | 13.10 | 16.44 | 0.071 | 13.16 |
| ratings model | 397 | 0.1833 | 0.5372 | 70.5% | 12.08 | 15.20 | 0.039 | 13.13 |

Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:

| Baseline | Metric | Mean diff | 95% CI | Verdict |
|---|---|---:|---|---|
| naive pts-avg (current app, no venue) | brier | -0.0188 | -0.0318 to -0.0071 | model better |
| naive pts-avg (current app, no venue) | logLoss | -0.0533 | -0.0832 to -0.0248 | model better |
| naive pts-avg (current app, no venue) | absError | -1.1395 | -1.6816 to -0.5715 | model better |
| naive pts-avg (current app, no venue) | totalAbsError | -0.0303 | -0.2577 to 0.1653 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | brier | -0.0174 | -0.0259 to -0.0091 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | logLoss | -0.0495 | -0.0709 to -0.0278 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | absError | -1.0134 | -1.4721 to -0.5422 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | totalAbsError | -0.0303 | -0.2577 to 0.1653 | no clear difference |
| home team | brier | -0.0788 | -0.0997 to -0.0529 | model better |
| home team | logLoss | -0.1827 | -0.2299 to -0.1217 | model better |
| home team | absError | -4.9724 | -5.9663 to -3.5079 | model better |
| home team | totalAbsError | -0.3641 | -0.7022 to -0.0375 | model better |

σ check — margin: predicted σ (RMS) 16.2 vs empirical RMSE 15.2; |error| ≤ 1σ 70.3% (target 68.3%), ≤ 1.28σ 82.4% (target 80%); PIT deciles 33 / 43 / 43 / 42 / 43 / 49 / 36 / 33 / 38 / 37.
σ check — total: predicted σ 15.5 vs empirical RMSE 16.1; ≤ 1σ 65.2%, ≤ 1.28σ 77.8%; PIT deciles 45 / 50 / 45 / 37 / 40 / 31 / 34 / 33 / 39 / 43.
Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings 0.2497, naive 0.2499, coin 0.2500.

### tuning: weeks 4–8 (hyperparameters chosen here) (N = 286)

| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coin flip | 286 | 0.2500 | 0.6931 | 50.0% | 16.67 | 21.12 | 0.122 | 12.70 |
| home team | 286 | 0.2541 | 0.7109 | 62.1% | 18.39 | 22.41 | 0.136 | 12.70 |
| naive pts-avg (current app, no venue) | 286 | 0.2094 | 0.6067 | 66.8% | 14.59 | 18.20 | 0.116 | 12.17 |
| naive pts-avg + 2.5 home edge (app with venue set) | 286 | 0.2005 | 0.5841 | 69.9% | 14.03 | 17.54 | 0.074 | 12.17 |
| ratings model | 286 | 0.1823 | 0.5378 | 72.0% | 13.13 | 16.50 | 0.073 | 11.86 |

Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:

| Baseline | Metric | Mean diff | 95% CI | Verdict |
|---|---|---:|---|---|
| naive pts-avg (current app, no venue) | brier | -0.0270 | -0.0382 to -0.0181 | model better |
| naive pts-avg (current app, no venue) | logLoss | -0.0688 | -0.0930 to -0.0459 | model better |
| naive pts-avg (current app, no venue) | absError | -1.4561 | -2.3713 to -0.5834 | model better |
| naive pts-avg (current app, no venue) | totalAbsError | -0.3021 | -0.4990 to -0.0447 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | brier | -0.0182 | -0.0309 to -0.0099 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | logLoss | -0.0462 | -0.0743 to -0.0228 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | absError | -0.8968 | -1.6864 to -0.1235 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | totalAbsError | -0.3021 | -0.4990 to -0.0447 | model better |
| home team | brier | -0.0718 | -0.0971 to -0.0518 | model better |
| home team | logLoss | -0.1730 | -0.2458 to -0.1138 | model better |
| home team | absError | -5.2566 | -6.3934 to -3.9717 | model better |
| home team | totalAbsError | -0.8389 | -1.5567 to -0.1151 | model better |

σ check — margin: predicted σ (RMS) 16.6 vs empirical RMSE 16.5; |error| ≤ 1σ 71.3% (target 68.3%), ≤ 1.28σ 82.2% (target 80%); PIT deciles 21 / 31 / 33 / 23 / 27 / 34 / 27 / 31 / 29 / 30.
σ check — total: predicted σ 15.4 vs empirical RMSE 15.3; ≤ 1σ 70.6%, ≤ 1.28σ 78.7%; PIT deciles 26 / 27 / 23 / 37 / 34 / 40 / 17 / 26 / 21 / 35.
Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings 0.2453, naive 0.2504, coin 0.2500.

### all weeks 4+ (tuning + test) (N = 691)

| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coin flip | 691 | 0.2500 | 0.6931 | 50.0% | 16.46 | 20.80 | 0.088 | 13.14 |
| home team | 691 | 0.2580 | 0.7145 | 57.9% | 17.78 | 21.81 | 0.127 | 13.14 |
| naive pts-avg (current app, no venue) | 691 | 0.2040 | 0.5943 | 69.0% | 13.94 | 17.55 | 0.083 | 12.75 |
| naive pts-avg + 2.5 home edge (app with venue set) | 691 | 0.1993 | 0.5824 | 69.9% | 13.62 | 17.09 | 0.068 | 12.75 |
| ratings model | 691 | 0.1818 | 0.5338 | 71.2% | 12.47 | 15.73 | 0.038 | 12.61 |

Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:

| Baseline | Metric | Mean diff | 95% CI | Verdict |
|---|---|---:|---|---|
| naive pts-avg (current app, no venue) | brier | -0.0222 | -0.0320 to -0.0119 | model better |
| naive pts-avg (current app, no venue) | logLoss | -0.0605 | -0.0837 to -0.0357 | model better |
| naive pts-avg (current app, no venue) | absError | -1.4709 | -2.2193 to -0.7787 | model better |
| naive pts-avg (current app, no venue) | totalAbsError | -0.1494 | -0.3244 to 0.0139 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | brier | -0.0175 | -0.0256 to -0.0096 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | logLoss | -0.0486 | -0.0689 to -0.0279 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | absError | -1.1452 | -1.8399 to -0.5126 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | totalAbsError | -0.1494 | -0.3244 to 0.0139 | no clear difference |
| home team | brier | -0.0762 | -0.0921 to -0.0597 | model better |
| home team | logLoss | -0.1807 | -0.2185 to -0.1385 | model better |
| home team | absError | -5.3072 | -6.0408 to -4.3722 | model better |
| home team | totalAbsError | -0.5366 | -0.9436 to -0.1599 | model better |

σ check — margin: predicted σ (RMS) 16.3 vs empirical RMSE 15.7; |error| ≤ 1σ 70.9% (target 68.3%), ≤ 1.28σ 82.3% (target 80%); PIT deciles 55 / 74 / 77 / 67 / 71 / 84 / 65 / 64 / 67 / 67.
σ check — total: predicted σ 15.5 vs empirical RMSE 15.8; ≤ 1σ 67.4%, ≤ 1.28σ 78.1%; PIT deciles 72 / 77 / 70 / 74 / 75 / 73 / 51 / 59 / 61 / 79.
Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings 0.2471, naive 0.2501, coin 0.2500.

### burn-in: weeks 1–3 (N = 251)

| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coin flip | 251 | 0.2500 | 0.6931 | 50.0% | 25.24 | 31.03 | 0.297 | 13.82 |
| home team | 251 | 0.2019 | 0.5924 | 67.3% | 22.20 | 27.11 | 0.153 | 13.82 |
| naive pts-avg (current app, no venue) | 251 | 0.2475 | 0.7047 | 45.0% | 24.24 | 29.42 | 0.289 | 14.85 |
| naive pts-avg + 2.5 home edge (app with venue set) | 251 | 0.2211 | 0.6420 | 72.5% | 22.80 | 27.89 | 0.242 | 14.85 |
| ratings model | 251 | 0.1658 | 0.4869 | 80.5% | 18.57 | 23.59 | 0.155 | 13.73 |

Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:

| Baseline | Metric | Mean diff | 95% CI | Verdict |
|---|---|---:|---|---|
| naive pts-avg (current app, no venue) | brier | -0.0816 | -0.1335 to -0.0262 | model better |
| naive pts-avg (current app, no venue) | logLoss | -0.2178 | -0.3786 to -0.0525 | model better |
| naive pts-avg (current app, no venue) | absError | -5.6661 | -8.4483 to -1.5663 | model better |
| naive pts-avg (current app, no venue) | totalAbsError | -1.1197 | -2.7148 to 0.0000 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | brier | -0.0553 | -0.1073 to 0.0041 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | logLoss | -0.1551 | -0.3046 to 0.0083 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | absError | -4.2279 | -6.9604 to 0.0000 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | totalAbsError | -1.1197 | -2.7148 to 0.0000 | no clear difference |
| home team | brier | -0.0361 | -0.0660 to -0.0228 | model better |
| home team | logLoss | -0.1055 | -0.1985 to -0.0522 | model better |
| home team | absError | -3.6295 | -6.9266 to -1.5663 | model better |
| home team | totalAbsError | -0.0882 | -0.4255 to 0.0922 | no clear difference |

σ check — margin: predicted σ (RMS) 19.7 vs empirical RMSE 23.6; |error| ≤ 1σ 59.4% (target 68.3%), ≤ 1.28σ 74.9% (target 80%); PIT deciles 11 / 18 / 16 / 14 / 22 / 25 / 17 / 38 / 38 / 52.
σ check — total: predicted σ 18.3 vs empirical RMSE 16.9; ≤ 1σ 67.7%, ≤ 1.28σ 81.7%; PIT deciles 18 / 23 / 28 / 26 / 29 / 18 / 26 / 29 / 26 / 28.
Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings 0.2308, naive 0.2495, coin 0.2500.

### Per round

| Round | Segment | N | Brier ratings | Brier naive+HFA | Brier home | MAE ratings | MAE naive+HFA | MAE home |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Week 1 | burnin | 98 | 0.2240 | 0.2199 | 0.2500 | 23.55 | 23.55 | 25.11 |
| Week 2 | burnin | 83 | 0.1338 | 0.2411 | 0.1566 | 16.60 | 23.56 | 19.89 |
| Week 3 | burnin | 70 | 0.1223 | 0.1991 | 0.1883 | 13.95 | 20.86 | 20.88 |
| Week 4 | tune | 63 | 0.1617 | 0.1731 | 0.2413 | 13.80 | 15.81 | 19.90 |
| Week 5 | tune | 53 | 0.1762 | 0.2198 | 0.3005 | 12.40 | 13.64 | 19.51 |
| Week 6 | tune | 52 | 0.1707 | 0.1847 | 0.2249 | 11.94 | 13.45 | 17.57 |
| Week 7 | tune | 58 | 0.2070 | 0.2137 | 0.2676 | 14.75 | 14.53 | 17.73 |
| Week 8 | tune | 60 | 0.1956 | 0.2132 | 0.2390 | 12.54 | 12.51 | 17.14 |
| Week 9 | test | 53 | 0.1695 | 0.1833 | 0.2653 | 10.95 | 11.54 | 16.79 |
| Week 10 | test | 52 | 0.2082 | 0.2111 | 0.2904 | 12.73 | 13.19 | 18.19 |
| Week 11 | test | 54 | 0.2202 | 0.2128 | 0.2617 | 11.54 | 11.86 | 16.53 |
| Week 12 | test | 59 | 0.1439 | 0.1764 | 0.2184 | 11.62 | 13.50 | 16.48 |
| Week 13 | test | 64 | 0.1414 | 0.1812 | 0.2363 | 11.85 | 15.83 | 18.98 |
| Week 14 | test | 67 | 0.1779 | 0.1928 | 0.3084 | 12.97 | 14.10 | 20.61 |
| Week 15 | test | 9 | 0.2252 | 0.2371 | 0.2271 | 11.72 | 11.86 | 11.21 |
| Week 16 | test | 1 | 0.1393 | 0.1888 | 0.2500 | 4.24 | 1.55 | 1.00 |
| Postseason 1 | test | 11 | 0.2412 | 0.2405 | 0.2577 | 15.51 | 16.03 | 16.64 |
| Postseason 2 | test | 15 | 0.2152 | 0.2507 | 0.2417 | 11.50 | 12.02 | 11.87 |
| Postseason 3 | test | 17 | 0.2311 | 0.2373 | 0.2500 | 11.41 | 12.08 | 13.35 |
| Postseason 4 | test | 2 | 0.1465 | 0.2015 | 0.2500 | 14.98 | 16.55 | 19.00 |
| Postseason 6 | test | 1 | 0.0345 | 0.0810 | 0.1256 | 9.56 | 3.47 | 3.07 |

### Final fit (all games)

HFA 3.01 pts · σ_margin 16.18 · σ_total 16.37 · ρ(margin, total residuals) 0.116 · average-vs-average total 52.2.

| Rank | Team | Rating | SE | Off | Def |
|---:|---|---:|---:|---:|---:|
| 1 | Indiana Hoosiers | 30.8 | 4.4 | 15.9 | 14.9 |
| 2 | Notre Dame Fighting Irish | 22.8 | 5.4 | 12.9 | 9.9 |
| 3 | Ohio State Buckeyes | 21.9 | 4.8 | 8.5 | 13.4 |
| 4 | Texas Tech Red Raiders | 20.7 | 4.9 | 8.9 | 11.8 |
| 5 | Miami Hurricanes | 20.5 | 4.3 | 7.9 | 12.6 |
| 6 | Oregon Ducks | 20.3 | 4.6 | 11.2 | 9.2 |
| 7 | Utah Utes | 16.2 | 5.1 | 10.6 | 5.6 |
| 8 | Ole Miss Rebels | 15.0 | 4.6 | 9.5 | 5.4 |
| 9 | James Madison Dukes | 13.9 | 4.9 | 8.6 | 5.4 |
| 10 | Georgia Bulldogs | 13.4 | 4.9 | 5.7 | 7.7 |

Monte Carlo cross-check (Indiana Hoosiers vs Georgia Bulldogs, neutral, 100,000 trials, seed 2025): closed form 0.8421, MC 0.8435 ± 0.0011 → within 3 SE.

Gate (headline segment): Brier beats naive yes, MAE beats naive yes; vs naive + home edge: Brier yes, MAE yes → SHIP.

## Statistician review

Reviewer: monte-carlo-statistician · 2026-11-29 · Independent re-run of `npm run backtest:cfb`. It reproduces every committed number; only the `generated` timestamp changes. I also wrote scratch scripts outside the repo: perturbation tests, an independent metric recomputation, dense-matrix diagnostics, and a 60-replication synthetic season on the real 2025 schedule.

### Verdict: **APPROVED WITH CONDITIONS**

The model ships. There is no leakage, and the metrics are computed correctly. The gate against the old model holds on untouched test weeks under every clustering I tried. The stated limits are honest. One user-facing bug in question parsing was fixed during the review. Two statistical defects remain: the σ estimator is biased upward, and the variance in weeks 1–3 is too small. Both are conservative or disclosed, so they don't block shipping. They must be fixed on the schedule below.

### What I checked and found

| # | Severity | Issue | Resolution |
|---|---|---|---|
| 1 | **Major (fixed)** | Question parsing answered the **opposite event** in several cases. "Will Georgia lose by fewer than 7?" and "…lose by more than 7?" both became *win by more than 7*. "Will Georgia lose to Alabama?" became *Georgia wins*. "fewer than 45 total points", "less than 50" and "no more than 45" became *over*. "lose by under 3" was read as a total. | Fixed in `src/engine/sports/specs.ts`. `parseCfbQuestion` now returns `spreadDirection`: "lose by fewer/less than/under N" gives margin > −N, "lose by more than/over/at least N" gives margin < −N, and bare "lose" gives margin < 0. `totalDirection()` recognises fewer/less/below/at most/no more than, and "over/under N" still means over. `cfbChoice` passes the direction and labels it ("Lose by more than 7"). Tests were added in `specs.test.ts`, including an end-to-end `simulate()` check that P(margin < −7) matches Φ within 3 SE. All 242 tests pass, and `tsc` is clean. Model numbers are unchanged. |
| 2 | **Moderate (condition C1)** | **σ_ε is biased upward.** The dof correction Σw − tr H is not the expectation of a weighted RSS. In a synthetic season on the real schedule (true σ = 15, no rating drift), the shipped estimator averaged 15.4 at week 5, 15.8 at week 9, 16.1 at the first bowl window and **17.3 after the bowl lull**. The bias grows when no games are played, because Σw decays while tr H barely moves. On the real data the season-end σ_margin of 16.18 compares with about 14.3 from the exact formula. This is the main reason σ is "slightly too wide" in weeks 4+ (test coverage 70.6% / 82.7%, logistic recalibration slope 1.20, all 52 favourites at p ≥ 0.9 won). | See Q1 for the exact formula. Diagnostic only, with κ_M = 0.5 still the best value on weeks 4–8 under the corrected σ: test coverage becomes 68.6% / 80.0%, Gaussian log score 4.1392 vs 4.1420, and Brier 0.1812 vs 0.1814. The same fix applies to σ_T. |
| 3 | **Moderate (condition C2)** | **Weeks 1–3 under-dispersion is mostly mean bias, not σ.** The standardised margin error has mean +0.73 when a team has 0 games played, +0.37 at 1 and +0.23 at 2. About half the week-1 games are FBS hosting FCS, and the pooled FCS rating starts at 0 when it should be about −25 to −30. Second, κ = 0.5 also halves the **prior** variance, so with no data the rating-difference SD is 15 rather than 21. | See Q3. Until fixed, keep the disclosure. `cfbConfidence` already returns "low" when the fewest games played is under 3. |
| 4 | Minor | "Win by at least 10" and "by 7 or more" are simulated as margin > N. Integer margins make ≥ N differ by P(M = N), about 2–3% of probability near 3 and 7. | Use N − 0.5 for "at least" and "or more" (continuity correction), or word the label "more than". This is a follow-up and was not changed. |
| 5 | Minor (doc) | "With equal ridge on o and d this splits exactly". The shipped λ_T = 5 ≠ λ = 1, so the equivalent offence/defence model has a **correlated prior**, corr(o, d) = (1/λ − 1/λ_T)/(1/λ + 1/λ_T) = +0.67 ("good teams tend to be good at both"). It also assumes equal-variance, independent team-score noise. That is roughly supported (σ_M 16.2 vs σ_T 16.4, ρ = 0.12). | Say so in "Totals". The model is still valid. |
| 6 | Minor (doc) | "The fitted home edge is 3.0" is about half prior. On the full season the data alone give 3.6 (λ_H → 0), and λ_H = 300 pulls it to 3.0. | Say "3.0 (data alone: 3.6, shrunk towards 2.5)". |
| 7 | Minor | A team's displayed SE includes the variance of the common rating level. That level is not identified, adds about 1 point in quadrature at κ = 0.5, and never affects predictions. | Report the SE of r_i − mean(r_FBS) instead. This only affects display. |
| 8 | Info | The calibration sentence in the summary uses the home-perspective table (70–80% → 70%). The in-app `BACKTEST_NOTE` uses the favourite table (72%). | Use the folded table in both places (72% / 90% / 100%). |
| 9 | Info | κ_T = 0.25 sits on the grid floor, so the totals rating uncertainty is effectively assumed. | This is already disclosed. The Q2 sandwich removes the need for it. |

**Leakage (checklist passed).**
- I randomised every score with kickoff ≥ cutoff for rounds W2, W4, W9, W13, P1 and P3. The predictions (p, μ, σ for margin and total) and both baselines' forecasts stayed **bit-for-bit** identical. Each round's train count equals the number of games before the cutoff.
- Rounds are cut by kickoff time. Week 1 includes the week-0 games, so all of week 1 is predicted from nothing, which is conservative.
- The tuning set is exactly the 537 games before the week-9 cutoff: max week 8, no postseason. Weeks 9+ were never used for a choice. My own diagnostics below that touch test weeks were computed after the tuning-week choice and are labelled as diagnostics.
- FBS membership comes from conference ids, which is pre-season knowledge.

**Metrics.** I recomputed Brier, log loss (clip 1e−4), accuracy (½ at p = 0.5), MAE, ECE (10 equal-width bins), coverage and PIT independently. They match the report to four decimal places. Wilson intervals and bootstrap percentile indices are correct.

**Baselines.** They are fair. The old model is reproduced with its own small-sample SD blending, quadrature for the clamped normals, and train-only averages. The stronger variant with +2.5 home edge is the one the gate is quoted against.

**"Accuracy not better, calibration better".** This framing is honest and, if anything, modest. On the test weeks the two models disagree on 49 picks, and the ratings model is right on 26 of them. The accuracy difference is +0.7 points with SE 1.4. The gains are in probability sizing (ECE 0.074 → 0.041, Brier −0.017) and margins (MAE −1.3).

**Simulation.**
- Sign conventions are correct:
  - "+7" means A loses by fewer than 7 or wins, so the target is margin > −7.
  - "−7" means margin > 7.
  - In `lineProbabilities`, a whole-number line L covers when M ≥ L + 1 and pushes at L, which is the right continuity correction.
  - The orientation swap mirrors `varEdge` correctly: var(x′, s′) = var(x, −s′).
- Drawing `rating_edge` and `noise` independently is right, because the two variance parts are independent by construction.
- Slider ranges do not clip draws. Nothing is truncated: P(total < 0) ≈ 6e−4 and P(|noise| > 50) ≈ 0.2%.
- Monte Carlo matches the closed form within 3 SE, and I checked the new "below" path end to end.
- Ties cannot occur: cleanGames rejects equal scores, and the fixture has none.

### Answers to the review questions

**Q1. Should Σw be replaced by Kish N in the dof?** No. Kish N, (Σw)²/Σw², is the effective sample size for the *variance of a weighted mean*. It is not the expectation of a weighted residual sum of squares. Here noise is homoscedastic and the weights only discount stale information, so E[Σ w e²] ≈ σ²·Σw minus the fitted degrees of freedom. Substituting Kish N (W9: 509 vs Σw = 370) would bias σ̂ **down** by about 17%. The current Σw − tr H, with tr H = tr(A⁻¹XᵀWX), also has the wrong parameter count, and it biases σ̂ **up** (see finding 2). The exact homoscedastic denominator is

```
ν_eff = Σw − 2·tr(A⁻¹XᵀW²X) + tr(A⁻¹XᵀW²X·A⁻¹XᵀWX)
```

That is O(N³) at N ≈ 138, so it is negligible. I verified it in the synthetic season: it gives 15.2–15.6 against a true 15. The small remaining excess is the ridge-bias term, which is acceptable. Kish N is a reasonable *weight of the data against ν₀* in the prior blend, but that is a second-order choice. **C1:** implement ν_eff for both σ_M and σ_T, re-run `--tune` (weeks 4–8 only), and regenerate this document. Do it before the 2027 season, and in any case the next time the headline numbers are regenerated.

**Q2. Sandwich vs the tuned κ?** Use the **Bayes-risk sandwich**, not the pure frequentist one:

```
Var(β̂ − β) ≈ s²·A⁻¹(XᵀW²X + Λ)A⁻¹
```

This is the exact MSE of weighted ridge when the noise is homoscedastic and β follows the ridge prior. The data-only form A⁻¹XᵀW²XA⁻¹ ignores shrinkage bias and collapses early: burn-in coverage drops to 51%. Evidence:
- **It explains κ.** In the synthetic season the true estimation MSE divided by s²xᵀA⁻¹x was 0.56–0.69 through the regular season. The sandwich tracked it (W9: 66 vs a true 54 pts²; W13: 47 vs 42), and the tuned κ = 0.5 lands in the same place.
- **On weeks 4–8** it is close to the tuned scalar but not better: Gaussian log score 4.2329 vs 4.2262. This is because 2025 also has rating drift, which neither form models.
- **In weeks 1–3** it fixes coverage (70.1% / 80.5% against 59.4% / 74.9%) and improves the log score (4.538 vs 4.569).

Recommendation: adopt it together with C1. If weeks 4–8 still prefer a scale, keep one multiplier on the *data* part only. Never scale Λ.

**Q3. Make κ depend on games played?** Not as a step function. The sandwich already gives full prior variance when a team has no games and shrinks smoothly as games accrue, which is what "κ = 1 until 4 games" approximates. With it, the RMS z-score in weeks 1–3 is 1.03 at 0 games, 1.01 at 1 game and 0.93 at 2 games. Under the current method it is 1.27, 1.16 and 1.04. The larger problem is the **mean**:
- Give the pooled FCS team a prior mean from pre-season knowledge, for example the previous season's final FCS rating, or −25 as a general CFB figure. It must not come from 2025's −30.5.
- Wire up the previous-season prior in `fitCore(…, priors)` once 2024 data is available.

**C2:** do this before the app serves 2027 week 1–3 predictions. Until then the disclosure stands. Disclosure is acceptable for now because the live 2026 season is past week 4.

**Q4 (samplers).** Confirmed. Only the existing `normal`/`constant` samplers and `createRng` (mulberry32 + Box–Muller) are used, so no new sampler needs a 50k-draw test.

**Q5. Bootstrap cluster: rounds or teams?** Rounds are the right and conservative choice. I compared analytic cluster-robust SEs of the test-segment loss differences against the old model with +2.5 home edge:

| Loss difference | iid SE | team SE (dyadic: games sharing a team) | round SE | round ∪ team SE |
|---|---:|---:|---:|---:|
| Brier | 0.0041 | 0.0043 | 0.0058 | 0.0059 |
| Margin MAE | 0.30 | 0.31 | 0.48 | 0.48 |

Clustering by team adds almost nothing beyond iid, while rounds capture the shared-information and same-weekend correlation. One caveat: the test segment has only 13 round clusters, some with 1–2 games, so percentile intervals can under-cover slightly. Using t₁₂ intervals instead, the gate still holds:

| Comparison | Brier diff, t₁₂ 95% CI | Margin MAE diff, t₁₂ 95% CI |
|---|---|---|
| vs old model + 2.5 home edge | −0.030 to −0.004 | −2.36 to −0.28 |
| vs old model, no venue | −0.036 to −0.002 | −2.66 to −0.31 |

Keep rounds and add a "t₁₂" note, or use a wild-cluster bootstrap if more seasons become available.

### Conditions
- **C1:** exact effective-dof σ (Q1) for margin and total, re-tuned on weeks 4–8 only, with this document regenerated. Due before the 2027 season or the next headline regeneration, whichever comes first.
- **C2:** early-season variance via the Bayes-risk sandwich (Q2/Q3) plus an FCS prior mean. Due before 2027 week 1.
- **C3 (documentation, at the next edit):** findings 5–8.
