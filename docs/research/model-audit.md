# Model audit: general-purpose templates and fitting (v1 engine)

Owner: monte-carlo-statistician · Audited code: `src/engine/{propose,fit,simulate,distributions}.ts`, `src/data/profile.ts` at SPEC_VERSION 1 · Date: 2026-11-29
Out of scope: the `matchup` template (being rebuilt by sports-analytics-modeler; see `docs/research/college-football-model.md`).
Companion: the standard that fixes these findings is `docs/research/robust-modeling.md` (section numbers in the "Fix" column refer to it).

## How this was checked
- **Engine-exact runs.** Throwaway Vitest files outside the repo imported the real `parseText → profileDataset → proposeModel → simulate` pipeline and ran the four bundled sample questions, then variants (edited CSVs, edited specs). Seeds were the spec defaults (42), with 10,000 trials.
- **Counterfactuals.** These were run in NumPy (seeded, 20k–200k draws): trend models, compound lead-time demand, one-factor correlation, Gaussian-copula / Iman–Conover correlation, small-sample coverage, and AIC selection on synthetic data.
- Monte Carlo error on every probability quoted below is ≤ ±1 percentage point (pt) at 95%, unless stated.

Severity scale:
- **Critical:** the headline answer on a bundled sample is wrong by enough to change a decision.
- **High:** a material bias or false confidence that will bite on ordinary user data.
- **Medium:** wrong in identifiable cases, or a missing safeguard.
- **Low:** polish.

## Top findings (ranked)

