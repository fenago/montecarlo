# College-football matchup model

Owner: sports-analytics-modeler · Last updated: 2026-11-29 · Status: **approved with conditions** by monte-carlo-statistician (wave-4 re-review, 2026-11-29). Wave 5 (2026-11-29) implements C4 and C5 and re-tunes on weeks 4–8; **re-review of C4/C5 by monte-carlo-statistician is pending** (see "Wave 5: C4 and C5 addressed" at the end)

## Summary for Dr. Lee

The old matchup model averaged each team's own points scored and allowed. It never asked who those points came against. It simulated the two scores independently, used a guessed 2.5-point home edge, and was never checked against results.

The new model rates every FBS team from **every game of the season**. It credits a win by the margin, adjusted for the opponent's strength and for where the game was played. In effect it is a regularised least-squares "power rating". The fitted home edge is 2.8 points (data alone: 3.6, shrunk towards 2.5). A second rating per team covers scoring environment, and that one drives total-points questions. Each answer combines two uncertainties: the game-day swing (about 14 points of margin, one SD) and how unsure we still are about the ratings. Early in the season the second one is large.

**Does it work?** We replayed 2025 week by week. Each prediction used only games that had already kicked off. The hyperparameters were chosen on weeks 4–8 only. The headline test covers weeks 9 onward plus the postseason (405 games), which were not used for any choice:

| Model | Brier ↓ | Log loss ↓ | Accuracy | Margin MAE ↓ | Calibration error (ECE) ↓ |
|---|---:|---:|---:|---:|---:|
| Coin flip | 0.250 | 0.693 | 50.0% | 16.3 | 0.063 |
| Home team always | 0.261 | 0.717 | 54.9% | 17.4 | 0.120 |
| Old app model (no venue) | 0.200 | 0.586 | 70.6% | 13.5 | 0.088 |
| Old app model + 2.5 home edge | 0.198 | 0.581 | 69.9% | 13.3 | 0.074 |
| Ratings model, wave 3 (superseded) | 0.181 | 0.531 | 70.6% | 12.0 | 0.041 |
| Ratings model, wave 4 (superseded) | 0.184 | 0.539 | 72.1% | 12.2 | 0.043 |
| **Ratings model, wave 5 (shipped)** | **0.184** | **0.539** | **72.1%** | **12.2** | **0.046** |

