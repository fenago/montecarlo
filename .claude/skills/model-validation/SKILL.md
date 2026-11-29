---
name: model-validation
description: Validate any Monte Carlo model before showing it — holdout and rolling-origin backtests for time series (MAPE/WAPE, MASE, 80/95% interval coverage, PIT of the total, naive and v1 baselines), goodness-of-fit verdicts for fitted inputs, calibration for rows models with outcome history, convergence (SE, trials needed for ±1 point, percentile CIs, auto-trials), and an A/B/C model-quality grade with reasons. Use after building or editing a model and before reporting its numbers.
---

# Model validation (`src/engine/validate.ts`; spec §8)

Question it answers: if we had run this model in the past, would its intervals have contained what actually happened?

## 1. Time series holdout
- h_val = min(h, max(3, ⌊n/4⌋)). Rerun the *whole* pipeline (prep, trend/season selection, residual model) on the first n − h_val points. Simulate 5,000 trials with a seed, and compare with the last h_val points.
- If n − h_val ≥ 24, also run rolling origins: the last min(6, n − h_val − 18) origins.
- No leakage: the fit uses only data before the origin. That includes outlier fences and the trend choice.

| Metric | Definition |
|---|---|
| MAPE | mean \|y − median\|/\|y\|. Switch to WAPE Σ\|e\|/Σ\|y\| if any \|y\| < 5% of the mean. |
| MASE | MAE / in-sample MAE of the (seasonal) naive forecast. ≥ 1 means no better than "same as last period". |
| Coverage 80 / 95 | The share of points inside the central interval. Flag it if it falls outside the binomial 95% band around nominal. |
| PIT of total | P(simulated holdout total < actual). Flag it if < 0.05 or > 0.95. |
| Baselines | Naive last value, and v1 iid resampling. The model should beat both on MASE. |

## 2. Inputs
Each fit carries its AD A*² verdict: good < 0.752, fair to 1.035, poor beyond. It also carries n and whether parameter uncertainty is on.
Rows with outcome history: the Brier score of the recorded p and a 5-bin reliability table. Rows with actuals: the bias, and the coverage of [low, high].

## 3. Convergence
- SE(mean) = sd/√N. SE(p) = √(p(1 − p)/N).
- Trials needed: N* = ⌈1.96² p(1 − p)/δ²⌉, with δ = 0.01. That is 9,604 at p = 0.5.
- Percentile CI: order statistics at ranks Nq ∓ 1.96√(Nq(1 − q)).
- **Auto-trials:** keep extending until the half-width ≤ δ, up to 100k trials.

## 4. Grade (worst condition wins)
| Grade | Conditions |
|---|---|
| **C** | Any critical critic finding. PIT < 0.05 or > 0.95. Coverage80 < 50%. A key input with a poor fit at n < 30. The spread is purely assumed. n < 8 behind a key input. h > n. |
| **B** | Any warn finding. No holdout possible. Coverage80 in [50, 70)%. MASE ≥ 1. A fair fit. A key input with n < 30. A default correlation not taken from data. |
| **A** | Otherwise, **and** either a passed holdout or calibrated outcome history. |

"Key input" means |sensitivity ρ| ≥ 0.3. Always output `reasons[]` and show the top 3 in plain words.

## Tests (known answers)
- Bernoulli(0.3) output with N = 10k: SE 0.00458 and N* = 8,068.
- monthly_financials profit, h_val = 9: the v2 MAPE is below the iid baseline's, and the PIT lies in [0.05, 0.95]. (v1: PIT 1.000. Rolling-origin MAPE iid 14.7% vs linear 8.7%.)
- A correctly specified synthetic series: coverage80 is 80 ± 5% over 300 replications.
- One fixture per grade row gives exactly that grade and reason.