| # | Sev | Finding | Effect (verified) |
|---|---|---|---|
| 1 | Critical | **Period projection ignores trend.** It resamples past months as if they were exchangeable (PP-1). | monthly_financials, 2026 profit forecast: the app gives a mean of **$669k** (90% interval $620k–$724k). A linear trend gives **$863k** ($804k–$922k), so the app is **22% low**. The app's forecast is also 12% *below* 2025's actual $762k, and it gives P(beat 2025) = **0.3%**. Backtest (fit 2023–24, predict 2025): the app's 90% interval was $586k–$657k and the actual was $762k. That actual lies **above all 10,000 trials** (PIT = 1.000). The trend model put it at PIT 0.52. |
| 2 | Critical | **Lead-time demand multiplies ONE daily draw by the lead time** (LT-1). | inventory_demand: sd of lead-time demand is **394 (app) vs 163** (sum of daily draws) and 204 (contiguous-day block bootstrap). P(demand > 1,200) is **16.9% vs 5.1% / 9.2%**. The 95th percentile is 1,620 vs 1,209 / 1,274, so the 95% safety stock is overstated by **≈350–410 units**. The bundled 900-unit question is near the mean and looks fine only by coincidence (38.7% vs 35.1% / 39.2%). |
| 3 | Critical | **Pipeline ignores the close-date column** even when the question names a window (WP-1). | "Close more than $400k **this quarter**" (today 2026-11-29, so Q4 ends 31 Dec): only 9 of 24 deals close in 2026-12. Their expected total is $184k and the most they can total is $390k, so P ≈ **0.2%**. The app answers **40%**, because it counts deals closing in Jan–Feb 2027. |
| 4 | Critical | **One bad cell can switch the template or silently drop data** (WP-3). | One probability typed `70` instead of `0.7` makes the column lose its probability role, and the proposer switches to *period-projection* (12 periods × resampled amounts): P(>$400k) **99.9% instead of 40%**. A blank probability on the $185k deal drops the row silently: 40% → **32%**. Three duplicated rows: 40% → **54%**. A 10× amount typo raises the sd from $153k to **$635k**. None of these raises a warning. |
| 5 | High | **No parameter uncertainty, and small-n fits are overconfident** (FIT-2, FIT-3). | Nominal 90% predictive intervals from plug-in normal fits cover **79.6% at n = 5, 84.9% at n = 10 and 87.6% at n = 20** (Student-t predictive: 90.0–90.2%). The n < 8 rule triangular(min, median, max) gives **about half the true spread**: sd = 0.49σ at n = 5 and 0.56σ at n = 7. It also says a new value can never fall outside the observed range, when the true chance is 2/(n+1): **33% at n = 5, 25% at n = 7**. In period projection, the linear-trend 90% interval for 2025 is $51k wide without parameter uncertainty and $113k wide with it. |
| 6 | High | **Inputs and rows are independent; there is no correlation or common factor** (WP-2, TP-1, UA-1). | Pipeline with a one-factor macro correlation ρ = 0.2: sd $153k → **$235k**, P5 $167k → **$95k**, P95 $657k → **$836k**. Three-point project with ρ = 0.3: sd 6.8 → **14.7 days**, P95 130.5 → **144.3 days**. The probabilities at the bundled targets barely move (40 → 39%, 55.6 → 53.9%) because both targets sit near the mean. The tails, which risk questions are about, move by 2×. |
| 7 | High | **Distribution sliders are no-ops under `bootstrapRows`, and the stated assumptions are false** (PP-2). | Doubling the revenue mean in the profit model leaves every output *bit-identical*. The assumptions still say "revenue … we used a bell curve", but the bell curve is never sampled. |
| 8 | High | **Three-point bounds are treated as hard min/max, independent and unbiased** (TP-2, TP-3). | If the optimistic/pessimistic values are really P5/P95 judgements, P(finish ≤ 120 days) falls from **55.6% to 31.7%** (mean 119 → 126 days). Read as P10/P90 it falls to **24.5%** (mean 130). Elicited ranges are usually this narrow. With ρ = 0.3 as well, P95 ≈ 182 days. |
| 9 | High | **Question period is not mapped to the data's granularity** (PP-4). | "Range of revenue **next month**" returns the sum of **12** months ($3.02M) instead of one month (≈ $310k on trend). "Next quarter" and "next year" also fall back to 12 periods, whatever the data's period length. |
| 10 | High | **Distribution choice uses a skew threshold, not goodness of fit, and two fitting implementations disagree** (FIT-1, FIT-4). | `fit.ts` is dead code: the proposer uses its own `defaultDistribution` in `propose.ts`, which has no empirical branch and uses a different skew estimator. With n = 100 lognormal(σ = 0.3) data, the heuristic picks normal **42%** of the time, where AIC is right 74% of the time. Gamma is not a candidate: gamma(k = 2) data gets a lognormal 94% of the time, which overstates P99 by **8%**. Lead time (bimodal: 113 of 120 orders take 12–16 days and 7 take 20–23) gets a lognormal that puts **11.9%** of its mass below 12 days. The data never goes below 12 days. |

---

## 1. Weighted pipeline (`weighted-pipeline`)
Model: Σ amount_i × Bernoulli(p_i) × max(0, N(1, 0.1)), with rows independent.

| ID | Sev | Flaw | Effect / evidence | Fix |
|---|---|---|---|---|
| WP-1 | Critical | `close_month` (or any date) is ignored. "This quarter / by March / in Q1" never filters deals and never models slip. | P(>$400k this quarter) is ≈ 0.2% if the window is Q4 2026, against the app's 40.2%. Even if the user meant "the whole pipeline", the app should ask or say so. | §7.1, §11 (`window` hint) |
| WP-2 | High | Deals are independent, so there is no macro or segment factor. | sd ×1.53 at ρ = 0.2 and ×1.75 at ρ = 0.3 (one-factor Gaussian latent). The P5 drops from $167k to $77k at ρ = 0.3. Independence makes the downside look far safer than it is. | §5.3 |
| WP-3 | Critical | Data hygiene. A mixed-scale probability column (one `70`) changes column roles and so the template. A missing probability drops the row with no warning. Duplicates are double-counted. Amount outliers are not flagged. | See finding #4. The probability rule "if any value > 1, divide the whole column by 100" would also turn every 0.7 into 0.007 when the role survives (for example a `pct` column name). | §2.2–2.4, critic C-03/C-04/C-05/C-06 |
| WP-4 | Medium | Probabilities are taken as recorded. Nothing calibrates them against stage history, and the only correction is a blunt multiplier. | CRM stage probabilities are commonly optimistic. With a closed-won/lost history the app could estimate a stage win rate and shrink towards it. Today it cannot even report a Brier score. | §8.3 |
| WP-5 | Low | Won-amount noise is a symmetric N(1, 0.1). The 10% is invented and is not reported as an assumption with a source. | Won deals usually close at or below their listed amount (discounting), so the noise should lean downward. The effect on the mean is small, and on the tails it is moderate. | §7.1 |