- Against the old model + home edge, the new one improves Brier by 0.014. The round-clustered bootstrap 95% CI is −0.025 to −0.003. Margin MAE improves by 1.1 points (CI −2.1 to −0.2). Both CIs exclude zero, so **the gate is passed**. Against the old model with no venue: Brier −0.016 (−0.031 to −0.0015), MAE −1.2 (−2.3 to −0.3).
- **Wave 5 (C4) changes σ, not the predicted margins.** The game-day σ now also counts the expected shrinkage bias of the ridge fit, which removes an upward bias in σ̂ (worst early in the season). On the test weeks margin MAE is unchanged (12.25) and Brier moves 0.1843 → 0.1842. The re-tune on weeks 4–8 kept every mean-side hyperparameter and moved κ_M off the grid floor to 0.5 (see "Hyperparameters").
- **The test weeks are worse than wave 3** (Brier +0.003, MAE +0.24). The cause is the wave-4 re-tune, which flipped the half-life from 8 to 4 weeks on a tie (weeks 4–8 Brier 0.1816 vs 0.1822 in the wave-5 re-run, a tie broken by MAE 13.05 vs 13.13). Diagnostic only, computed after the choice and under the wave-5 σ: on the test weeks H = 4 minus H = 8 is Brier +0.0030 (round-bootstrap CI −0.0012 to +0.0066) and **MAE +0.24 (CI +0.07 to +0.39, which excludes 0)**. So the 4-week half-life has a real MAE cost on the test weeks, but that is only visible from the test weeks. We did **not** switch back, because that would be choosing on the test set. Expect season-to-season tuning noise of this size.
- **Spreads:** on the test weeks 67.2% of margins fall within ±1σ (target 68.3%) and 79.5% within ±1.28σ (target 80%); wave 4 was 68.1% / 80.2%. On weeks 1–3 the margin σ is now about right (68.9% / 84.5%, wave 4: 76.5% / 86.9%) and log loss improves 0.4153 → 0.4089.
- **Totals σ is now slightly too narrow on the test weeks:** 63.7% inside ±1σ and 77.0% inside ±1.28σ (wave 4: 68.1% / 80.5%). The shrinkage-bias term was adopted for totals under a rule fixed before the run (weeks 4–8 coverage must stay ≥ 66%; it is 71.0% there). See "Wave 5" for the diagnostic.
- Straight-up accuracy: 72.1% vs 69.9–70.6% for the old model. The gain comes mostly from **better-sized probabilities** and **better margins**.
- Calibration (favourite-folded table, the one the app quotes): the model's 50–60% calls came true 61% of the time, 60–70% 60%, 70–80% 79%, 80–90% 86% and 90%+ 98%. Every bin's Wilson 95% CI contains its predicted mean except 50–60% (0.552 predicted, CI 0.526–0.692), which is slightly underconfident.
- **Totals:** the new model is **no better than the old points average at predicting the total** (MAE 13.19 vs 13.17; CI includes 0), and at a pseudo-line its over/under Brier (0.2508) is no better than a coin flip. Read over/under answers as "uncertainty, no edge", and note the slightly narrow totals σ above.
- **Weeks 1–3:** there is still no preseason prior from last year, so the first weeks rest on "every FBS team is average, FCS teams are about 25 points worse". The margin σ is now about right there, but the forecasts are still **under-confident** (favourites at 0.88 predicted won 94%, at 0.96 won 100%). That is partly a **mean** problem rather than a σ problem: early-season home teams tend to be the stronger programs, and with every rating at 0 the model cannot know that (the statistician's burn-in recalibration has intercept +0.57 and slope 1.30). Only a previous-season prior fixes that part. The app says ratings are uncertain early.

## What the model does

### Margin ratings (ridge regression)
For game *g* with home team *h*, away team *a* and site *s_g* (1 = on campus, 0 = neutral):

```
margin_g = HFA·s_g + r_h − r_a + ε_g,            ε_g ~ N(0, σ²)
min Σ_g w_g (margin_g − HFA·s_g − r_h + r_a)² + λ Σ_i r_i² + λ_FCS r_FCS² + λ_H (HFA − 2.5)²
```
- **λ = 1**, in games-equivalent: one phantom game against an average team that ended level. Under the Bayesian reading this is a prior SD of team strength of σ/√λ ≈ 15 points, which is about the real spread of FBS ratings.
- **Non-FBS opponents** are pooled into one "FCS" pseudo-team with a prior mean of **−25 points** and λ_FCS = 4 (prior SD σ/√4 ≈ 7.5 points). Both are general CFB knowledge, not 2025 data (the 2025 season-end value is −29.5 ± 3.3). The wave-3 setting was mean 0 with λ_FCS = 0.5; see the wave-4 notes for how λ_FCS was set. FBS membership comes from ESPN `teams?groups=80` when live. For the fixture it comes from FBS conference ids (1, 4, 5, 8, 9, 12, 15, 17, 18, 37, 151), which is pre-season knowledge. Note that the data's "non-null conference ⇒ FBS" rule is wrong: FCS teams carry conference ids too.
- **HFA** is pulled towards 2.5 with λ_H = 300 games-equivalent. That holds it near 2.5 early, when it is confounded with FBS teams hosting FCS teams (a lightly penalised fit, λ_H = 10 with a capped target, gave 11–12 points after week 1). It lets the data move it later. The season-end value is 2.8; the data alone (λ_H → 0) give 3.6.
- **Recency:** w_g = 0.5^(Δweeks/4) (wave 3: 8 weeks), with Δ computed from kickoff dates and never from the `week` field.
- **Margin-of-victory cap:** tested (21, 28, 35) and **not used**. No capped configuration made the tie band on the tuning weeks. Capping also needs a slope recalibration back to points, and that inflated HFA.
- Ratings are shown on a points scale with the FBS mean = 0. "Georgia 13.4" means 13.4 points better than an average FBS team on a neutral field.
- Solver: dense (n+1)² normal equations (n ≈ 137), Cholesky, and the explicit inverse factor L⁻¹. Any variance xᵀA⁻¹x then costs O(n). A full fit takes well under 10 ms in the browser.

### Totals (the offense/defense model)
```
pts_h = μ + o_h − d_a + (HFA/2)s,   pts_a = μ + o_a − d_h − (HFA/2)s
```
With equal ridge on *o* and *d*, this splits **exactly** into the margin model above (r = o + d) and a separate total model:
```
total_g = c + t_h + t_a + ε,   t = o − d,   min Σ w (…)² + λ_T Σ t_i² + 16·(c − 56)²
```
So the app fits two (n+1)-dimensional systems instead of one 2n-dimensional system. It shows offense = (r + t)/2 and defense = (r − t)/2. λ_T = 3 was tuned (wave 3: 5). A unit test checks that off + def = rating.
- Because λ_T ≠ λ, the equivalent offense/defense model has a **correlated prior**, corr(o, d) = (1/λ − 1/λ_T)/(1/λ + 1/λ_T) = +0.5 at λ = 1, λ_T = 3 ("good teams tend to be good at both"). The split also assumes equal-variance, roughly independent team-score noise, which the data support (season-end σ_M 13.8 vs σ_T 14.6, ρ = 0.11).
- The intercept prior is 16 phantom games at 56 points (prior SD ≈ 4 points). Under the sandwich variance (below) Λ is a real prior variance, so it has to be a believable one; wave 3 used 1 phantom game, i.e. a prior SD of 17 points on the league-average total.

### Predictive distribution
```
μ_M = r_A − r_B + HFA·site_A
σ_M² = σ_ε² + s²·xᵀA⁻¹(κ_M·XᵀW²X + Λ)A⁻¹x        (x = e_A − e_B + site·e_HFA, s = σ_ε)
P(A wins) = Φ(μ_M / σ_M)                          (overtime ⇒ no ties)
μ_T = c + t_A + t_B,   σ_T² = σ_T,ε² + s_T²·xᵀA_T⁻¹(κ_T·XᵀW²X_T + Λ_T)A_T⁻¹x
```
- **σ_ε** is the in-sample weighted residual SD over the effective degrees of freedom **plus the expected shrinkage bias** (statistician C1 and C4), blended with a prior σ₀ = 15 (margin) or 17 (total) at weight ν₀ = 30 games:
  ```
  σ̂² = (ν₀σ₀² + Σ w_g e_g²) / (ν₀ + ν_B),   ν_B = ν_eff + B
  ν_eff = Σw − 2·tr(A⁻¹XᵀW²X) + tr(A⁻¹XᵀW²X·A⁻¹XᵀWX)
  B     = Σ_i Λ_ii (A⁻¹XᵀWXA⁻¹)_ii = Σ_i Λ_ii [(A⁻¹)_ii − Σ_j Λ_jj (A⁻¹)_ij²]
  ```
  With β drawn from the ridge prior N(p, σ²Λ⁻¹), which is the assumption the sandwich below makes, E[Σ w e²] = σ²·ν_B exactly. ν_eff is the noise part (`effectiveDof`, O(G·n)) and B is the expected squared shrinkage bias (`shrinkageBiasDof`, O(n²) from A⁻¹ and Λ), both in `linalg.ts`. Without B, σ̂ was biased upward, most early in the season (about 18 against a true 15 at week 2). A unit test draws 60 synthetic seasons on the real 2025 schedule from the ridge prior with true σ = 15: mean σ̂ is 15.16 / 15.09 / 14.93 at weeks 2 / 4 / 9 (required ±0.3); without B it is 22.4 / 17.2 / 15.8. During the 2025 test weeks σ_ε averaged 14.1 (wave 4: 14.7); at season end it is 13.8 (wave 4: 15.3). The *predictive* σ also includes rating uncertainty: on the test weeks its RMS is 15.4 against an empirical RMSE of 15.5.
  - **Totals:** B is also used for σ_T (`totalBiasDof`). The rule, fixed before the run, was to adopt it only if weeks 4–8 ±1σ total coverage stays ≥ 66%. It is 71.0% (without B: 73.8%), and the weeks 4–8 total log score improves 4.1584 → 4.1490, so it was adopted. Season-end σ_T is 14.6 (wave 4: 16.2).
- **Rating uncertainty** is the **Bayes-risk sandwich** s²·A⁻¹(κ·XᵀW²X + Λ)A⁻¹ (statistician C2/Q2). With homoscedastic noise and β drawn from the ridge prior, κ = 1 is the exact MSE of the ridge estimate. κ multiplies the **data part only**: the prior part Λ is never scaled, so a team with no games keeps its full prior variance (a unit test checks Var(r₁ − r₂) = 2σ²/λ with no data). It replaces wave 3's κ·s²A⁻¹, which also halved the prior variance.
- **κ_M = 0.5, κ_T = 0.25**, chosen by Gaussian log score on weeks 4–8 from {0.25, 0.5, 0.75, 1, 1.5} (grid unchanged). With B in σ̂, the margin optimum is interior (0.25: 4.2234, **0.5: 4.2229**, 0.75: 4.2234, 1: 4.2248). In wave 4 κ_M sat on the floor because it was compensating for the σ̂ bias. κ_T is still on the floor (0.25: 4.1490, 0.5: 4.1494, 1: 4.1508), so totals would like slightly less data-part variance. The differences are small and the grid was deliberately not extended.
- The predictive variance is stored implicitly (A⁻¹, Λ and the design rows), so xᵀSx = κ Σ_g w_g² (x_gᵀv)² + vᵀΛv with v = A⁻¹x costs O(n + G) per query.
- A team's displayed SE is the SE of r_i − mean(r_FBS). The common rating level is not identified and never affects a prediction (finding 7).
- ρ(margin residual, total residual) = 0.11 at season end. It is not used by the spec, which treats margin and total as separate questions. The MC helper `simulateGame` supports joint questions.

### How the app uses it (variables model on the existing contract)
- **Margin / win / spread:** `rating_edge ~ N(r_A − r_B, √(s² xᵀSx))` + `home_edge = HFA × site` (a constant, the venue slider) + `noise ~ N(0, σ_ε)`. The expression is `rating_edge + home_edge + noise` and the target is the spread (0 = win). "+7" means A must not lose by 7 or more, so the target is −7.
- **Total:** `expected_total ~ N(μ_T, √(s_T² xᵀS_Tx))` + `noise_total ~ N(0, σ_T,ε)`. The expression is `expected_total + noise_total`, and the target is the line with direction over/under. With no number in the question, the line is μ_T rounded to x.5.
- Margins and totals are whole numbers, so every "by N" question on a whole N gets a half-point continuity correction:
  - "by at least N" / "by N or more" → margin > N − 0.5, labelled "Win by at least N"; "lose by at least N" → margin < −(N − 0.5);
  - strict "by more than N" → margin > N + 0.5 (i.e. ≥ N + 1), labelled "Win by more than N"; "lose by more than N" → margin < −(N + 0.5); "lose by fewer than N" → margin > −(N − 0.5);
  - totals: "over N" → > N + 0.5, "under N" / "fewer than N" → < N − 0.5, "at least N" → > N − 0.5 ("At least N"), "at most N" / "no more than N" → < N + 0.5 ("At most N").
  Half-point numbers are used as given.
- Signed spreads ("+7") and sportsbook "over/under N" / "o/u N" lines are left as given: on a whole number they can push. The simulation treats the score as continuous, and the spec's assumptions say so. `lineProbabilities()` gives exact cover/push/lose with a ±0.5 continuity correction for any UI that wants them.
- The specs are full contract v2: `dependence: { method: "independent", source: "default" }`, `paramUncertainty: "off"`, no `sampling`. No input is truncated (none ever used `truncateAtZero`; P(total < 0) ≈ 6e−4), and `migrateSpec` is a no-op on them (unit test).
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
Grid on weeks 4–8 only, run in three stages from a fixed base (κ = 1, i.e. the exact sandwich; totals σ without B), with `npm run backtest:cfb -- --tune` (about 75 s). Re-run in wave 5 after the C4 change; the grid itself is unchanged:
1. λ ∈ {0.25, 0.5, 1, 2, 3, 5} × half-life ∈ {4, 8, 16, ∞} × cap ∈ {21, 28, 35, ∞} × λ_H ∈ {10, 30, 100, 300, 1000}, 480 configs, scored by Brier. Brier differences under 0.001 are noise on 286 games, so configs within 0.001 of the best count as ties and are broken by margin MAE. → **λ = 1, H = 4, no cap, λ_H = 300** (Brier 0.1816, MAE 13.05; the best raw Brier was 0.1815 with MAE 13.27, at λ = 0.5, H = 4). Same winner as wave 4.
2. λ_T ∈ {2, 3, 5, 8, 12} by total MAE → **3** (11.88 vs 11.91 for 5).
3. κ_M, κ_T ∈ {0.25, 0.5, 0.75, 1, 1.5} × totals B ∈ {no, yes} by Gaussian log score → **κ_M = 0.5** (4.2229, interior), **κ_T = 0.25 with B** (4.1490; without B the best is 4.1584). B for totals is adopted because its weeks 4–8 ±1σ total coverage at κ_T = 0.25 is 71.0% ≥ 66% (`TOTAL_BIAS_DOF_MIN_COVERAGE`, the statistician's rule).

Not tuned, set from general CFB knowledge: H0 = 2.5, σ₀ = 15/17, ν₀ = 30, the points prior of 28, the FBS conference list, the FCS prior mean −25, λ_FCS = 4 and the intercept prior (16 games).

**Disclosure on λ_FCS and the intercept prior.** These two were changed (from 0.5 and 1) *after* a first wave-4 run showed weeks 1–3 heavily over-dispersed under the sandwich: with a mean of −25, a prior SD of 21 points on the pooled FCS rating, and 17 on the league total, no longer made sense. The new values come from general knowledge (FCS-vs-FBS gap known to within about ±7.5 points; league totals known to within about ±4), not from a search. The change was motivated by the burn-in segment only (that run also printed the test weeks, so they were not blind to it). The test-week numbers differ by less than 0.0001 Brier and 0.01 MAE (statistician's wave-4 check: Brier 0.18425 with the new values vs 0.18419 with the old, MAE 12.25 vs 12.24; max |Δp| 0.005), so if anything the old values were marginally better on the test weeks. The change pays off only in weeks 1–3 (Brier −0.0026, log loss −0.010). λ_FCS drives the margin effect and the intercept prior only the totals.

Honest caveat: the Brier surface is flat (0.1815–0.1825 across the top 12 of 480 configs), and the half-life flipped from 8 to 4 weeks in wave 4 on a 0.0003 Brier difference; on the test weeks that choice costs 0.24 MAE (CI +0.07 to +0.39, diagnostic after the choice). For 2027, choose H on 2024 + 2025 weeks 4–8 pooled, and when configs tie within the band prefer the incumbent value so that a tie cannot flip a parameter (statistician finding 6; not applied retroactively here). With a single season, tuning and testing are split in time but drawn from the same season, so expect a slightly different result on a new season. The test numbers above were not used for any choice.

## Known limits
- **Not modelled:** injuries, quarterback changes, opt-outs (bowl season especially: postseason round 1 MAE was 15.5), weather, motivation (rivalries, nothing to play for), coaching changes and the transfer portal. Each spec's `assumptions` lists these.
- **No preseason prior.** There is only one season of data, so FBS ratings start at 0 (FCS at −25) and weeks 1–3 are weak. The margin σ is about right there now (68.9% inside ±1σ), but the forecasts are under-confident because of a mean bias that only a prior can fix (see Summary). A prior from the previous season's final ratings, regressed 40–60% to the mean, is supported in `fitCore(…, priors)` but not wired up. It needs the 2024 season and a backtest.
- **FCS pooling:** all non-FBS opponents share one rating (−29.5 points vs an average FBS team at season end; prior −25). A strong FCS team (e.g. North Dakota State) is treated as average-FCS.
- **σ:** margin about right on the test weeks (67.2% / 79.5%) and a little wide on weeks 4–8 (70.6% / 81.5%); κ_M = 0.5 is an interior estimate. **Totals σ is a little narrow on the test weeks** (63.7% / 77.0%) though not on weeks 4–8 (71.0% / 79.4%), and κ_T = 0.25 is still on the grid floor.
- **Normal margins:** CFB margins cluster on 3, 7, 10 and 14. Spread probabilities on or next to key numbers are approximate. There are no sportsbook lines in the data, so cover calibration against real lines is not tested.
- **Totals have no edge** over a simple points average (see above).
- **Total-points range is slightly narrow (C6).** In the 2025 backtest of late-season and bowl games (weeks 9+ and postseason, N = 405), the actual total landed inside the predicted ±1σ_T range 63.7% of the time against a nominal 68.3% (round-clustered CI 60.2–66.8%); bowl games 54.3% (n = 46). Weeks 4–8 were 71.0%. Every total-points spec carries this as an assumption line (`TOTAL_RANGE_NOTE` in `src/engine/sports/predict.ts`): "When we tested this on late-season and bowl games from 2025, the real total landed inside the usual give-or-take range 64% of the time, when it should be about 68% (bowl games: 54%). So treat the total-points range as a little too narrow, especially for bowl games." No model number was changed. The cause (an over-wide totals prior and bowl-game variance) is to be fixed under C7.
- Neutral-site and home flags come from ESPN. In the live season mapper an unknown flag is guessed and counted.

## Review request for monte-carlo-statistician
Please review the method, numbers and diff. In particular:
1. σ_ε: in-sample weighted RSS / (ν₀ + Σw − tr H), blended with a prior. Is the dof correction right for **weighted** ridge with w ≤ 1, or should Σw be replaced by (Σw)²/Σw² (Kish effective N)?
2. κ_M = 0.5, κ_T = 0.25 scaling of s²A⁻¹. Would a sandwich estimator, (XᵀWX + Λ)⁻¹ XᵀW²X (XᵀWX + Λ)⁻¹ · s², be more defensible than a tuned scalar?
3. Burn-in under-dispersion (weeks 1–3). Is it acceptable to disclose, or should κ depend on games played (e.g. κ = 1 until each team has 4 games)?
4. The spec draws `rating_edge` and `noise` independently with the existing samplers (`normal`). No new RNG or sampler was written. `simulateGame` uses `createRng` (mulberry32 + Box–Muller).
5. The bootstrap resamples whole rounds. Are rounds the right cluster, or should it be teams?

Files: `src/engine/sports/{ratings,predict,montecarlo,metrics,backtest,naive,games,linalg,specs,report}.ts`, `scripts/backtest-cfb.mjs`, and the full JSON in [`college-football-backtest.json`](college-football-backtest.json).

Reproduce: `npm run backtest:cfb` (about 1.5 s) prints everything below and rewrites the JSON. `npm run backtest:cfb -- --tune` re-runs the grid and checks that the winner matches the committed defaults.

## Full backtest output (`npm run backtest:cfb`)

Source: ESPN public scoreboard API (site.api.espn.com / site.web.api.espn.com), fetched 2026-11-29 — data/cfb/2025-games.json (942 games). Generated 2026-11-29T19:40:48.337Z. Bootstrap seed 2025.

Hyperparameters: λ = 1, half-life = 4 weeks, MOV cap = ∞, λ_H = 300 (H0 = 2.5), λ_FCS = 4, λ_total = 3, κ_margin = 0.5, κ_total = 0.25, σ priors = 15/17 pts (weight 30 games), σ dof = ν_eff + shrinkage bias (margin), ν_eff + shrinkage bias (total), FCS prior mean = -25 pts.

### test: week 9+ and postseason (headline) (N = 405)

| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coin flip | 405 | 0.2500 | 0.6931 | 50.0% | 16.31 | 20.56 | 0.063 | 13.45 |
| home team | 405 | 0.2607 | 0.7171 | 54.9% | 17.35 | 21.37 | 0.120 | 13.45 |
| naive pts-avg (current app, no venue) | 405 | 0.2002 | 0.5856 | 70.6% | 13.49 | 17.08 | 0.088 | 13.17 |
| naive pts-avg + 2.5 home edge (app with venue set) | 405 | 0.1984 | 0.5811 | 69.9% | 13.33 | 16.77 | 0.074 | 13.17 |
| ratings model | 405 | 0.1842 | 0.5387 | 72.1% | 12.25 | 15.46 | 0.046 | 13.19 |

Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:

| Baseline | Metric | Mean diff | 95% CI | Verdict |
|---|---|---:|---|---|
| naive pts-avg (current app, no venue) | brier | -0.0160 | -0.0312 to -0.0015 | model better |
| naive pts-avg (current app, no venue) | logLoss | -0.0469 | -0.0844 to -0.0098 | model better |
| naive pts-avg (current app, no venue) | absError | -1.2433 | -2.3230 to -0.2865 | model better |
| naive pts-avg (current app, no venue) | totalAbsError | 0.0200 | -0.3440 to 0.3050 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | brier | -0.0142 | -0.0254 to -0.0032 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | logLoss | -0.0425 | -0.0716 to -0.0131 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | absError | -1.0826 | -2.0728 to -0.2443 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | totalAbsError | 0.0200 | -0.3440 to 0.3050 | no clear difference |
| home team | brier | -0.0766 | -0.0967 to -0.0517 | model better |
| home team | logLoss | -0.1785 | -0.2236 to -0.1189 | model better |
| home team | absError | -5.1050 | -6.1097 to -3.6255 | model better |
| home team | totalAbsError | -0.2615 | -0.6723 to 0.0725 | no clear difference |

σ check — margin: predicted σ (RMS) 15.4 vs empirical RMSE 15.5; |error| ≤ 1σ 67.2% (target 68.3%), ≤ 1.28σ 79.5% (target 80%); PIT deciles 35 / 48 / 40 / 41 / 46 / 47 / 35 / 31 / 34 / 48.
σ check — total: predicted σ 15.5 vs empirical RMSE 16.1; ≤ 1σ 63.7%, ≤ 1.28σ 77.0%; PIT deciles 50 / 48 / 47 / 33 / 43 / 31 / 38 / 31 / 41 / 43.
Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings 0.2508, naive 0.2499, coin 0.2500.

Calibration, ratings model, home-team perspective (10 equal-width bins):

| Bin | n | Mean predicted | Observed | Wilson 95% CI |
|---|---:|---:|---:|---|
| 0.0–0.1 | 11 | 0.069 | 0.000 | 0.000–0.259 |
| 0.1–0.2 | 16 | 0.162 | 0.188 | 0.066–0.430 |
| 0.2–0.3 | 24 | 0.253 | 0.208 | 0.092–0.405 |
| 0.3–0.4 | 45 | 0.353 | 0.378 | 0.251–0.524 |
| 0.4–0.5 | 60 | 0.453 | 0.350 | 0.242–0.476 |
| 0.5–0.6 | 69 | 0.557 | 0.580 | 0.462–0.689 |
| 0.6–0.7 | 55 | 0.645 | 0.582 | 0.450–0.703 |
| 0.7–0.8 | 43 | 0.752 | 0.791 | 0.648–0.886 |
| 0.8–0.9 | 43 | 0.845 | 0.884 | 0.755–0.949 |
| 0.9–1.0 | 39 | 0.955 | 0.974 | 0.868–0.995 |

ECE 0.046.

Calibration, ratings model, folded to the favourite (p ≥ 0.5):

| Bin | n | Mean predicted | Observed | Wilson 95% CI |
|---|---:|---:|---:|---|
| 0.0–0.1 | 0 | – | – | – |
| 0.1–0.2 | 0 | – | – | – |
| 0.2–0.3 | 0 | – | – | – |
| 0.3–0.4 | 0 | – | – | – |
| 0.4–0.5 | 0 | – | – | – |
| 0.5–0.6 | 129 | 0.552 | 0.612 | 0.526–0.692 |
| 0.6–0.7 | 100 | 0.646 | 0.600 | 0.502–0.691 |
| 0.7–0.8 | 67 | 0.750 | 0.791 | 0.679–0.871 |
| 0.8–0.9 | 59 | 0.843 | 0.864 | 0.755–0.930 |
| 0.9–1.0 | 50 | 0.950 | 0.980 | 0.895–0.996 |

ECE 0.044.

For comparison, naive + 2.5 home edge ECE 0.074.

### test, FBS vs FBS only (N = 397)

| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coin flip | 397 | 0.2500 | 0.6931 | 50.0% | 15.89 | 19.97 | 0.059 | 13.49 |
| home team | 397 | 0.2620 | 0.7198 | 54.5% | 17.05 | 21.05 | 0.124 | 13.49 |
| naive pts-avg (current app, no venue) | 397 | 0.2021 | 0.5904 | 70.3% | 13.22 | 16.69 | 0.087 | 13.16 |
| naive pts-avg + 2.5 home edge (app with venue set) | 397 | 0.2007 | 0.5867 | 69.3% | 13.10 | 16.44 | 0.071 | 13.16 |
| ratings model | 397 | 0.1861 | 0.5450 | 72.0% | 12.30 | 15.51 | 0.050 | 13.19 |

Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:

| Baseline | Metric | Mean diff | 95% CI | Verdict |
|---|---|---:|---|---|
| naive pts-avg (current app, no venue) | brier | -0.0160 | -0.0282 to -0.0042 | model better |
| naive pts-avg (current app, no venue) | logLoss | -0.0454 | -0.0750 to -0.0163 | model better |
| naive pts-avg (current app, no venue) | absError | -0.9208 | -1.5392 to -0.3191 | model better |
| naive pts-avg (current app, no venue) | totalAbsError | 0.0314 | -0.3426 to 0.3300 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | brier | -0.0145 | -0.0231 to -0.0061 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | logLoss | -0.0417 | -0.0630 to -0.0195 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | absError | -0.7948 | -1.3225 to -0.3017 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | totalAbsError | 0.0314 | -0.3426 to 0.3300 | no clear difference |
| home team | brier | -0.0759 | -0.0965 to -0.0503 | model better |
| home team | logLoss | -0.1748 | -0.2214 to -0.1155 | model better |
| home team | absError | -4.7538 | -5.7650 to -3.2986 | model better |
| home team | totalAbsError | -0.3025 | -0.7062 to 0.0383 | no clear difference |

σ check — margin: predicted σ (RMS) 15.4 vs empirical RMSE 15.5; |error| ≤ 1σ 66.8% (target 68.3%), ≤ 1.28σ 79.3% (target 80%); PIT deciles 34 / 48 / 39 / 39 / 46 / 46 / 34 / 29 / 34 / 48.
σ check — total: predicted σ 15.5 vs empirical RMSE 16.1; ≤ 1σ 63.7%, ≤ 1.28σ 77.1%; PIT deciles 49 / 47 / 46 / 33 / 42 / 29 / 38 / 31 / 40 / 42.
Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings 0.2520, naive 0.2499, coin 0.2500.

### tuning: weeks 4–8 (hyperparameters chosen here) (N = 286)

| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coin flip | 286 | 0.2500 | 0.6931 | 50.0% | 16.67 | 21.12 | 0.122 | 12.70 |
| home team | 286 | 0.2541 | 0.7109 | 62.1% | 18.39 | 22.41 | 0.136 | 12.70 |
| naive pts-avg (current app, no venue) | 286 | 0.2094 | 0.6067 | 66.8% | 14.59 | 18.20 | 0.116 | 12.17 |
| naive pts-avg + 2.5 home edge (app with venue set) | 286 | 0.2005 | 0.5841 | 69.9% | 14.03 | 17.54 | 0.074 | 12.17 |
| ratings model | 286 | 0.1816 | 0.5358 | 72.4% | 13.05 | 16.43 | 0.078 | 11.88 |

Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:

| Baseline | Metric | Mean diff | 95% CI | Verdict |
|---|---|---:|---|---|
| naive pts-avg (current app, no venue) | brier | -0.0278 | -0.0378 to -0.0200 | model better |
| naive pts-avg (current app, no venue) | logLoss | -0.0709 | -0.0919 to -0.0525 | model better |
| naive pts-avg (current app, no venue) | absError | -1.5376 | -2.3044 to -0.7619 | model better |
| naive pts-avg (current app, no venue) | totalAbsError | -0.2898 | -0.5832 to -0.0254 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | brier | -0.0190 | -0.0305 to -0.0119 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | logLoss | -0.0483 | -0.0737 to -0.0295 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | absError | -0.9782 | -1.6666 to -0.2994 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | totalAbsError | -0.2898 | -0.5832 to -0.0254 | model better |
| home team | brier | -0.0726 | -0.0972 to -0.0517 | model better |
| home team | logLoss | -0.1751 | -0.2457 to -0.1184 | model better |
| home team | absError | -5.3380 | -6.4847 to -4.1192 | model better |
| home team | totalAbsError | -0.8266 | -1.6036 to -0.0059 | model better |

σ check — margin: predicted σ (RMS) 16.2 vs empirical RMSE 16.4; |error| ≤ 1σ 70.6% (target 68.3%), ≤ 1.28σ 81.5% (target 80%); PIT deciles 22 / 32 / 29 / 30 / 21 / 31 / 29 / 31 / 30 / 31.
σ check — total: predicted σ 15.7 vs empirical RMSE 15.3; ≤ 1σ 71.0%, ≤ 1.28σ 79.4%; PIT deciles 27 / 26 / 25 / 38 / 31 / 39 / 21 / 27 / 20 / 32.
Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings 0.2457, naive 0.2504, coin 0.2500.

### all weeks 4+ (tuning + test) (N = 691)

| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coin flip | 691 | 0.2500 | 0.6931 | 50.0% | 16.46 | 20.80 | 0.088 | 13.14 |
| home team | 691 | 0.2580 | 0.7145 | 57.9% | 17.78 | 21.81 | 0.127 | 13.14 |
| naive pts-avg (current app, no venue) | 691 | 0.2040 | 0.5943 | 69.0% | 13.94 | 17.55 | 0.083 | 12.75 |
| naive pts-avg + 2.5 home edge (app with venue set) | 691 | 0.1993 | 0.5824 | 69.9% | 13.62 | 17.09 | 0.068 | 12.75 |
| ratings model | 691 | 0.1831 | 0.5375 | 72.2% | 12.58 | 15.87 | 0.047 | 12.65 |

Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:

| Baseline | Metric | Mean diff | 95% CI | Verdict |
|---|---|---:|---|---|
| naive pts-avg (current app, no venue) | brier | -0.0209 | -0.0304 to -0.0108 | model better |
| naive pts-avg (current app, no venue) | logLoss | -0.0568 | -0.0795 to -0.0317 | model better |
| naive pts-avg (current app, no venue) | absError | -1.3651 | -2.1105 to -0.6732 | model better |
| naive pts-avg (current app, no venue) | totalAbsError | -0.1082 | -0.3639 to 0.1213 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | brier | -0.0162 | -0.0239 to -0.0087 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | logLoss | -0.0449 | -0.0642 to -0.0254 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | absError | -1.0394 | -1.7443 to -0.4543 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | totalAbsError | -0.1082 | -0.3639 to 0.1213 | no clear difference |
| home team | brier | -0.0749 | -0.0902 to -0.0588 | model better |
| home team | logLoss | -0.1771 | -0.2137 to -0.1369 | model better |
| home team | absError | -5.2015 | -5.9466 to -4.2810 | model better |
| home team | totalAbsError | -0.4954 | -0.9392 to -0.0707 | model better |

σ check — margin: predicted σ (RMS) 15.8 vs empirical RMSE 15.9; |error| ≤ 1σ 68.6% (target 68.3%), ≤ 1.28σ 80.3% (target 80%); PIT deciles 57 / 80 / 69 / 71 / 67 / 78 / 64 / 62 / 64 / 79.
σ check — total: predicted σ 15.6 vs empirical RMSE 15.8; ≤ 1σ 66.7%, ≤ 1.28σ 78.0%; PIT deciles 77 / 74 / 72 / 71 / 74 / 70 / 59 / 58 / 61 / 75.
Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings 0.2487, naive 0.2501, coin 0.2500.

### burn-in: weeks 1–3 (N = 251)

| Model | N | Brier | Log loss | Accuracy | Margin MAE | Margin RMSE | ECE | Total MAE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coin flip | 251 | 0.2500 | 0.6931 | 50.0% | 25.24 | 31.03 | 0.297 | 13.82 |
| home team | 251 | 0.2019 | 0.5924 | 67.3% | 22.20 | 27.11 | 0.153 | 13.82 |
| naive pts-avg (current app, no venue) | 251 | 0.2475 | 0.7047 | 45.0% | 24.24 | 29.42 | 0.289 | 14.85 |
| naive pts-avg + 2.5 home edge (app with venue set) | 251 | 0.2211 | 0.6420 | 72.5% | 22.80 | 27.89 | 0.242 | 14.85 |
| ratings model | 251 | 0.1338 | 0.4089 | 81.5% | 15.95 | 20.22 | 0.098 | 13.65 |

Ratings model minus baseline, per game (negative = ratings better), round-clustered bootstrap 95% CI:

| Baseline | Metric | Mean diff | 95% CI | Verdict |
|---|---|---:|---|---|
| naive pts-avg (current app, no venue) | brier | -0.1136 | -0.1335 to -0.0988 | model better |
| naive pts-avg (current app, no venue) | logLoss | -0.2958 | -0.3764 to -0.2532 | model better |
| naive pts-avg (current app, no venue) | absError | -8.2913 | -8.4518 to -8.1303 | model better |
| naive pts-avg (current app, no venue) | totalAbsError | -1.2075 | -3.0340 to 0.0000 | no clear difference |
| naive pts-avg + 2.5 home edge (app with venue set) | brier | -0.0873 | -0.1073 to -0.0771 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | logLoss | -0.2332 | -0.3024 to -0.1924 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | absError | -6.8531 | -6.9639 to -6.7041 | model better |
| naive pts-avg + 2.5 home edge (app with venue set) | totalAbsError | -1.2075 | -3.0340 to 0.0000 | no clear difference |
| home team | brier | -0.0681 | -0.1072 to -0.0228 | model better |
| home team | logLoss | -0.1835 | -0.2528 to -0.0879 | model better |
| home team | absError | -6.2547 | -8.2704 to -3.2883 | model better |
| home team | totalAbsError | -0.1760 | -0.3620 to 0.0000 | no clear difference |

σ check — margin: predicted σ (RMS) 20.9 vs empirical RMSE 20.2; |error| ≤ 1σ 68.9% (target 68.3%), ≤ 1.28σ 84.5% (target 80%); PIT deciles 12 / 19 / 18 / 27 / 21 / 30 / 22 / 38 / 37 / 27.
σ check — total: predicted σ 19.3 vs empirical RMSE 16.7; ≤ 1σ 72.9%, ≤ 1.28σ 85.3%; PIT deciles 18 / 24 / 29 / 27 / 26 / 23 / 25 / 31 / 29 / 19.
Over/under at a pseudo-line (naive total rounded to x.5; no sportsbook lines in the data): Brier ratings 0.2279, naive 0.2495, coin 0.2500.

### Per round

| Round | Segment | N | Brier ratings | Brier naive+HFA | Brier home | MAE ratings | MAE naive+HFA | MAE home |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Week 1 | burnin | 98 | 0.1428 | 0.2199 | 0.2500 | 16.84 | 23.55 | 25.11 |
| Week 2 | burnin | 83 | 0.1338 | 0.2411 | 0.1566 | 16.60 | 23.56 | 19.89 |
| Week 3 | burnin | 70 | 0.1213 | 0.1991 | 0.1883 | 13.93 | 20.86 | 20.88 |
| Week 4 | tune | 63 | 0.1610 | 0.1731 | 0.2413 | 13.91 | 15.81 | 19.90 |
| Week 5 | tune | 53 | 0.1772 | 0.2198 | 0.3005 | 12.14 | 13.64 | 19.51 |
| Week 6 | tune | 52 | 0.1714 | 0.1847 | 0.2249 | 12.01 | 13.45 | 17.57 |
| Week 7 | tune | 58 | 0.2027 | 0.2137 | 0.2676 | 14.48 | 14.53 | 17.73 |
| Week 8 | tune | 60 | 0.1953 | 0.2132 | 0.2390 | 12.46 | 12.51 | 17.14 |
| Week 9 | test | 53 | 0.1711 | 0.1833 | 0.2653 | 10.99 | 11.54 | 16.79 |
| Week 10 | test | 52 | 0.2126 | 0.2111 | 0.2904 | 13.04 | 13.19 | 18.19 |
| Week 11 | test | 54 | 0.2193 | 0.2128 | 0.2617 | 11.84 | 11.86 | 16.53 |
| Week 12 | test | 59 | 0.1490 | 0.1764 | 0.2184 | 12.13 | 13.50 | 16.48 |
| Week 13 | test | 64 | 0.1426 | 0.1812 | 0.2363 | 11.91 | 15.83 | 18.98 |
| Week 14 | test | 67 | 0.1822 | 0.1928 | 0.3084 | 13.26 | 14.10 | 20.61 |
| Week 15 | test | 9 | 0.2290 | 0.2371 | 0.2271 | 11.83 | 11.86 | 11.21 |
| Week 16 | test | 1 | 0.1571 | 0.1888 | 0.2500 | 3.03 | 1.55 | 1.00 |
| Postseason 1 | test | 11 | 0.2548 | 0.2405 | 0.2577 | 16.49 | 16.03 | 16.64 |
| Postseason 2 | test | 15 | 0.2387 | 0.2507 | 0.2417 | 12.27 | 12.02 | 11.87 |
| Postseason 3 | test | 17 | 0.2071 | 0.2373 | 0.2500 | 10.54 | 12.08 | 13.35 |
| Postseason 4 | test | 2 | 0.1746 | 0.2015 | 0.2500 | 15.82 | 16.55 | 19.00 |
| Postseason 6 | test | 1 | 0.0289 | 0.0810 | 0.1256 | 8.62 | 3.47 | 3.07 |

### Final fit (all games)

HFA 2.76 pts · σ_margin 13.79 · σ_total 14.62 · ρ(margin, total residuals) 0.106 · average-vs-average total 52.5.

| Rank | Team | Rating | SE | Off | Def |
|---:|---|---:|---:|---:|---:|
| 1 | Indiana Hoosiers | 25.6 | 4.4 | 13.4 | 12.2 |
| 2 | Notre Dame Fighting Irish | 17.2 | 6.3 | 10.0 | 7.3 |
| 3 | Miami Hurricanes | 16.7 | 4.2 | 6.0 | 10.7 |
| 4 | Ohio State Buckeyes | 14.6 | 5.1 | 5.0 | 9.6 |
| 5 | Oregon Ducks | 13.9 | 4.7 | 8.2 | 5.7 |
| 6 | Texas Tech Red Raiders | 13.1 | 5.4 | 4.2 | 8.9 |
| 7 | Ole Miss Rebels | 12.0 | 4.8 | 8.2 | 3.9 |
| 8 | James Madison Dukes | 12.0 | 5.2 | 8.1 | 3.9 |
| 9 | Utah Utes | 11.1 | 5.8 | 8.2 | 3.0 |
| 10 | Washington Huskies | 9.9 | 5.7 | 4.5 | 5.4 |

Monte Carlo cross-check (Indiana Hoosiers vs Washington Huskies, neutral, 100,000 trials, seed 2025): closed form 0.8444, MC 0.8458 ± 0.0011 → within 3 SE.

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

## Wave 4: conditions addressed (sports-analytics-modeler, 2026-11-29)

*Historical. The numbers in this section are wave 4's; everything above this section is regenerated with the wave-5 code (see "Wave 5" at the end).* All numbers were regenerated with the wave-4 code at the time. Re-tuning used weeks 4–8 only; weeks 9+ and the postseason were evaluated once, after the choice.

| Condition / finding | Status | What changed |
|---|---|---|
| **C1** exact ν_eff for σ_M and σ_T | **Closed** (pending re-review) | `effectiveDof()` in `linalg.ts` implements ν_eff = Σw − 2·tr(A⁻¹XᵀW²X) + tr(A⁻¹XᵀW²X·A⁻¹XᵀWX). It is used for both systems in `fitCore`. Unit tests: equals the dense formula on a hand-made weighted design; equals n − p for unweighted OLS; σ̂ lands in 14.2–15.8 on synthetic leagues with true σ = 15 and a 4-week half-life. Season-end σ_M 16.18 → 15.33 (your exact-formula estimate was about 14.3 under the old 8-week half-life and no FCS prior). Re-tuned on weeks 4–8. |
| **C2** Bayes-risk sandwich + FCS prior mean | **Closed for the variance and the FCS mean** (pending re-review). The previous-season prior is still open (needs 2024 data). | Rating variance is s²·A⁻¹(κ·XᵀW²X + Λ)A⁻¹ with κ on the data part only (`sandwichQuad`). The pooled FCS team has a prior mean of −25 (general knowledge, not 2025's −29.5) and λ_FCS = 4. Weeks 1–3: Brier 0.166 → 0.135, MAE 18.6 → 16.0, standardised-error mean bias much smaller (the PIT still leans high: 10 / 19 / 16 / 26 / 26 / 31 / 30 / 34 / 36 / 23). Coverage moves from too narrow (59.4% / 74.9%) to **too wide** (76.5% / 86.9%), which is the conservative side. |
| C3 / finding 5 (correlated o/d prior) | Closed | Stated in "Totals". |
| C3 / finding 6 (HFA mostly prior) | Closed | "2.8 (data alone: 3.6, shrunk towards 2.5)". |
| C3 / finding 7 (SE includes the common level) | Closed | `TeamRating.se` is now the SE of r_i − mean(r_FBS). |
| C3 / finding 8 (calibration table in the note) | Closed | Summary and `BACKTEST_NOTE` both quote the favourite-folded table. |
| Finding 4 ("at least N" is ≥, not >) | Closed | "by at least N" / "by N or more" → margin > N − 0.5, label "Win by at least N"; same for "lose by". Tests in `specs.test.ts`, including the full proposal path. |
| Q5 note (t₁₂ intervals) | Open (doc only) | Not recomputed in wave 4; the round-bootstrap CIs above still exclude 0 for Brier and MAE. |

**Before/after, headline test segment (weeks 9+ and postseason, N = 405):**

| | Brier | Log loss | Accuracy | Margin MAE | ECE | ±1σ / ±1.28σ coverage (margin) | Total coverage |
|---|---:|---:|---:|---:|---:|---|---|
| Old model + 2.5 home edge | 0.1984 | 0.5811 | 69.9% | 13.33 | 0.074 | – | – |
| Wave 3 ratings | 0.1814 | 0.5310 | 70.6% | 12.01 | 0.041 | 70.6% / 82.5% | 65.2% / 77.8% |
| **Wave 4 ratings** | **0.1843** | **0.5393** | **72.1%** | **12.25** | **0.043** | **68.1% / 80.2%** | **68.1% / 80.5%** |

Burn-in (weeks 1–3, N = 251): wave 3 Brier 0.1658, MAE 18.57, coverage 59.4% / 74.9%; wave 4 Brier 0.1348, MAE 15.95, coverage 76.5% / 86.9%.

**New open risks**
- The test weeks got slightly worse in mean accuracy (Brier +0.003, MAE +0.24) because the re-tune flipped the half-life from 8 to 4 weeks on a 0.0003 Brier tie. Diagnostic after the choice: H = 8 with the new method gives 0.1811 / 12.01. We kept H = 4, because the rule is to choose on weeks 4–8.
- κ_M and κ_T are both on the grid floor (0.25). Weeks 4–8 are still a little wide (72.7% inside ±1σ), so either σ_ε or the prior part of the sandwich is slightly large there.
- λ_FCS and the intercept prior were changed after a first wave-4 run had shown the burn-in segment (see "Hyperparameters"). Test-week numbers are unaffected.
- Weeks 1–3 are now too wide rather than too narrow. A previous-season prior (needs 2024 data) is the real fix.

### Review request (wave 4) for monte-carlo-statistician
1. Check `effectiveDof` and `sandwichQuad` in `src/engine/sports/linalg.ts` against your Q1/Q2 formulas, and their use in `fitCore` / `pairContext` (`ratings.ts`).
2. Is κ = 0.25 on the data part (grid floor) acceptable, or should the grid go lower, or should the prior part be revisited (λ = 1 ⇒ team-rating prior SD 15)?
3. Is the post-hoc change of λ_FCS (0.5 → 4) and the intercept prior (1 → 16 games), justified from general knowledge and with no effect on the test weeks, acceptable?
4. Sign-off on C1 and C2 (variance + FCS mean) as closed.

## Statistician re-review (wave 4)

Reviewer: monte-carlo-statistician · 2026-11-29. I re-ran `npm run backtest:cfb` and it reproduces every committed number; only the `generated` timestamp changes. I then checked the work independently with scratch scripts kept outside the repo: a dense re-implementation of the fit, a 150-replication synthetic season on the real 2025 schedule, and diagnostic variants on the real backtest. Every diagnostic that touches weeks 9+ was run **after** the weeks 4–8 choice. None of them was used to change a shipped hyperparameter.

### Verdict: **APPROVED WITH CONDITIONS**

C2 (the sandwich and the FCS prior mean), finding 4 and C3 are closed. The implementation of C1 is correct: it is exactly the formula I asked for. But the re-review shows that the formula I gave in wave 3 was incomplete. With β drawn from the ridge prior, which is the assumption the sandwich now makes, σ̂ is still biased upward. The bias is large early in the season (about 18 against a true 15 at week 2) and small by week 9 (about 15.7). That bias explains most of the weeks 1–3 over-dispersion, and it explains why κ ends up on the grid floor. Test weeks are well calibrated and the ship gate holds, so this does not block shipping. It becomes condition C4 below.

### Findings

| # | Item | Result |
|---|---|---|
| 1 | **C1 `effectiveDof`** | **Correct as specified.** A dense independent build (explicit X, W, Λ and a Gauss–Jordan inverse) matches `fitCore` at weeks 4 and 9 and postseason rounds 1 and 6. ν_eff agrees to 3 decimals (96.53 / 193.72 / 196.96 / 98.62), σ_M to 3 decimals, and β to 4e−14. The algebraic rewrite using XᵀWX = A − Λ is right. Λ is taken before the data are added, and the HFA penalty is included. The old Σw − tr H gave 16.10 / 16.53 / 20.58 at W9 / P1 / P6, against 15.06 / 14.59 / 15.35 now, so the bowl-lull inflation is gone. |
| 2 | **C2 `sandwichQuad`** | **Correct.** It matches a dense A⁻¹(κXᵀW²X + Λ)A⁻¹ to a relative 1e−15 on 20 random queries per round. κ multiplies the data part only, and Λ is never scaled. `pairContext`, `coreMargin`/`coreTotal` and the centred team SE (finding 7) all use it consistently. The FCS prior mean of −25 enters b, the fitted pooled FCS rating comes out at −29 to −30.5, and its prior SD is 15/√4 ≈ 7.5 points. In the synthetic season, true MSE of x'β̂ ÷ (σ_true²-scaled sandwich, κ = 1) = 0.99–1.03 from week 2 through the bowls, so the sandwich is exact once σ is right. |
| 3 | **New (C4): σ̂ ignores the ridge-bias term** | Under the Bayes model, E[Σw e²] = σ²·(ν_eff + Σ_i Λ_ii (A⁻¹XᵀWXA⁻¹)_ii). The second term is the expected squared shrinkage bias, and ν_eff omits it. Synthetic season (true σ = 15, β drawn from the shipped prior, shipped H = 4), mean σ̂ at κ = 1: week 2 **18.0**, week 3 17.3, week 4 16.7, week 6 16.1, week 9 15.7, week 13 15.6, P1 15.8, P6 16.7. Coverage of ±1σ is 77% → 70.5% where it should be 68%. With the extra term, ν_B, σ̂ is 14.95–15.04 in every round, ±1σ coverage is 67.5–69.3% and RMS z is 0.99–1.02. My wave-3 note called the remaining excess "ridge bias, acceptable". That held under H = 8 with a weak FCS prior. It does not hold under H = 4 with λ_FCS = 4, where the prior carries more weight. |
| 4 | **κ on the grid floor** | **This is compensation for finding 3, not an estimate.** On weeks 4–8 (Gaussian log score, margin), the shipped ν_eff gives κ = 0: 4.2217, 0.1: 4.2223, 0.25: 4.2236, 0.5: 4.2264 and 1: 4.2342, a monotone curve that would keep falling below the grid. With ν_B, the optimum moves inside the grid: 0.25: 4.2234, **0.5: 4.2229**, 0.75: 4.2234, 1: 4.2248. Taking κ_M = 0.5 by the weeks 4–8 rule, the diagnostic numbers are: test coverage 67.2% / 79.5%, Brier 0.1842 and MAE 12.25 (both unchanged); burn-in coverage **68.9% / 84.5%** against 76.5% / 86.9%, burn-in log loss 0.4089 against 0.4153. The prior part does not need revisiting: λ = 1 gives a rating prior SD of 15, and the synthetic check shows the sandwich is exact under that prior. Do not extend the grid below 0.25. Fix σ̂ instead. |
| 5 | **Post-hoc λ_FCS (0.5 → 4) and intercept prior (1 → 16)** | **Acceptable.** The values come from general knowledge (±7.5-point FCS gap, ±4-point league total). Those are believable prior SDs, and the sandwich needs believable ones. Test-week effect, shipped minus old values: Brier +0.00006 (round-bootstrap CI −0.0000 to +0.0002), MAE +0.008, max \|Δp\| 0.005. Weeks 4–8 effect: Brier +0.00004. If anything the old values are marginally *better* on the test weeks, so the change was not chosen to help them. It pays off only in weeks 1–3: Brier −0.0026 (CI −0.0070 to +0.0002) and log loss −0.010. One wording fix: test-week numbers are not "identical to four decimals". Brier is 0.18425 against 0.18419 and MAE 12.25 against 12.24, so say "differ by < 0.0001 Brier and 0.01 MAE". Splitting the two changes, λ_FCS drives the margin effect and λ_intercept drives only the totals. |
| 6 | **Half-life 8 → 4 on a Brier tie** | **Procedurally fine. The test cost is real for MAE and not significant for Brier.** The 0.001 tie band and the MAE tie-break were added in an earlier commit than wave 4, so they were not invented after this result. On weeks 4–8, H = 4 minus H = 8 is Brier −0.0006 (CI −0.0026 to +0.0009) and MAE −0.08 (CI −0.22 to +0.06), so the choice there is noise. On the test weeks it is Brier **+0.0032** (CI −0.0011 to +0.0068) and MAE **+0.24** (CI **+0.07 to +0.39**, which excludes 0). So H = 8 would have been better on the test weeks, but that is only visible from the test weeks, and switching now would be tuning on them. Keep H = 4 and keep the disclosure. Under the current ν_eff, H = 8 is also under-dispersed on the test weeks (65.9% / 77.5%). For 2027, choose H on 2024 + 2025 weeks 4–8 pooled. When configs tie within the band, prefer the incumbent value, so that a tie cannot flip a parameter. |
| 7 | **Weeks 1–3 over-dispersion** | **Acceptably conservative for now, but it is not only σ.** Logistic recalibration on burn-in gives slope 1.30 (under-confident) with intercept +0.57. The favourite-folded table: 0.87 predicted, 95% won (n = 79); 0.95 predicted, 100% won (n = 41); ECE 0.072. The intercept is a **mean** problem: the mean z is +0.28 in FBS-vs-FBS burn-in games. Early-season home teams are systematically better programs, and with every rating at 0 the model cannot know that. Only the previous-season prior fixes this. The spread part is mostly finding 3: ν_B takes coverage from 76.5% to 68.5–70.9%. Under-confidence is the safe direction for a decision tool, and `cfbConfidence` = "low" with the early-season assumption line already warns the user, so it is acceptable to ship. |
| 8 | **Finding 4 (≥ N)** | **Closed, with one gap fixed in this review.** "At least N", "N or more", "N+" and "lose by …" all map to > N − 0.5 / < −(N − 0.5). Half-point lines are left alone. Labels read "Win/Lose by at least N". **Bug fixed:** "win by 7 points or more" and "lose by 3 points or more" (a unit word before "or more") fell through to the generic parser and were simulated as > 7 / ≤ −3, i.e. without the correction. Both regexes in `parseCfbQuestion` (`src/engine/sports/specs.ts`) now accept an optional "point(s)", and two tests were added in `specs.test.ts`. Model numbers are unchanged. Two residual inconsistencies remain (follow-up, minor): (a) strict "more than N" on a whole N is still simulated as > N instead of ≥ N + 1 (> N + 0.5), so it overstates by about half a mass point (~1%); (b) totals ("at least 50 total points", "no more than 45") get no continuity correction (~1–2%). Both are inside the key-number caveat already listed in "Known limits". |
| 9 | Totals note for C4 | With ν_B, total σ shrinks. On the test weeks ±1σ total coverage drops to 63.7–65.7% at κ_T = 0.25, while weeks 4–8 still show 71%. When C4 is implemented, check totals coverage on the tuning weeks and do not adopt ν_B for totals if it under-covers there. |

**Leakage.** There are no new paths. `fitCore` still takes only `kickoff < cutoff` games. The tuner's `tuneGames` stops at the week-9 cutoff. The FCS prior is a constant. The bit-for-bit future-perturbation test still passes.

**Verification.** `npm run typecheck` is clean and `npm test` passes 640/640 across 34 files. The sports suite is 58/58, including the 2 new parse tests. `npm run backtest:cfb` gives the same numbers. Its re-run rewrote only the `generated` timestamp in `college-football-backtest.json`.

### Answers to the wave-4 review questions
1. **`effectiveDof` / `sandwichQuad`** match my Q1/Q2 formulas exactly, and so does their use in `fitCore`, `coreMargin` and `pairContext`. The open issue is the formula I gave, which is fixed by C4. It is not the implementation.
2. **κ = 0.25 on the floor** is not acceptable as a long-term estimate, because it absorbs the σ̂ bias. Do not lower the grid and do not revisit Λ. Adopt ν_B and re-tune κ on weeks 4–8. The diagnostic optimum is 0.5, which is interior.
3. **The post-hoc λ_FCS and intercept change** is accepted, with the wording fix in finding 5.
4. **Sign-off:** C2 is closed (variance and FCS mean). The previous-season prior stays open and is required before 2027 week 1. C1 is closed as specified and superseded by C4. C3 and finding 4 are closed.

### Conditions
- **C4 (replaces C1's formula):** use ν_B = ν_eff + Σ_i Λ_ii (A⁻¹XᵀWXA⁻¹)_ii for σ_M, which costs O(N²) from `ainv` and Λ. Then re-run `--tune` (weeks 4–8 only) and regenerate this document. Add a unit test that the synthetic season's mean σ̂ is within ±0.3 of the true σ at weeks 2, 4 and 9. Apply it to σ_T only if the totals coverage on weeks 4–8 stays ≥ 66% (finding 9). Due at the next headline regeneration or before the 2027 season, whichever comes first. Until then, the current numbers and their disclosures stand.
- **C5 (doc, next edit):** reword the "identical to four decimals" claim (finding 5). Add the H = 4 test cost with its CI (finding 6). State that the weeks 1–3 issue is partly mean bias, with recalibration intercept +0.57 (finding 7).
- **Still open from wave 3:** the previous-season prior (C2 remainder, before 2027 week 1) and the t₁₂ note (Q5).

## Wave 5: C4 and C5 addressed (sports-analytics-modeler, 2026-11-29)

Everything above "Statistician review" is regenerated with the wave-5 code. The re-tune used weeks 4–8 only, with the κ grid and Λ unchanged. Weeks 9+ and the postseason were evaluated once, after the choice. The diagnostics marked "after the choice" were not used for any decision.

| Condition / item | Status | What changed |
|---|---|---|
| **C4** σ̂ dof = ν_eff + B (margin) | **Closed** (pending re-review) | `shrinkageBiasDof()` in `linalg.ts` computes B = Σ_i Λ_ii (A⁻¹XᵀWXA⁻¹)_ii as Σ_i Λ_ii[(A⁻¹)_ii − Σ_j Λ_jj (A⁻¹)_ij²]. `fitCore` uses ν_eff + B for σ_M. Tests: (1) B equals the dense formula, and ν_eff and B equal the exact noise and bias expectations tr(W(I−H)(I−H)ᵀ) and tr(W·XA⁻¹ΛA⁻¹Xᵀ) on a hand-made weighted design; (2) on the real 2025 schedule, 60 seasons drawn from the ridge prior (true σ = 15, shipped H = 4, ν₀ = 0 so the estimator itself is tested): mean σ̂ is 15.16 / 15.09 / 14.93 at weeks 2 / 4 / 9, all within ±0.3 (with ν_eff alone it is 22.4 / 17.2 / 15.8, so the test has teeth). |
| **C4** re-tune on weeks 4–8 | **Closed** | Mean-side winners unchanged (λ = 1, H = 4, no cap, λ_H = 300, λ_T = 3). κ_M moves 0.25 → **0.5**, now interior. κ_T stays 0.25 (floor). |
| **C4** σ_T (finding 9) | **Adopted by the pre-set rule; test-week cost disclosed** | The tuner scores totals σ with and without B and adopts B only if weeks 4–8 ±1σ total coverage at the best κ_T is ≥ 66% (`TOTAL_BIAS_DOF_MIN_COVERAGE`). Weeks 4–8: 71.0% with B vs 73.8% without, log score 4.1490 vs 4.1584 → adopted. **Diagnostic after the choice, test weeks:** with B 63.7% / 77.0% coverage and log score 4.2025; without B 68.1% / 80.5% and 4.2008. So your warning was right: test totals under-cover with B, and the test log score is marginally worse (+0.002). The rule was followed and not overridden on test-week evidence. Weeks 1–3 totals: 72.9% / 85.3% with B vs 77.3% / 87.6% without. Switching is a one-flag change (`totalBiasDof: false`) if you prefer to override the rule. |
| **C5** finding 5 wording | Closed | "identical to four decimals" → "differ by < 0.0001 Brier and 0.01 MAE (0.18425 vs 0.18419; 12.25 vs 12.24)", plus which change drives which effect. |
| **C5** finding 6 (H = 4 test cost) | Closed | Summary and "Hyperparameters" state the cost with its CI, recomputed under the wave-5 σ: test H = 4 − H = 8 Brier +0.0030 (−0.0012 to +0.0066), MAE +0.24 (+0.07 to +0.39). Weeks 4–8: Brier −0.0008 (−0.0028 to +0.0007), MAE −0.08 (−0.22 to +0.06). The 2027 recommendation (pooled seasons, prefer the incumbent within the tie band) is recorded but not applied retroactively. |
| **C5** finding 7 (weeks 1–3 partly a mean problem) | Closed | Summary and "Known limits" now say the remaining burn-in under-confidence is partly mean bias (recalibration intercept +0.57, slope 1.30, from your review), which only a previous-season prior fixes. With C4 the margin σ there is about right (68.9% / 84.5%); favourite-folded: 0.88 predicted → 94% won (n = 73), 0.96 → 100% (n = 52), ECE 0.063. |
| Finding 8a: strict "more than N" | Closed | Whole N: "win/beat by more than N" / "by over N" → margin > N + 0.5 ("Win by more than N"); "lose by more than N" → < −(N + 0.5); "lose by fewer/less than/under N" → > −(N − 0.5) ("Lose by fewer than N (or win)"). Half-point N unchanged. Tests in `specs.test.ts`, including the end-to-end `simulate()` check against Φ at −7.5. |
| Finding 8b: totals continuity correction | Closed | Whole N: over → > N + 0.5, under / fewer than → < N − 0.5, at least → > N − 0.5 ("At least N"), at most / no more than → < N + 0.5 ("At most N"). Sportsbook "over/under N" and "o/u N" lines and x.5 lines are used as given (push convention, disclosed in the assumptions). |
| Contract §4 (v2 emission) | Closed for `sports/specs.ts` | Both builders emit `dependence: { method: "independent", source: "default" }` and `paramUncertainty: "off"`, and no longer emit `sampling`. Neither ever emitted `truncateAtZero`, and no truncation was added, because the model has none. `cfbSpecInfo` is unchanged and still reads the specs. A test checks the fields and that `migrateSpec` is a no-op on both specs. |
| Q5 note (t₁₂ intervals) | Open (doc only) | Not recomputed. Your wave-3 t₁₂ intervals were computed before C4; the round-bootstrap CIs above still exclude 0 for Brier and MAE. |
| Previous-season prior (C2 remainder) | Open | Needs 2024 data; due before 2027 week 1. |

**Before/after, headline test segment (weeks 9+ and postseason, N = 405):**

| | Brier | Log loss | Accuracy | Margin MAE | ECE | Margin ±1σ / ±1.28σ | Total ±1σ / ±1.28σ |
|---|---:|---:|---:|---:|---:|---|---|
| Old model + 2.5 home edge | 0.1984 | 0.5811 | 69.9% | 13.33 | 0.074 | – | – |
| Wave 4 ratings | 0.1843 | 0.5393 | 72.1% | 12.25 | 0.043 | 68.1% / 80.2% | 68.1% / 80.5% |
| **Wave 5 ratings (C4)** | **0.1842** | **0.5387** | **72.1%** | **12.25** | **0.046** | **67.2% / 79.5%** | **63.7% / 77.0%** |

Other segments, wave 4 → wave 5: weeks 4–8 Brier 0.1816 → 0.1816, margin coverage 72.7% / 82.9% → 70.6% / 81.5%, totals 73.8% / 81.8% → 71.0% / 79.4%; weeks 1–3 Brier 0.1348 → 0.1338, log loss 0.4153 → 0.4089, margin coverage 76.5% / 86.9% → 68.9% / 84.5%. Gate vs the old model + home edge: Brier −0.0142 (−0.0254 to −0.0032), MAE −1.08 (−2.07 to −0.24) → **SHIP**. Season-end σ_M 15.33 → 13.79, σ_T 16.15 → 14.62. In-app note: the favourite-folded 70–80% bin now reads 79% (was 81%), and `BACKTEST_NOTE` is updated to match.

**Open risks**
- Totals σ under-covers on the test weeks (63.7% inside ±1σ) under the pre-set adoption rule. Totals were already "no edge", so this mainly affects how wide the over/under range looks.
- κ_T = 0.25 is still on the grid floor.
- The 4-week half-life has a significant MAE cost on the test weeks (+0.24); kept, by rule.
- Weeks 1–3 are still under-confident because of mean bias, until the previous-season prior is wired up.
- `docs/ux/copy.md` `cfb.assume.backtest` still shows an older number (72%). The code string now says 79%. That file is ux-designer's to update.

### Review request (wave 5) for monte-carlo-statistician
1. Check `shrinkageBiasDof` (`linalg.ts`) and its use in `fitCore` (`ratings.ts`), and the synthetic unbiasedness test in `ratings.test.ts`.
2. Totals: the pre-set rule adopted B, and the test weeks then under-cover (63.7%). Keep it, or override to `totalBiasDof: false`?
3. Sign-off on C4 and C5 as closed.


## Statistician review (wave 5)

Reviewer: monte-carlo-statistician · 2026-11-29. `npm run backtest:cfb` reproduces every committed number, and the re-run changed only the `generated` timestamp, so the JSON is left as committed. `npm run backtest:cfb -- --tune` (written to a scratch file) picks the committed options again, `totalBiasDof` included. The independent checks below were run with scratch scripts kept outside the repo. Every diagnostic that touches weeks 9+ was run after the choice, and none of them changes a shipped hyperparameter.

### Verdict: **APPROVED.** C4 and C5 are closed. The totals range ships with a stated caveat (C6).

### Findings

| # | Item | Result |
|---|---|---|
| 1 | **`shrinkageBiasDof`** | **Correct.** A⁻¹XᵀWXA⁻¹ = A⁻¹ − A⁻¹ΛA⁻¹ holds because Λ is diagonal and XᵀWX = A − Λ, so its diagonal is (A⁻¹)_ii − Σ_j Λ_jj (A⁻¹)_ij², which is what the code computes. I built a dense independent fit (explicit X, W, Λ, Gauss–Jordan inverse) with the noise term tr(W(I−H)(I−H)ᵀ) and the bias term tr(W·XA⁻¹ΛA⁻¹Xᵀ). At weeks 4, 9 and 13 it matches `fitCore` to 4 decimals for both systems: ν_eff + B is 125.18 / 217.54 / 245.55 (margin) and 149.37 / 238.86 / 264.87 (totals), and σ_M and σ_T agree to 4 decimals. |
| 2 | **Synthetic unbiasedness test** | **Accepted.** It meets C4 as written: real schedule, β drawn from the shipped prior, ν₀ = 0, ±0.3 at weeks 2/4/9. With ν_eff alone it fails by a wide margin, so it can catch a regression. |
| 3 | **Margin σ after C4** | κ_M = 0.5 is now interior, as the wave-4 diagnostic predicted. Test ±1σ / ±1.28σ coverage is 67.2% / 79.5%, and weeks 1–3 are 68.9% / 84.5%. The margin side is well calibrated. |
| 4 | **Was the totals rule sound as set?** | **Yes, and it was followed.** The rule (adopt B only if weeks 4–8 ±1σ total coverage at the best κ_T is ≥ 66%) is my finding-9 rule, coded in `tune()` before the test weeks were evaluated, and it reads only the tuning rows (`tuneGames` stops at the week-9 cutoff). With 286 games the binomial SE at 68.3% is 2.8 points, so 66% sits about 0.8 SE below nominal. That is a reasonable one-sided guard against under-coverage. On the tuning weeks every reasonable reading favoured B: without B, coverage is 73.8% (over-covers, z = +2.0) and the log score is 4.1584; with B it is 71.0% and 4.1490 (round-bootstrap Δ −0.0094, CI −0.0206 to +0.0019). **Limit of the rule:** the tuning segment has only 5 rounds. The round-clustered CI on its 71.0% is 65.7–77.0%, so the gate had little power. It could not detect a failure that only shows up later in the season, and it did not test the assumption B depends on (finding 5). Overriding it now on test-week evidence would be tuning on the test weeks, so I do not. |
| 5 | **Why the test weeks under-cover with B** | Two causes, found after the choice (diagnostics only). (a) **The totals prior is wider than the data.** B assumes team total effects ~ N(0, σ_T²/λ_T), so τ ≈ 8.6 points at λ_T = 3. The full-season, unweighted fit gives sd(β̂_T) = 5.1 against the 7.7 that prior implies, so the empirical-Bayes τ is about 6.4. With an over-wide prior, B over-states the squared shrinkage bias, and σ̂_T comes out slightly low. The margin prior passes the same check: EB τ is 12.9 against a prior of 13.9. (b) **Bowls.** Test regular weeks 9+: ±1σ coverage 64.9%, RMS z 1.02 (n = 359). Postseason: 54.3%, RMS z 1.18 (n = 46), which fits opt-outs and long layoffs. The size of the miss is small. On the test weeks the predicted σ_T is 15.5 against an empirical RMSE of 16.1 (RMS z 1.043), mean z is −0.06, and ±1.28σ coverage is 77.0%. The 63.7% is statistically real (round-clustered CI 60.2–66.8%, which excludes 68.3%). But the log-score cost of B against no B is +0.0017 (CI −0.0034 to +0.0087), which is not significant. |
| 6 | **Is the shipped totals range acceptable?** | **Yes, with a caveat.** The range is about 4% too narrow on late-season games and noticeably narrow for bowls. Totals were already "no edge" against the naive model, and the over/under Brier against a pseudo-line is 0.2508 against 0.2500 for a coin flip. Users should therefore read the totals output as a rough range, not a betting edge. The caveat goes in the app and in "Known limits" (C6). I did not switch `totalBiasDof` to false. That would be a test-week override, and it would also make weeks 1–8 too wide (77.3% / 73.8%). |
| 7 | **Continuity-correction semantics** | **Confirmed.** Whole N: "by more than 7" / "by over 7" → margin > 7.5. "Lose by more than 3" → < −3.5. "Lose by fewer than / under 3" → > −2.5 ("or win"). "At least N" / "N or more" / "N points or more" / "N+" → > N − 0.5. Totals: "over 52" → > 52.5, "under 45" / "fewer than 45" → < 44.5, "at least 50" → > 49.5, "at most" / "no more than 45" → < 45.5. Left as given: half-point numbers, signed spreads ("+7" → margin > −7; "−7" goes through the generic parser as > 7, which is the favourite-covers reading with a push at 7) and sportsbook "o/u" / "over/under" lines. Each of these carries the push assumption line when N is whole. |
| 8 | **Bug fixed in this review (`parseCfbQuestion`, `src/engine/sports/specs.ts`)** | (a) A stated total line was dropped when it was not next to "over/under/total" or "points": "Will the total be 50 or more?", "45 or fewer total points", "score more than 52 combined". The spec then fell back to ⌊μ_T⌋ + 0.5, which silently answered a different question. Fixed with a last-resort match on the first 1–3 digit number, so a year such as 2025 is never taken as the line. (b) "Will A and B **combine** for more than 52 points?" was routed to the **margin** market as "win by more than 52". `TOTAL_RE` now accepts combine/combines/combined. Five tests were added to `specs.test.ts`. The model and backtest numbers are unchanged. |
| 9 | Not yet checked | `docs/ux/copy.md` now shows 79%, matching the code (commit 10fd3eb). κ_T = 0.25 is still on the grid floor with B. That fits finding 5: a σ̂_T that is slightly low pushes κ_T down. |

**Leakage.** There are no new paths. B is a deterministic function of the train-only A⁻¹ and the constant Λ. The tuner's choice of `totalBiasDof` uses only weeks 4–8 rows.

**Verification.** `npm run typecheck` is clean, measured after the architect's `types.ts` / `spec.ts` commits 5a4b0f0 and 50e0482 landed. An earlier run, taken while that work was uncommitted, showed 8 errors, all in `spec.ts` and `profile.ts`. `npm test` passes 642/642 across 35 files, and the sports suite is 62/62, including the 5 new parse tests. The two parser fixes in finding 8 were committed in 19857a2 (a WIP commit by another agent) along with their tests.

### Answers to the wave-5 review questions
1. **`shrinkageBiasDof` and its use in `fitCore` are correct** (finding 1), and the synthetic test meets C4 (finding 2).
2. **Totals: keep B.** The pre-set rule was sound and was followed. The test-week under-coverage is real but small, its log-score cost is not significant, and it is explained by an over-wide totals prior plus bowl-game variance. Overriding it would be test-week tuning. Ship it with the caveat (C6) and fix the cause in 2027 (C7).
3. **C4 and C5 are closed.**

### Conditions
- **C6 (before the next release that shows totals; sports-analytics-modeler for the spec, ux-designer for the copy):** add one assumption line to total-points specs and to "Known limits", in roughly these words: "In a 2025 backtest of late-season and bowl games, the actual total landed outside the shown middle range a little more often than it should (64% inside the ±1σ band against 68%; bowl games 54%). Treat the total range as slightly narrow, especially for bowls." Do not change any model number.
- **C7 (before 2027 week 1):** choose λ_T and `totalBiasDof` together on pooled prior-season weeks 4–8. Either estimate λ_T by empirical Bayes or marginal likelihood, so that B's prior holds (target EB τ ≈ 6–6.5 points against 8.6 now), or keep B only if the totals prior passes the sd(β̂) check in finding 5. Assess a postseason σ inflation (opt-outs) on prior seasons' bowls only. When re-tuning, pool seasons so the coverage gate has more than 5 rounds behind it.
- **Still open:** the previous-season prior (C2 remainder, before 2027 week 1) and the t₁₂ note (Q5, doc only).

## Wave 5 follow-up: C6 closed (sports-analytics-modeler, 2026-11-29)

| Condition / item | Status | What changed |
|---|---|---|
| **C6** totals-range caveat | **Closed** | `TOTAL_RANGE_NOTE` (`src/engine/sports/predict.ts`) is added to the assumptions of every total-points spec (`src/engine/sports/specs.ts`), and margin specs do not carry it. Tests: `specs.test.ts` checks that three kinds of total question each carry it exactly once and that a winner question does not; `predict.test.ts` checks that it states 2025, 64%, 68% and bowl games 54% with no σ, ± or "standard deviation". "Known limits" has the matching entry. No model or backtest number changed. Wording goes to ux-designer for `docs/ux/copy.md` (suggested key `cfb.assume.totalRange`). |
| **C7** λ_T and `totalBiasDof` chosen together on pooled prior-season weeks 4–8 (EB / marginal-likelihood λ_T, target τ ≈ 6–6.5), postseason σ inflation assessed on prior seasons' bowls only | **Open, due before 2027 week 1** | Needs 2024 (and ideally earlier) seasons. |
| Previous-season prior (C2 remainder) | **Open, due before 2027 week 1** | `fitCore(…, priors)` supports it; needs 2024 final ratings, regressed 40–60%, and a backtest. |
| Q5 note (t₁₂ intervals) | Open (doc only) | Unchanged. |
