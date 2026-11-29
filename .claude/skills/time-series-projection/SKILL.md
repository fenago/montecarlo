---
name: time-series-projection
description: Project a dated series forward for period-projection models — detect the time column and granularity, map the question's horizon to periods, select trend (none / linear / log-linear) by AICc plus holdout, detect and shrink seasonality, model residuals (bootstrap or AR(1)), add trend uncertainty and drift hints, and guard long horizons. Use whenever a model sums or projects values over future periods.
---

# Time-series projection (`src/engine/timeseries.ts`; spec §4)

Why this exists: v1 resampled past months as if they were exchangeable. On monthly_financials it forecast 2026 profit at $669k against $863k on trend. In a 2025 holdout, the actual lay above all 10,000 trials.

## 1. Axis
- **Time column:** the first `date` column, or a `period`-role integer column. Sort ascending.
- **Granularity** from the median Δ in days:

  | Median Δ | Grain |
  |---|---|
  | 1 | day |
  | 6–8 | week |
  | 28–31 | month |
  | 89–92 | quarter |
  | 365–366 | year |
  | anything else | irregular (critical; offer aggregation) |

- Count the missing periods and interpolate gaps of ≤ 2 (`data-preparation`).
- **Flow vs stock:** a stock name matches /balance|headcount|inventory|stock|level|subscribers|arr|mrr|cash/. Stocks aggregate with `last` and flows with `sum`.

## 2. Horizon
- h = ceil(N × len(questionUnit)/len(grain)). A bare unit means N = 1: "next month" is 1, "next quarter" on monthly data is 3, "next quarter" on daily data is 91.
- If no horizon is given, use 1 cycle (12 / 4 / 52 / 7) and say so.
- Guardrails: h > n/2 warn, h > n critical. The slider maximum is 2n.

## 3. Trend
Fit OLS on t = 0..n−1:
- `none`: y = a
- `linear`: y = a + bt
- `loglinear`: ln y = a + bt, for y > 0. Growth per period is e^b − 1.

Compare by **AICc on the original scale**, which means adding −Σ ln y to the log model's ℓ.
- Keep a trend only if ΔAICc > 2 against `none` **and** |b̂/se| > 2.
- Linear and loglinear within 2 of each other: prefer loglinear for positive revenue-like series and linear otherwise.
- When n ≥ 24, cross-check with a holdout of h_val = min(h, ⌊n/4⌋). If another candidate's MASE is better by more than 20%, take it and record why.

## 4. Seasonality
- m = 12 / 4 / 52 / 7. Only when n ≥ 2m.
- Sum-to-zero dummies on the trend residuals: additive, or on the log scale for loglinear.
- **Keep** if the F-test gives p < 0.05 and AICc improves.
- **Shrink** the factors by max(0, 1 − 1/F) (positive-part James–Stein).

## 5. Residuals
- e = y − trend − season. If |r₁| > 2/√n, use AR(1) with φ = r₁ on the residuals, bootstrap the innovations and start from e_n. Otherwise use an iid bootstrap.
- Scale the bootstrapped residuals by √(n/(n − p)).
- Option `normal`: N(0, s²).

## 6. Per trial
```
β* ~ N(β̂, s²(XᵀX)⁻¹)        (trendUncertainty, default on)
y_{n+j} = trend*(t) + season(t) + e_{n+j}     (exp(...) for loglinear)
y ×= (1+drift)^{j/periodsPerYear}             (drift / level hints)
output = aggregate over j = 1..h
```
- Non-negative series: reject and redraw the residual (at most 20 tries, then clamp). Warn if more than 1% are rejected.
- **Several series** in one expression (revenue − expenses): fit each series separately, then draw **one shared residual time index τ per period** for all series. This keeps their detrended correlation. Do not bootstrap raw rows of trended levels.

## 7. Validate (always)
Holdout: fit on n − h_val, simulate h_val periods. Report MAPE (WAPE if values are near 0), MASE against naive, 80/95% coverage, and the PIT of the total. Baselines: naive last value and v1 iid resampling. See `model-validation`.

## Tests (known answers)
- y = 100 + 2t + N(0, 25), n = 36: linear is chosen in ≥ 95% of replications. The mean of the 12-period sum is 2,196 ± 3, and the 80% interval covers 80 ± 5% over 300 replications.
- Pure noise: `none` is chosen in ≥ 80%.
- 3%/period growth: `loglinear` is chosen in ≥ 80%.
- 10·sin seasonality, n = 36: detected, and the month-3 factor is +10 ± 1.5.
- monthly_financials log revenue: F(11, 22) = 1.61, so seasonality is off.
- Fit profit on 2023–24: the actual 2025 total of 761,800 has PIT ∈ [0.05, 0.95].
- `parseHorizon("next quarter", "month")` is 3.