## 2. Three-point roll-up (`three-point-rollup`)
Model: Σ PERT(low, mode, high), with rows independent and tasks serial.

| ID | Sev | Flaw | Effect / evidence | Fix |
|---|---|---|---|---|
| TP-1 | High | Estimates are independent: "one task running late doesn't make another late". | ρ = 0.2 / 0.3 / 0.5: sd 6.8 → 12.6 / 14.7 / 18.2 days; P80 124.9 → 129.9 / 131.7 / 134.8. The sum of 15 independent PERTs is almost normal and very narrow (CV 5.7%). | §5.3 |
| TP-2 | High | low/high are treated as absolute bounds, so P(beyond the pessimistic estimate) = 0. | Read as P5/P95: P(≤120 d) 55.6% → 31.7%. Read as P10/P90: 24.5%. The sum of pessimistic values is 206 days, and the model's P99 is ≈ 136 days. | §7.2 (`boundsMeaning` knob) |
| TP-3 | Medium | There is no estimator bias or calibration knob. Projects systematically overrun their most-likely estimates (planning fallacy). | Not quantified: no actuals in the sample. A 10% optimism bias would move the mean from 119 to 131 days, and P(≤120) to about 5%. | §7.2, §11 (`bias` hint) |
| TP-4 | Medium | Tasks are assumed serial. The `owner` column (6 people) suggests parallel work, and there are no dependencies or critical path. | The direction is unclear. Parallel paths shorten the total, but merge bias (the max of parallel paths) lengthens it beyond the mean path. The assumption is stated, but the app never asks. | §9 critic C-17 |
| TP-5 | Low | PERT λ is fixed at 4, with no "modified PERT" option. | Minor. It is a knob if experts want fatter tails. | §10 |

## 3. Uncertain-amount roll-up (`uncertain-amount-rollup`)
Model: Σ amount_i × max(0, N(1, 0.1)), with rows independent.

| ID | Sev | Flaw | Effect / evidence | Fix |
|---|---|---|---|---|
| UA-1 | High | The CV of 10% is invented, and rows are independent, so the uncertainty of the total shrinks as 1/√n. | On the 24 pipeline amounts, the total has a CV of **2.7%** (90% interval ±4.4%). The output is essentially "the sum, with false error bars". | §7.3 (CV from data, or a common factor default) |
| UA-2 | Medium | No data supports the CV, and the template does not ask for a forecast-vs-actual history. | Without a basis, the critic must grade the model C ("spread is an assumption"). | §8.4 grade rules |

## 4. Period projection (`period-projection`)
Model: each period draws the inputs, either independently from fitted distributions or by resampling one whole historical row. The expression is evaluated and the periods are summed over the horizon.

