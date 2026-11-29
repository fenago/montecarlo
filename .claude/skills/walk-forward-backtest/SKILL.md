---
name: walk-forward-backtest
description: Evaluate a game-prediction model honestly by refitting on all games before each week and predicting that week — Brier, log loss, accuracy, margin MAE/RMSE, 10-bin calibration and reliability-plot data, versus coin-flip, home-team and naive points-average baselines. Use before shipping or reviewing any sports model.
---

# Walk-forward backtest

The question this answers: if we had run this model live all season, how good would its probabilities have been?

## 1. Procedure (no leakage)
1. Load games, de-duplicate by id, and keep completed games only. Sort by **kickoff date**. Do not sort by `week`, because postseason `week` restarts at 1 (`seasonType` 3).
2. Define rounds. Use regular-season week w for `seasonType` 2. Bucket postseason games into rounds by date (e.g. 7-day windows from the first bowl), or treat each date as its own round.
3. For each round R, with cutoff = earliest kickoff in R:
   - train = games with kickoff < cutoff (strict);
   - fit ratings, HFA and **σ on train only**;
   - predict every game in R: record `{id, round, date, pHome, muMargin, sigma, actualMargin, homeWon}`.
4. Burn-in: before ~week 4 the fit is driven by λ and the prior. Report **all rounds** and **rounds ≥ 4** separately, and say which is the headline.
5. Hyperparameters (λ, half-life H, MOV cap C, H0): tune on a *previous* season, or use nested walk-forward (choose them using only rounds before R). With a single season (the 2025 fixture), tuning and evaluating on the same games is optimistic. Either split the season (tune on weeks 1–8, evaluate on 9+) or disclose the optimism.

## 2. Metrics (y = 1 if home team won; p = P(home wins))
```
Brier     = (1/N) Σ (p − y)²                         coin flip = 0.25
LogLoss   = −(1/N) Σ [y ln p + (1−y) ln(1−p)]        clip p to [1e−4, 1−1e−4]; coin flip = ln 2 ≈ 0.693
Accuracy  = (1/N) Σ 1[(p > 0.5) = y]   (p = 0.5 counts ½)
MAE       = (1/N) Σ |μ̂ − m|,   RMSE = √((1/N) Σ (μ̂ − m)²)    m = actual home margin
BSS       = 1 − Brier / Brier_baseline              (skill vs a named baseline)
```
**Calibration (10 bins):** use equal-width bins on p: [0, 0.1), …, [0.9, 1.0]. For each bin record n, mean p, observed win rate ō, and a Wilson 95% CI on ō.
ECE = Σ_b (n_b/N)·|ō_b − p̄_b|.
Orientation: compute the table from the home-team perspective. For neutral sites, use the listed home team. Also publish a folded "favourite" table (p ≥ 0.5) so that symmetry does not hide miscalibration.

**Distribution checks (σ is part of the model):**
- Coverage: the share of |m − μ̂| ≤ σ should be ≈ 68%, and ≤ 1.2816σ should be ≈ 80%.
- PIT: u = Φ((m − μ̂)/σ) should be ~Uniform(0,1). Report a 10-bin histogram. A U shape means σ is too small; a hump means it is too big.
- If closing lines are available: cover-probability calibration and MAE against the line.

## 3. Baselines (same rounds, same games)
| Baseline | P(home wins) | Predicted margin |
|---|---|---|
| Coin flip | 0.5 | 0 |
| Home team | home win rate in train (non-neutral games); 0.5 at neutral | mean home margin in train; 0 at neutral |
| **Naive points-average (current app)** | from the current `buildMatchupModel` in `src/engine/propose.ts`: A_pts ~ N((PF_A + PA_B)/2, sd), B_pts likewise, independent, truncated at 0, home_edge = 0 → P(A_pts > B_pts), computed on train-only per-team averages | (PF_A + PA_B)/2 − (PF_B + PA_A)/2 |

The new model must beat the naive baseline on Brier **and** margin MAE overall (rounds ≥ 4) to ship.

## 4. Is the difference real?
Per game, compute d_g = loss_model − loss_baseline for Brier and log loss. Report the mean and a **round-clustered bootstrap** 95% CI (resample rounds, 2,000 reps, seeded). Games within a week share rating information, so they are not independent. If the CI includes 0, say "no clear improvement".

## 5. Report format (`scripts/backtest-cfb.mjs` → stdout + JSON; summary into `docs/research/college-football-model.md`)
```
Model             N    Brier   LogLoss  Acc    MAE    RMSE   ECE
coin flip        ...
home team        ...
naive pts-avg    ...
ratings (λ=3,..) ...
```
Then a per-round table (N, Brier, MAE per model), the calibration table, the PIT histogram, the coverage figures, the hyperparameters and how they were chosen, and the data source with its date.
Reliability JSON: `{ bins: [{lo, hi, n, meanP, observed, ciLo, ciHi}], ece }`.

Sanity ranges, as rough expectations from published CFB rating systems (not targets): straight-up accuracy ~70–75%, margin MAE ~12–14 pts, Brier ~0.16–0.20 after burn-in. Numbers far better than these usually mean leakage.

## 6. Leakage checklist
- [ ] No game with kickoff ≥ cutoff in train, including the game itself and others the same day.
- [ ] σ, HFA, scaling slope a, and FBS/FCS membership estimated from train only. Membership may use the pre-season team list.
- [ ] Preseason prior comes from the prior season's *final* ratings only.
- [ ] Hyperparameters not tuned on the evaluated rounds (or the optimism is disclosed).
- [ ] Seeded RNG for any bootstrap or Monte Carlo, with the seed reported.