| ID | Sev | Flaw | Effect / evidence | Fix |
|---|---|---|---|---|
| PP-1 | Critical | No trend. Exchangeable resampling of a growing series. | See finding #1. Rolling-origin backtest (origins at months 18–30, h ≤ 6): monthly MAPE is **14.7%** for iid resampling against **8.7%** for a linear trend. Revenue grew 19% in 2024 and 14% in 2025. | §4.3 |
| PP-2 | High | Under `bootstrapRows`, inputs with a column ignore `dist` entirely. The sliders do nothing, and the assumption strings describe a distribution that is never sampled. | Verified: a 2× revenue mean gives an identical result. | §5.5 |
| PP-3 | High | The choice between `bootstrapRows` and `independent` is binary and triggered by raw-level Pearson r > 0.3 on any pair. On trended data the raw r is inflated by the shared trend. | Here it fires correctly (raw r = 0.98, detrended 0.93). Had it not fired, the sd of the 12-month profit would be **$165k instead of $31.5k** (×5.2), because revenue and expenses would be drawn apart. Correlation should be measured on detrended residuals and modelled continuously. | §4.7, §5.1 |
| PP-4 | High | The horizon comes only from "next N <unit>", and the default is 12. Nothing converts the question's unit to the data's granularity. | See finding #9. With daily data, "next quarter" gives 12 *days*. | §4.2 |
| PP-5 | Medium | Periods are drawn iid within a trial, so there is no autocorrelation. | Profit residuals after the trend have lag-1 autocorrelation −0.36, so iid slightly *overstates* the 12-month sd here. Daily demand (+0.28) would be understated by √1.7. | §4.5 |
| PP-6 | Medium | Seasonality is neither detected nor modelled. | On this sample the month-of-year effect is not significant (F(11,22) = 1.61, p ≈ 0.16; range −7.9% (Feb) to +5.6% (Jun)), so leaving it out is acceptable *here*. That was luck, not design. | §4.4 |
| PP-7 | Medium | No parameter uncertainty and no validation. Prediction intervals under-cover. | Rolling-origin 80% interval coverage: iid 64%, linear 67%, log-linear 73%. Even with a trend, 18–30 months of history yields intervals that are too narrow unless the trend uncertainty and the residual scale are inflated, and the app never measures this. | §4.6, §8.1 |
| PP-8 | Low | `aggregate: "sum"` is the default even for stock quantities (balance, headcount, inventory level), where "last" is correct. | Wrong by a factor of about h for stocks. | §4.9 |

## 5. Lead-time demand (`lead-time-demand`)
Model: `demand × lead_time`, with one lognormal daily draw × one lognormal lead time.

| ID | Sev | Flaw | Effect / evidence | Fix |
|---|---|---|---|---|
| LT-1 | Critical | Uses the product of one daily draw and L, instead of the sum of L daily draws. Daily noise is fully correlated across the lead time. | The analytic sds are √((μ_D² + σ_D²)(μ_L² + σ_L²) − μ_D²μ_L²) = 394.6 against the compound √(μ_L σ_D² + μ_D² σ_L²) = 163.7. The simulation agrees: 394 vs 163. | §6 |
| LT-2 | High | Daily demand is autocorrelated, which neither method captures. | Lag-1 autocorrelation is 0.28. Under AR(1), the variance of a 14-day sum is inflated by 1.70. The contiguous block bootstrap gives sd 204 and P(>1,200) 9.2%, against 5.1% for iid. | §6.2 |
| LT-3 | Medium | Lead time gets a continuous lognormal. The data is discrete, floored at 12 days and bimodal (a late-shipment cluster at 20–23 days, 6% of orders). | The lognormal puts 11.9% of its mass below 12 days, and its tail misses the cluster. The empirical distribution is the right default here. | §3.2, §6.3 |
| LT-4 | Medium | No service-level outputs: reorder point, safety stock, expected units short, fill rate. The default stock target, niceCeil(1.25 · μ_D μ_L), is arbitrary. | Users ask "how much should I hold?", and the app can only answer "P(stockout at X)". | §6.4 |
| LT-5 | Low | Day-of-week pattern ignored (Fri 71.6 vs Sun 51.8 units). | Averages out over lead times ≥ 7 days. It matters for short lead times. | §6.2 |

## 6. Single metric (`single-metric`)
Model: one fitted column, horizon 1.

| ID | Sev | Flaw | Effect / evidence | Fix |
|---|---|---|---|---|
| SM-1 | Medium | Inherits every fitting flaw (§7 below). There is no time awareness, even when the column has a date and a trend: "next value" on a trended series returns the historical mix. | monthly revenue: historical mean $251.7k against $310k for next month on trend. | §4 (route to period-projection with h = 1) |

## 7. Fitting logic (`propose.ts#defaultDistribution`, `fit.ts#fitDistribution`)

| ID | Sev | Flaw | Effect / evidence | Fix |
|---|---|---|---|---|
| FIT-1 | High | Two implementations. The proposer never calls `fit.ts`, and its copy has no empirical branch. Skewness also differs: `profile.ts` uses adjusted G₁, while `fit.ts` uses the biased g₁. | Thresholds behave differently near 0.75. The unit tests on `fit.ts` prove nothing about the app. | §3 (single `fitInput` entry point) |
| FIT-2 | High | For n < 8, triangular(min, median, max) is used. | sd 0.49σ (n = 5) / 0.56σ (n = 7). P(outside the observed range) is 33% / 25% in truth, but 0 in the model. | §3.5 |
| FIT-3 | High | Plug-in parameters with no parameter uncertainty. | 90% intervals cover 79.6% / 82.4% / 84.9% / 87.6% / 88.6% at n = 5 / 7 / 10 / 20 / 30. | §3.6 |
| FIT-4 | Medium | Selection by a skew threshold (0.75). Gamma is not a candidate, and there is no goodness-of-fit test. | See finding #10. On normal(100, 20) data the heuristic is fine (98–100% normal). The heuristic fails on mildly skewed lognormals and on gammas. | §3.3 |
| FIT-5 | Medium | `truncateAtZero` uses max(0, x), which creates a point mass at 0, and it is applied whenever min ≥ 0. | Point mass at 0: 2.3% at CV 0.5, 10.6% at CV 0.8, 15.9% at CV 1.0, with the mean inflated ×1.004 / ×1.040 / ×1.083. | §3.4 |
| FIT-6 | Medium | Integer and discrete columns (counts, days) get continuous fits. | Non-integer lead times, and mass in impossible places (LT-3). | §3.2 |
| FIT-7 | Low | Lognormal with mean ≤ 0 falls back silently to a normal. Empirical never extrapolates beyond the observed range, and nothing says so. | The user is never told. | §3.3, critic C-12 |

## 8. Cross-cutting

| ID | Sev | Flaw | Effect | Fix |
|---|---|---|---|---|
| X-1 | High | No validation of any model, and no quality grade. | Finding #1 would have been caught by a one-year holdout. | §8 |
| X-2 | High | No data-preparation step. Missing values, outliers, duplicates and mixed scales are handled ad hoc and silently. | Finding #4. | §2 |
| X-3 | High | Assumptions are written but not checked. "No new trend" is printed under a series with +14%/yr growth. | False reassurance. | §9 (critic turns stated assumptions into tests) |
| X-4 | Medium | No unit or granularity model. Period length, flow vs stock and currency vs count are inferred from column names. | PP-4, PP-8. | §4.1, §4.9 |
| X-5 | Medium | Free-text context is not used ("one-off $50k in Sept", "deals in the same industry move together"). | Users cannot correct the model in words. | §11 |
| X-6 | Low | Convergence reports SE but not "trials needed", and P(target) has no interval. | It is ±1 pt at 10k trials, which is fine, but undocumented in the UI. | §8.2 |
| X-7 | Low | Sensitivity under correlated sampling spreads credit (documented). There is no "correlation stress" view. | | §5.4 |

## What is fine
- Samplers (PERT, triangular, gamma, lognormal parameterisation) are correct and tested. The RNG is reproducible.
- Summary statistics, percentiles (Hyndman–Fan 7), histogram, Spearman with average ranks: correct.
- On these data the AIC agrees with the heuristic's lognormal for `units_demanded` (AIC: lognormal 1075.5, gamma 1084.2, normal 1119.7).
- Three-point PERT moments: the mean of the sum is 119.17 days, matching the analytic Σ(a + 4m + b)/6.
