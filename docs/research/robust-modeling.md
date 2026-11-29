# Robust modelling standard (methodology spec for contract v2)

Owner: monte-carlo-statistician · Status: **implemented** (waves 1–4; statistician sign-off §13.4). Pending only two items being done in parallel by their owners: the frontend's PP-2 UI fix and the proposer's KAT-11 assumption lines · Date: 2026-11-29
Inputs: `docs/research/model-audit.md` (each finding ID is cited where it is fixed) · Skills: `data-preparation`, `distribution-fitting`, `time-series-projection`, `correlation-modeling`, `model-validation`, `model-critic`.

Every model the app proposes or the user edits must pass through this pipeline:

```
raw Dataset
 → (1) prepare      clean, report, never silently drop             §2
 → (2) structure    time axis, trend, seasonality, units           §4
 → (3) fit          each input by goodness of fit, with uncertainty §3
 → (4) dependence   correlation / common factors                   §5
 → (5) simulate     template-specific trial loop                   §6–7
 → (6) validate     holdout, GOF, convergence → grade A/B/C        §8
 → (7) critic       automatic checklist → warnings                 §9
```
Every step writes structured records: `PrepReport`, `FitReport`, `ValidationReport` and `CriticFinding[]` (types in §12). The UI can show them and they feed `assumptions`. **No step may change data or model structure without leaving a record** (audit X-2, X-3).

Each item below gives its **Default**, its **Rationale**, its **Formula / rule**, and a **Test** (a known-answer test, KAT). Tests use `createRng(seed)` and the stated tolerances. "MC tolerance" means 4 standard errors of the estimator at the stated number of draws.

---

## 1. Principles
1. **Calibrated first, precise second.** An 80% interval must contain the outcome about 80% of the time in backtests. When we cannot check this, the grade says so.
2. **The structure of the data drives the model.** Time order, trend, discreteness, bounds and dependence are detected, not assumed away.
3. **Uncertainty about the parameters is part of the uncertainty.** Small n must widen intervals.
4. **Nothing silent.** Every row excluded, value capped, parameter inferred or hint applied appears in a report and in `assumptions`.
5. **Defaults are defensible and every default is a knob.** §10 lists them all.
6. **One source of truth.** `src/engine/fit.ts` (`fitInput`) is the only fitting code. The proposer calls it (audit FIT-1).

---

## 2. Data preparation (`src/engine/prepare.ts`, new)
Input: the Dataset plus the columns a model uses. Output: `{ dataset: Dataset /* cleaned copy */, report: PrepReport }`. The raw dataset is never mutated, and the run uses the cleaned copy.

### 2.1 Missing values
| Strategy | Meaning | Default when |
|---|---|---|
| `exclude-from-fit` | The value is left out of that column's fit. The row survives for the other columns. | **Default for variables-model inputs** (each column is fitted on its own non-missing values). |
| `drop-row` | The row is removed from the model. | **Default for rows models** when a *required* cell (amount, probability, low/mode/high) is missing. It is never silent: the report lists the rows and the excluded expected value. |
| `impute-median` | Fill the cell with the column median (rows models: the median within the row's group, e.g. `stage`, if a category column exists with ≥ 3 rows per group). | User choice. **Default for rows-model probability** when ≤ 10% of rows are missing *and* a group column exists. |
| `interpolate` | Time series only: linear interpolation over interior gaps of ≤ 2 periods. | **Default for time series.** Longer gaps break the series, and only the most recent contiguous segment is used if it is ≥ 70% of n. Otherwise warn. |
| `zero` | Treat a missing value as 0. | Only through a context hint ("blank means none sold"). Never a default. |

Warn levels: missing share > 5% gives a `warn` (C-03). > 30% gives `critical`, and the input's fit is graded C.
Bootstrapped rows (§5.5): a row missing any used column is dropped for the bootstrap matrix. The count is reported.
**KAT-2.1:** a pipeline with one blank probability on a $185k row. `drop-row` lowers the expected total by exactly 185,000 × 0.15 = 27,750, `report.excluded` has length 1 with `{row, column, expectedImpact: 27750}`, and C-03 fires. `impute-median` by stage with Proposal-stage median 0.15 gives the original total of 378,900 ± 0.

### 2.2 Outliers
Detection runs on each modelled numeric column:
- **Robust z (default detector).** z_i = 0.6745 (x_i − median)/MAD (Iglewicz–Hoaglin). The value is flagged if |z_i| > 3.5. If MAD = 0, fall back to Tukey fences.
- **Tukey fences.** [Q1 − k·IQR, Q3 + k·IQR], with k = 1.5 for "mild" and k = 3 for "extreme".
- For **positive, right-skewed** columns (skew > 1), detect on log x, so that a long tail is not mistaken for outliers.
- For **time series**, detect on the residuals after trend and seasonality (§4). A level shift caused by growth is not an outlier.

| Action | Meaning | Default |
|---|---|---|
| `keep` | Use as is. | **Default.** Monte Carlo is about tails, and one big deal is real. |
| `cap` | Winsorise at the extreme fences (k = 3, or the log-scale equivalent) or at user-set percentiles (default p1/p99). | User choice. |
| `exclude` | Drop the value from the fit (time series: replace it with the fitted value + 0 residual, so the series stays contiguous). | Only through a context hint (`one-off`, §11) or a user toggle per flagged value. |

Warn rule (C-04): any extreme outlier (|z| > 3.5) *and* it would move the fitted mean or the output mean by > 10%, judged by a refit without it. Message: *"`amount` has one value (2,100,000 on row 3) more than 10× the typical deal. Keep it if it is real; otherwise fix or exclude it."*
Magnitude typos: a value > 10 × p95 and with |z| > 3.5 → C-05, "possible extra zero / unit typo".
**KAT-2.2:** data = 1..20 plus 500. The robust detector flags only 500 (median 11, MAD 5, z = 0.6745·489/5 ≈ 66). With `cap`, the 500 becomes the Q3 + 3·IQR fence of the 21 values (Q1 = 6, Q3 = 16, fence = 46). The time-series variant: y_t = 100 + 2t + ε (σ = 1) with t = 20 replaced by y + 30. The detector flags exactly t = 20 and *not* the large late values from the trend.

### 2.3 Scale and type anomalies
- **Probability columns.** Classify each value on its own: v ∈ [0, 1] is a fraction, v ∈ (1, 100] is a percentage, and anything else is invalid.
  - If ≥ 90% of non-missing values are fractions, values in (1, 100] are converted ÷100 *individually*, and a warning (C-06) lists them.
  - If ≥ 90% are percentages, the whole column is converted ÷100.
  - Otherwise the column is ambiguous, gets a critical warning, and the model asks the user.
  - The role "probability" is assigned on the name plus the ≥ 90% rule, **never lost because of one cell** (audit WP-3).
- **Bounds checks.** Clamp probabilities to [0, 1] after scaling. Three-point rows need low ≤ mode ≤ high: swap low/high if they are reversed and clamp the mode, each with C-07. Negative values in a column whose name or type is non-negative (amount, demand, duration) give C-08.
- **Integer detection.** If every value is an integer and distinct ≤ 30, the column is discrete (used in §3.2).
**KAT-2.3:** a probability column [0.7, 0.15, …, 70] (24 values, one 70). The 70 becomes 0.70, the role stays `probability`, the template stays `weighted-pipeline`, the expected total equals the clean file's 378,900, and C-06 lists row 1.

### 2.4 Duplicates
- **Key column present** (an `id` type, the label role, or the time column):
  - An exact duplicate row (every cell equal) is dropped by default, with C-09.
  - A duplicate key with different values is kept, with C-09 at warn, "two different rows for `Acme Corp renewal`".
  - For time series, a duplicate period is aggregated (sum for flows, last for stocks; §4.9) with a warning.
- **No key column:** keep the rows and report the count at `info`. Identical demand values on different days are legitimate.
**KAT-2.4:** a pipeline plus 3 exact duplicates gives 3 rows dropped, an expected total of 378,900 (unchanged), and one C-09.

### 2.5 Minimum sample sizes
| Use | Minimum n | Below the minimum |
|---|---|---|
| Fit any distribution | 3 | No fit. The input needs a user range (three-point elicitation). Critical. |
| Parametric fit without parameter uncertainty allowed | 30 | Parameter uncertainty is forced on (§3.6). |
| Empirical / KDE as the *default* | 30 (and ≥ 10 distinct values) | Parametric best fit. |
| GOF test reported as meaningful | 8 | Show "too few values to test the shape". |
| Correlation estimate used | 10 complete pairs | Correlation is not estimated: default the knob to the template's prior and say so. |
| Trend | 8 periods | Trend `none` forced; warn. |
| Seasonality | 2 full cycles (2m periods) | Off; info. |
| Holdout backtest | n ≥ h_val + 8 | Grade capped at B: "not enough history to test". |

### 2.6 `PrepReport`
```ts
interface PrepReport {
  rowsIn: number; rowsUsed: number;
  excluded: { row: number; column?: string; reason: "missing" | "duplicate" | "outlier" | "invalid"; expectedImpact?: number }[];
  imputed: { row: number; column: string; value: number; method: "median" | "group-median" | "interpolate" }[];
  capped: { row: number; column: string; from: number; to: number }[];
  rescaled: { row: number; column: string; from: number; to: number }[];
  outliers: { row: number; column: string; value: number; z: number; action: "keep" | "cap" | "exclude" }[];
  discrete: string[]; // integer-valued columns
}
```

---

## 3. Distribution fitting by goodness of fit (`fit.ts#fitInput`)
`fitInput(values, opts: { column, nonNegative?, discrete?, family?: DistributionType | "auto", paramUncertainty?: "auto" | "on" | "off" }) → FitReport`.

### 3.1 Candidate set and estimators
| Family | Support | Estimator | k (params) | Log-likelihood |
|---|---|---|---|---|
| Normal(μ, σ) | ℝ | MLE: μ̂ = x̄, σ̂² = (1/n)Σ(x−x̄)² (sliders show the n−1 version) | 2 | −n/2 ln(2πσ̂²) − n/2 |
| Lognormal | x > 0 | MLE on y = ln x: μ̂ = ȳ, σ̂ = sd_n(y). Reported as arithmetic mean m = e^{μ+σ²/2} and sd s = m√(e^{σ²}−1) to fit the contract | 2 | Σ[−ln x_i − ½ln(2πσ̂²) − (y_i−μ̂)²/(2σ̂²)] |
| Gamma(k, θ) | x > 0 | MLE. s = ln x̄ − mean(ln x). Start with k₀ = (3 − s + √((s−3)² + 24s))/(12s) (Minka), then 4 Newton steps: k ← k − (ln k − ψ(k) − s)/(1/k − ψ′(k)). θ = x̄/k | 2 | (k−1)Σln x − Σx/θ − n k ln θ − n lnΓ(k) |
| Triangular from data | [a, b] | a = x₍₁₎ − r/(n−1), b = x₍ₙ₎ + r/(n−1) with r = x₍ₙ₎ − x₍₁₎ (extends the bounds by the expected gap; never the raw min/max). c = the KDE mode clamped to [a, b] | 3 | Σ ln f_tri(x_i) |
| PERT from data | [a, b] | The same a, b. The mode is chosen so the PERT mean matches x̄: m = (6x̄ − a − b)/4, clamped to [a, b] | 3 | Σ ln f_beta((x−a)/(b−a); α, β) − n ln(b−a) |
| Uniform | [a, b] | The same bound extension | 2 | −n ln(b − a) |
| Empirical | the observed values | Bootstrap. **KDE-smoothed** variant: x* = x̄ + (x_J − x̄ + hZ)/√(1 + h²/s²), with h = 0.9·min(s, IQR/1.34)·n^(−1/5) (Silverman). This shrunk form keeps the variance at s² (Silverman 1986 §6.4.1). Reflect at 0 if the column is non-negative. Discrete columns are not smoothed. | — (not in AIC) | — |

Eligibility:
- Lognormal and gamma need every x > 0. Zeros present → exclude them, and if > 5% are zero offer a **zero-inflated** model: Bernoulli(p₀) × positive fit (contract v2 `mixture`; optional, phase 2).
- Normal is **excluded for non-negative columns when P̂(X < 0) = Φ(−x̄/s) > 2%** (audit FIT-5).

### 3.2 Discrete columns
Integer columns with ≤ 30 distinct values default to **empirical (unsmoothed)**: lead time in days, counts.
If n < 30, use the parametric best fit rounded to integers (`round: true` on the input), with a floor at the observed minimum − 1 gap only when a context hint or the user allows it.
**KAT-3.2:** for `lead_time_days` in inventory_demand the choice is empirical (discrete), P(L < 12) = 0 and P(L ≥ 20) = 7/120 ± MC tolerance.

### 3.3 Selection rule ("auto (best fit)")
1. Compute AICc = −2ℓ + 2k + 2k(k+1)/(n−k−1) for every eligible parametric family.
2. Let Δ_i = AICc_i − min AICc. Among the families with Δ ≤ 2, choose the first in the order **normal → lognormal → gamma → PERT → triangular → uniform** (simplest and most familiar first).
3. **GOF check** on the chosen family with the Anderson–Darling statistic A², which weights the tails, using modified critical values for estimated parameters (Stephens 1974/1986). For normal and lognormal (on ln x), A*² = A²(1 + 0.75/n + 2.25/n²):
   - `good`: A*² < 0.752 (p > 0.05)
   - `fair`: 0.752–1.035 (0.01 < p ≤ 0.05)
   - `poor`: > 1.035 (p ≤ 0.01)

   For the other families, use a parametric-bootstrap p-value (B = 199 refits, seeded) on A². Also report the KS statistic D for display. A² is the decision statistic.
4. **Fallbacks.**
   - Verdict `poor` and n ≥ 30 → empirical with KDE (discrete: unsmoothed). Reason: "no standard curve fits; we replay your history, smoothed".
   - `poor` and n < 30 → keep the best AICc family, and the critic raises C-11.
   - Bimodality coefficient > 0.6 with n ≥ 30 → empirical, whatever the AIC says.
5. The user may pin a family. The fit then uses that family's estimator, and the GOF verdict is still reported.

Record: `FitReport = { family, params, n, aicc: Record<family, number>, chosenBecause: string, gof: { ad, ks, p?, verdict }, paramUncertainty: boolean, warnings }`.
**KATs:**
- KAT-3.3a: 400 replications of n = 100 from lognormal(3, 0.3) → lognormal chosen ≥ 65% (measured 74%).
- KAT-3.3b: gamma(2, 10), n = 100 → gamma ≥ 85% (measured 91%).
- KAT-3.3c: normal(100, 20) → normal ≥ 70% (measured 79%; gamma, which is nearly identical, takes most of the rest).
- KAT-3.3d: the AD statistic for the fixed vector x = Φ⁻¹((i − 0.5)/20), i = 1..20 against N(0, 1) with known parameters matches a reference value computed once in R/SciPy and stored as a fixture.
- KAT-3.3e: for `units_demanded` the choice is lognormal (AICc lognormal < gamma < normal: 1075.6 / 1084.3 / 1119.8).

### 3.4 Truncation (replaces max(0, x))
When a normal is used for a non-negative quantity, sample a **proper truncated normal**: u ~ U(Φ(−μ/σ), 1), x = μ + σΦ⁻¹(u). Inverse normal by Acklam's algorithm (relative error < 1.15e−9) with one Halley refinement. The mean is μ + σφ(α)/(1 − Φ(α)) with α = −μ/σ.
Combined with §3.1 eligibility, truncation only ever removes < 2% of mass.
**KAT-3.4:** N(1, 1) truncated at 0: the sample mean over 50k draws is 1.2876 ± 0.006 (= 1 + φ(1)/Φ(1)), with no draws equal to 0. Under v1 the mean was 1.0833.

### 3.5 Small samples (replaces triangular(min, median, max))
| n | Default |
|---|---|
| < 3 | No fit. Ask for low / most likely / high (PERT), with critical C-01. |
| 3–7 | **Student-t predictive**: x = x̄ + s√(1 + 1/n)·T_{n−1}. For positive data where the log transform reduces |skew|, apply it on ln x and exponentiate. Clamp to the support, and truncate properly (§3.4) if the column is non-negative. Parameter uncertainty is built in. |
| 8–29 | AICc selection (§3.3), with parameter uncertainty **on** (§3.6). |
| ≥ 30 | AICc selection, with parameter uncertainty `auto` (off unless the user turns it on; on for time-series trends). |

**KAT-3.5:** 40,000 replications of n = 5 from N(0, 1). The nominal 90% predictive interval of the fitted input contains a fresh draw 90% ± 0.6% of the time (plug-in: 79.6%, v1 triangular: below 67%).

### 3.6 Parameter uncertainty
The parameters are drawn **once per trial**, then every period or row in that trial uses them. This is what widens multi-period totals.

| Family | Per-trial parameter draw |
|---|---|
| Normal | Jeffreys posterior: σ² = (n−1)s²/χ²_{n−1}, μ ~ N(x̄, σ²/n). The predictive is exactly t_{n−1}. |
| Lognormal | The same on ln x. |
| Gamma, PERT, triangular, uniform | Parametric bootstrap: precompute B = 200 refits on resamples of size n (seeded), and each trial picks one uniformly. |
| Empirical | Bayesian bootstrap: precompute B = 200 Dirichlet(1, …, 1) weight vectors, and each trial picks one and samples by weight. |
| Time-series trend | β ~ N(β̂, s²(XᵀX)⁻¹) (§4.6). |

Knob: `paramUncertainty: "auto" | "on" | "off"`. `auto` means on if n < 30 or the input has a trend. The UI label is "Include uncertainty about the averages themselves".
**KAT-3.6:** normal input, n = 10 (x̄ = 0, s = 1 fixed), 100k trials with parameter uncertainty on: the sample variance of the draws is (n−1)/(n−3) · (1 + 1/n) = 1.414 ± 0.02.

---

## 4. Time series (`period-projection`; `src/engine/timeseries.ts`, new)

### 4.1 Time axis and granularity
- **Time column:** the first `date` column, or a `period`-role integer column. Parse to UTC days, sort ascending, and keep the original row order in the report.
- **Granularity** g from the median Δ between consecutive timestamps:

  | Median Δ (days) | g |
  |---|---|
  | 1 | day |
  | 6–8 | week |
  | 28–31 | month |
  | 89–92 | quarter |
  | 365–366 | year |
  | anything else | irregular |

  Irregular data is critical C-13 and offers aggregation to the nearest regular grain.
- **Regularity:** missing periods = expected count − observed count. Gaps are handled by §2.1 interpolation.
- **Flow vs stock** (§4.9) is decided here.

### 4.2 Horizon
- Convert the question's unit to periods: h = ceil(N × len(unit)/len(g)). Examples:
  - "next month" with monthly data is 1.
  - "next quarter" with monthly data is 3.
  - "next year" with weekly data is 52.
  - "next quarter" with daily data is 91.

  A bare unit without N means N = 1 (audit PP-4).
- **Default when the question gives no horizon:** 1 season cycle (12 months, 4 quarters, 52 weeks, 7 days). An assumption is added.
- **Guardrails** (C-14):

  | Horizon | Level | Message |
  |---|---|---|
  | h > n/2 | warn | "projecting further than half your history" |
  | h > n | critical | — |

  The horizon slider maximum is 2n. When a trend is on, the trend-uncertainty share of the variance is reported.

**KAT-4.2:** `parseHorizon("next quarter", "month")` is 3. ("revenue next month", g = month) is 1. ("next 2 weeks", g = day) is 14.

### 4.3 Trend
Candidates are fitted by OLS on t = 0..n−1:
- `none`: y_t = a + e_t
- `linear`: y_t = a + b·t + e_t
- `loglinear`: ln y_t = a + b·t + e_t (needs y > 0). This is constant % growth, e^b − 1 per period.

**Selection:** AICc, computed on the original scale for comparability: the log model's ℓ gets the Jacobian −Σ ln y_t. A trend is kept only if it beats `none` by ΔAICc > 2, **and** the slope's |t| = |b̂|/se(b̂) > 2. Between `linear` and `loglinear` within ΔAICc ≤ 2, prefer `linear` for series that can approach 0 and `loglinear` for revenue-like series (positive, CV of growth rates < 1). The user can override.

**Holdout cross-check:** when n ≥ 24, also fit on the first n − h_val points (h_val = min(h, ⌊n/4⌋)) and compare MASE on the holdout. If the AICc choice loses to another candidate by > 20% MASE, choose the holdout winner and record why.

**KATs:**
- KAT-4.3a: y_t = 100 + 2t + N(0, 5²), n = 36, over 200 replications → `linear` is chosen in ≥ 95%, and b̂ = 2 ± 0.25 in 95% of them.
- KAT-4.3b: y_t = N(100, 5²) → `none` is chosen in ≥ 80%.
- KAT-4.3c: y_t = 100·1.03^t·e^{N(0, 0.02²)} → `loglinear` is chosen in ≥ 80%.
- KAT-4.3d (regression on the sample): monthly_financials profit, fit on 2023–24 → a trend is selected, and the actual 2025 total (761,800) lies within the 90% interval (PIT ∈ [0.05, 0.95]). v1 gave PIT 1.000.

### 4.4 Seasonality
- Period m: month → 12, quarter → 4, week → 52, day → 7. Seasonality is considered only if n ≥ 2m.
- Fit seasonal dummies with a sum-to-zero constraint on the trend residuals: additive for `none`/`linear`, multiplicative (on the log scale) for `loglinear`.
- **Keep it** if the F-test of the dummies gives p < 0.05 **and** AICc improves.
- **Shrink** the factors with positive-part James–Stein: ŝ_j ← max(0, 1 − 1/F)·ŝ_j. With 2–3 cycles the raw factors are noisy. When F is just significant, they are roughly halved.
- Knob: `seasonality: "auto" | "off" | "on"`. When it is on but fewer than 2 cycles are available, the critic raises C-15 and the factors come from a context hint or are not used.

**KATs:**
- KAT-4.4a: y_t = 100 + 10 sin(2πt/12) + N(0, 2²), n = 36 → detected, and the factor for month index 3 is +10 ± 1.5 after shrinkage. (F is huge, so the shrinkage is ≈ 1.)
- KAT-4.4b: monthly_financials log revenue (after a linear trend) gives F(11, 22) = 1.61 → not kept (off), recorded as "month-of-year pattern too weak to use (p ≈ 0.16)".

### 4.5 Residuals
- e_t = residuals after trend and seasonality. Check the lag-1 autocorrelation r₁. If |r₁| > 2/√n, fit AR(1) on the residuals, φ̂ = r₁, with innovations u_t = e_t − φ̂ e_{t−1}.
- **Simulation:** e_{n+j} = φ̂ e_{n+j−1} + u*, where u* is bootstrapped from the centred innovations, scaled by √(n/(n − p)) (p = the number of fitted parameters) to undo the shrinkage of OLS residuals. The chain starts from the last observed e_n.
- Otherwise: an iid residual bootstrap with the same scaling.
- Knob: `residuals: "bootstrap" | "normal"`. `normal` means N(0, s²) or the AR(1) equivalent.

**KAT-4.5:** an AR(1) residual process with φ = 0.6, n = 120, h = 12, 50k trials. The simulated variance of the 12-period sum matches σ_u²·Σ_{i,j} φ^{|i−j|}/(1 − φ²) within 5%.

### 4.6 Simulation per trial
```
draw β* ~ N(β̂, s²(XᵀX)⁻¹)            if trendUncertainty (default on)
for j = 1..h:  t = n−1+j
   level  = β*₀ + β*₁ t  (+ ŝ_{t mod m})
   y_t    = level + e_{n+j}                  (linear / none)
   y_t    = exp(level + e_{n+j})             (loglinear; no bias correction needed: we simulate, not point-forecast)
   apply drift hints (§11) multiplicatively: y_t ×= (1+g)^{(j)/periodsPerYear}
output = aggregate(y_{n+1..n+h})
```
Non-negative series are truncated by rejection of the residual draw (≤ 20 tries, then clamp). The share of rejections is reported, and > 1% triggers C-16.
**KAT-4.6:** for y_t = 100 + 2t + N(0, 5²), n = 36, h = 12, the mean of the 12-period sum is 2,196 ± 3 (= Σ_{t=36}^{47}(100 + 2t)). Over 300 replications, the nominal 80% interval for the sum covers 80% ± 5%.

### 4.7 Several series in one expression (e.g. revenue − expenses)
- **Default:** fit the structure of each series separately, and then **jointly bootstrap the residual time index**. In each simulated period, one past index τ is drawn and the residual of every series at τ is used (AR(1) innovations likewise). This keeps the contemporaneous correlation of the *detrended* residuals and replaces `bootstrapRows` on raw levels (audit PP-3).
- **Alternative** (`dependence: "copula"`): a Gaussian copula on the residual marginals, with the Spearman ρ measured on the residuals (§5).
- **Critic C-18:** if the expression is a difference or ratio of two series whose residual ρ > 0.8, suggest modelling the derived series directly. The variance of a difference is sensitive to ρ.
- **KAT-4.7:** revenue_t = 200 + 3t + e₁, expenses_t = 150 + 2t + e₂, with corr(e₁, e₂) = 0.9 (σ₁ = σ₂ = 10), n = 36. The simulated sd of the 12-month profit is close to √12·σ₁√(2 − 2·0.9) = 15.5 (± 10%, plus the trend-uncertainty term, which the test computes analytically as √(gᵀΣ_β g) with g the horizon design vector). Under independence it would be 49.0.

### 4.8 Validation hook
Every period-projection runs §8.1 automatically. The selected trend and seasonality, the coverage and the MAPE go into the `ValidationReport`.

### 4.9 Flow vs stock
- **Stock:** the column name matches /balance|headcount|inventory|stock|level|subscribers|arr|mrr|cash/, or the question says "at the end of" or "by <date>". The aggregate is `last` (or `min` for "ever drop below").
- **Flow:** everything else. The aggregate is `sum`.

The proposer sets the aggregate this way, and C-19 fires when `sum` is used on a stock.

---

## 5. Correlation (`src/engine/dependence.ts`, new)

### 5.1 Estimate
- Spearman ρ_s on complete pairs. For time series, use the residuals (§4.7).
- Requires ≥ 10 pairs. The 95% CI uses Fisher z with se = 1.06/√(n − 3) (Fieller, Hartley & Pearson 1957).
- A pair is **material** if |ρ_s| ≥ 0.3 and the CI excludes 0.
- The proposer reports every material pair. The critic raises C-20 if a material pair is sampled independently.

### 5.2 Methods
| `dependence.method` | When | How |
|---|---|---|
| `independent` | No material pairs and no factor. | As v1. |
| `copula` (**default when ≥ 1 material pair**) | Parametric or empirical marginals. | Gaussian copula: convert to Pearson r_ij = 2 sin(πρ_s,ij/6), build R, take the nearest correlation matrix (5.2.1), then the Cholesky factor L. Per period: z = Lε, u_i = Φ(z_i), x_i = F_i⁻¹(u_i). |
| `bootstrapRows` | Only when every involved input is empirical **and** there is no trend. | Resample whole rows, as v1. If the user edits a distribution of a bootstrapped input, the method switches to `copula` with the same ρ_s and a notice. This fixes the "slider does nothing" defect (audit PP-2). |
| `factor` | Rows models; "everything moves together". | §5.3. |

**Inverse CDFs** are required for every family (`quantile(d, u)` in `distributions.ts`):
- Normal: Acklam.
- Lognormal: exp of the normal quantile.
- Triangular: closed form.
- Uniform: closed form.
- Truncated normal: §3.4.
- Gamma and PERT/beta: Newton on the regularised incomplete gamma or beta (continued fraction, Numerical Recipes §6.2/6.4), started at Wilson–Hilferty (gamma) or at the mean (beta), and bracketed with bisection fallback. Alternatively, build a 4,097-point quantile table at fit time with linear interpolation (|error| < 1e−4 of the range). Either is acceptable, and the test decides.
- Empirical: the inverse ECDF (type 1), plus KDE jitter when it is smoothed.

**5.2.1 Nearest correlation matrix.** Use Higham (2002) alternating projections with the Dykstra correction. Repeat: R ← P_U(P_S(R − ΔS)), where P_S clips eigenvalues at 0 and P_U resets the diagonal to 1. Stop when ‖ΔR‖_F < 1e−8 or after 100 iterations, then floor the eigenvalues at 1e−8 for the Cholesky. When a user-entered matrix is changed by > 0.05 in any entry, report it (C-21).
**KAT-5.2a:** the nearest correlation matrix to [[1, 1, 0], [1, 1, 1], [0, 1, 1]] is [[1, .7607, .1573], [.7607, 1, .7607], [.1573, .7607, 1]] ± 1e−4 (Higham 2002, verified).
**KAT-5.2b:** a copula with N(0, 1) and lognormal(10, 5) marginals and target ρ_s = 0.6, 50k draws → the sample Spearman is 0.600 ± 0.01, and each marginal's mean and sd lie within MC tolerance of their targets.
**KAT-5.2c:** `quantile(d, cdf(d, x)) = x` within 1e−6 relative, over a grid for every family.

### 5.3 Common factor (rows models)
One-factor Gaussian (Vasicek) latent per row: z_i = √ρ·M + √(1 − ρ)·ε_i, with M, ε_i ~ N(0, 1) and M shared by all rows in the trial.
- **Occurrence:** the row happens iff Φ(z_i) < p_i. Each p_i is preserved exactly.
- **Size / duration:** x_i = F_i⁻¹(Φ(z′_i)), where z′_i uses its own factor M′ with the same ρ. By default M′ = M for three-point models (one latent: a "bad project" is late everywhere). For pipelines, M′ is independent of M (when deals close and what they are worth are different factors).
- **Groups:** with a group column g (industry, stage, owner), z_i = √ρ_b·M + √(ρ_w − ρ_b)·G_{g(i)} + √(1 − ρ_w)·ε_i. Here ρ_b is the between-group correlation and ρ_w the within-group correlation (ρ_w ≥ ρ_b). The `correlate` context hint sets ρ_w.

**Defaults** (the knob `correlationStrength`: none 0 / low 0.15 / medium 0.3 / high 0.5 / custom):

| Template | Default ρ | Rationale |
|---|---|---|
| weighted-pipeline | 0.15 (low) | The same market, quarter and sales team. Zero is the least defensible value, and it understates downside risk (audit WP-2). |
| three-point-rollup | 0.3 (medium) | The same team, scope and estimator: estimation errors on one project are positively correlated. |
| uncertain-amount-rollup | 0.3 | A shared driver (price level, FX, scope). |
| lead-time-demand | — | Not applicable (§6 handles autocorrelation). |

Each default is written as an assumption, for example: *"Deals tend to win or lose together a little (correlation 0.15). Set this to 0 to treat every deal as independent."* The results panel always shows a **correlation stress band**: P(target) and P5/P95 at ρ = 0 and at ρ = 0.5. It costs two extra runs of 2,000 trials (KAT-5.3c checks the code path).
**KAT-5.3a:** 100 identical deals with p = 0.5 and amount 1, ρ = 0.3. The sd of the count is √(25 + 9900·arcsin(0.3)/(2π)) = 22.47 ± 0.3 (verified 22.51 by simulation). At ρ = 0 the sd is 5.00 ± 0.05.
**KAT-5.3b:** project_estimates, ρ = 0.3 → sd 14.7 ± 0.5 days (Gaussian-copula / Iman–Conover cross-check). The mean is unchanged at 119.17 ± 0.15.
**KAT-5.3c:** the stress band is monotone: sd(ρ = 0) < sd(default) < sd(ρ = 0.5).

### 5.3a Does the assumption matter? (stress verdict, copy.md §8.2)
`stressVerdict(stress)` in `simulate.ts` returns `{ verdict: "small" | "large", pointsApart?, widthRatio }`; `simulate` also attaches `stress.verdict` at runtime. **Large** when any of:
- |P_strong(target) − P_independent(target)| ≥ **5 points**;
- a rare event (both chances < 10%, or both > 90%) whose chances differ by ≥ **2 points** and whose smaller tail at least **doubles** (2% vs 4.5% stockout risk matters to a planner even though it is under 5 points);
- the P5–P95 widths differ by a factor ≥ **1.2** (larger ÷ smaller).

**Why these thresholds hold up at 2,000 trials.** With independent streams, the SE of a difference of two chances at p = 0.5 is √(2·0.25/2000) = 1.6 points, so 5 points is ≥ 3 SE. At p ≈ 0.03 the SE is 0.54 points, so 2 points is ≈ 3.7 SE. For the width, each quantile's SE is about 0.047σ at 2,000 trials, so the ratio's noise is about 3% and 1.2 is ≈ 7 SE. Both lines now use the **same random stream** (common random numbers), which cuts the noise of the difference well below these figures. False "large" verdicts from noise alone are therefore rare.

**On the samples:** sales_pipeline is large (P 0.1% vs 3.3%, width ×1.6). project_estimates is large (P 19.6% vs 40.9%, width ×2.7). monthly_financials profit is small (no target; width ×1.13).
**Test:** `simulate.test.ts`, "stress verdict thresholds" (each boundary) and "stress verdict … project_estimates".

### 5.4 Sensitivity under dependence
Keep Spearman sensitivity, and add a note when dependence ≠ independent: "inputs move together, so credit is shared". For factor models, report the factor itself as an input ("Market conditions (shared)"), using the per-trial M.

---

## 6. Lead-time demand done right (`lead-time-demand`)

### 6.1 Model
Lead-time demand is the compound sum X = Σ_{d=1}^{L} D_d, with L ~ lead-time distribution (discrete, §3.2) and D_d daily demand.
- **Mean:** E[X] = μ_L μ_D.
- **iid variance:** Var X = μ_L σ_D² + μ_D² σ_L².

The v1 product D·L has variance (μ_D² + σ_D²)(μ_L² + σ_L²) − μ_D²μ_L², which is far larger (audit LT-1).
Contract: the new template-specific model kind `"compound"` (§12), `{ demandColumn, leadTimeColumn | leadTime: Distribution, dailyMethod, reviewPeriod?, orderQuantity?, serviceTarget }`, so that the sum is not forced through the expression language.

### 6.2 Daily demand process
| `dailyMethod` | When (default rule) | Sampling |
|---|---|---|
| `iid` | |r₁| ≤ 2/√n and no day-of-week effect (F-test p ≥ 0.05) | L independent draws from the fitted D (§3) |
| `block` (**default when r₁ is significant or there is a weekday effect**) | the time column exists | A contiguous window of L consecutive days from history, starting at a uniform random index. Use a circular wrap if L > n/4; more than 25% of the series in one window is warned (C-22). This keeps autocorrelation and the weekday mix. |
| `ar1` | the user chooses it, or L > n/2 | AR(1) on ln D: ln D_d = μ + φ(ln D_{d−1} − μ) + u, with bootstrapped innovations |

Analytic check under AR(1) with fixed L: Var(Σ) = σ_D²[L + 2Σ_{k=1}^{L−1}(L − k)φ^k].
Correlation between L and demand (rare, but possible with shared disruptions): if |ρ_s(L, D̄_window)| is material, use the copula (§5) between L and the window-mean multiplier.
Periodic review: the protection interval is L + R (R = the review period in days). It is sampled as L + R in the sum.

### 6.3 Lead time
Discrete empirical by default (§3.2). The critic raises C-23 if the lead-time column is recorded on every demand row with long runs of identical values: "lead time looks like a per-order value repeated daily; use one value per order".

### 6.4 Outputs (new `serviceMetrics` in the result)
For stock s (the target) and service target α (default 0.95):
- P(stockout) = P(X > s). Cycle service level CSL = 1 − P(stockout).
- Expected units short per cycle: ESC = E[(X − s)⁺] = mean(max(0, X_i − s)).
- Fill rate (if the order quantity Q is given): β = 1 − ESC/Q.
- **Reorder point for α:** ROP_α = Q̂_X(α), the simulated α-quantile, with a 95% order-statistic CI. **Safety stock** = ROP_α − E[X].
- Normal-approximation comparison: SS_N = z_α·σ_X. Shown as "textbook formula", with a note when it differs from the simulation by > 10% (a skewed X).

The default stock target when none is given is ROP_0.95, not 1.25·μμ.

**KATs:**
- KAT-6a: D ~ N(50, 10²) iid and L ~ U{10, …, 20} → E[X] = 750 ± 2 and sd = √(15·100 + 2500·10) = 162.8 ± 1.5 (verified 163.0).
- KAT-6b: D ≡ 10 (constant), L ∈ {5, 15} with probability ½ each → X ∈ {50, 150}. P(X > 100) = 0.5, ESC at s = 100 is 25, and ROP_0.95 = 150.
- KAT-6c: D ~ N(60, 25²) iid, L ≡ 14 → sd 93.5 ± 1 (v1 product gives 350).
- KAT-6d (regression on the sample): inventory_demand with `block` → P(X > 1200) ∈ [0.07, 0.12] (measured 9.2%). v1: 16.9%.

---

## 7. Rows templates

### 7.1 Weighted pipeline
- **Time window** (audit WP-1). If a close-date column exists and the question or a hint names a window (`this quarter`, `by March`, `in Q1`), keep the rows with close date ≤ the window end.
  - Optional **slip** for rows inside the window: P(slip) per row (default 0, knob 0–50%). A slipped deal contributes 0 to this window.
  - If a window is mentioned but there is no date column → C-24.
  - If there is a date column but the question names no window → info: "counting every deal regardless of close date".

  Windows resolve against `context.asOf` (default: today).
- **Calibration.** If a history of closed deals with outcome and stage exists (the `outcome` role, a new role hint "won/lost"), estimate the stage win rate with a Beta(1, 1) prior, report the Brier score of the recorded probabilities on the history, and offer `probabilityCalibration: "as-recorded" | "stage-history"`.
- **Won-amount noise:** a lognormal multiplier with median 1 − d and CV = amountCv. The discount d defaults to 0 and is a knob. amountCv defaults to the historical CV of actual/listed when available, else 10% labelled "assumed".
- **Dependence:** §5.3 (default ρ = 0.15 on occurrence).

### 7.2 Three-point roll-up
- **`boundsMeaning`:** `"absolute"` | `"p5-p95"` (**default**) | `"p10-p90"`. Rationale: elicited "optimistic/pessimistic" values are usually too narrow; expert ranges are overconfident (Lichtenstein, Fischhoff & Phillips 1982; Hubbard 2014; Vose 2008). With a percentile meaning, solve for PERT bounds (a′, b′) such that the PERT(a′, m, b′) quantiles at q and 1 − q equal low and high:
  - Use a common scale k on both sides: a′ = m − k(m − low), b′ = m + k(high − m), with a′ floored at 0 for non-negative units.
  - Solve for k by bisection on the PERT quantile function (§5.2), tolerance 1e−4.
  - The sample's mean k is 1.69 for p5-p95 and 2.11 for p10-p90.

  The assumption reads: "We read your optimistic/pessimistic as 'only 1 in 20 tasks beats these'. Switch to 'absolute limits' if they truly can't be exceeded."
- **Estimator bias:** `estimateBias` (multiplier on every draw; default 1.0, range 0.8–1.5). With an actuals column (`actual_days`), fit the log ratio ln(actual/most_likely) (normal), apply it as a per-row multiplier with a shared component (§5.3), and report the historical bias.
- **Structure:** serial sum by default. If an owner/resource column exists → C-17 (info): "if different people work in parallel, the total may be shorter; we assume one after another". Dependencies or a critical path are phase 2 (a `dependsOn` column).
- **KAT-7.2:** a single task with low/mode/high = 3/5/9 and `p5-p95` → the simulated 5th and 95th percentiles are 3 ± 0.05 and 9 ± 0.1.

### 7.3 Uncertain-amount roll-up
- The CV comes from data if possible (forecast-vs-actual columns → CV of the ratio). Otherwise it is assumed (10%), with the critic's C-25 "the spread is a guess", which caps the grade at C.
- A common factor (ρ = 0.3 default) on the multiplier, so the total's uncertainty does not vanish as 1/√n (audit UA-1).
- **KAT-7.3:** 24 rows of amount 1 with CV 0.1, ρ = 0 → total sd = 0.1·√24 = 0.490 ± 0.01. With ρ = 0.3, sd = 0.1·√(24 + 24·23·0.3) = 1.377 ± 0.03. (A Gaussian latent mapped to the normal multiplier is linear, so ρ carries over exactly.)

---

## 8. Validation (`src/engine/validate.ts`, new) → `ValidationReport`

### 8.1 Time series: holdout backtest
- h_val = min(h, max(3, ⌊n/4⌋)). Fit the whole pipeline (prep → trend/season selection → residual model) on the first n − h_val points, simulate h_val periods with 5,000 trials (seeded), and compare with the last h_val actuals.
- When n − h_val ≥ 24, also run rolling origins: the last min(6, n − h_val − 18) origins, each with horizon ≤ h_val.

| Metric | Formula | Shown as |
|---|---|---|
| MAPE | (1/H)Σ\|y − ŷ\|/\|y\|, with ŷ = the simulated median. Use WAPE = Σ\|y − ŷ\|/Σ\|y\| if any \|y\| < 5% of the mean. | "typical miss 9%" |
| MASE | MAE / MAE of the in-sample (seasonal) naive forecast | > 1 means worse than "same as last period" |
| Coverage 80 / 95 | the share of holdout points inside the central 80 / 95% interval | flag if outside the binomial 95% band around nominal |
| PIT of the total | the share of simulated holdout totals below the actual total | flag if < 0.05 or > 0.95 |
| Baselines | the same metrics for (a) naive last value, (b) v1 iid resampling | the model should beat both on MASE |

**KAT-8.1:** on monthly_financials profit with h_val = 9: the selected model's MAPE < the iid baseline's MAPE, and the PIT of the total lies in [0.05, 0.95]. With a synthetic series constructed so the model is exactly right (4.6), the 80% coverage over 300 replications is 80% ± 5%.

### 8.2 Convergence
- SE of the mean = sd/√N. SE of P(target) = √(p̂(1 − p̂)/N).
- Trials needed for a ±δ half-width at 95% (default δ = 0.01): N* = ⌈1.96² p̂(1 − p̂)/δ²⌉, for example 9,604 at p̂ = 0.5.
- **Percentile CI:** an order-statistic interval, ranks ⌊Nq ∓ 1.96√(Nq(1 − q))⌋.
- **Auto-trials (default on):** after the requested N, if the half-width on P(target) exceeds δ, extend in chunks up to min(100k, N*). Report "converged", or "increase trials to N*".

**KAT-8.2:** a Bernoulli(0.3) output with N = 10,000 → SE 0.00458 ± 0.0001, and N* at δ = 0.01 is 8,068.

### 8.3 Fitted inputs and rows models
- Each fitted input contributes its `FitReport.gof.verdict` and n.
- Rows models with outcome history (§7.1): the Brier score of the recorded probabilities and a 5-bin reliability table. With actuals (§7.2): the bias and the coverage of [low, high].

### 8.4 Model-quality grade
Start at **A**. The grade is the worst level triggered:

| Grade | Triggered by any of |
|---|---|
| **C**: "rough guide" | any critical critic finding. Holdout PIT < 0.05 or > 0.95. 80% coverage below the binomial band and < 50% (§8.4a). A key input with GOF `poor` at n < 30. A spread that is purely assumed (C-25). Fewer than 8 data points behind a key input. Horizon > n. |
| **B**: "reasonable" | any warn finding. No holdout possible. 80% coverage below the binomial band (§8.4a; was a fixed [50%, 70%)). MASE not below the naive forecast's (§13.2). Outcome history no better than a coin flip (Brier ≥ 0.25). GOF `fair`. A key input with n < 30. Default correlation used without data. |
| **A**: "well supported" | none of the above, plus a holdout that passed (coverage within the binomial band, PIT in [0.05, 0.95], MASE below naive's) or a rows model with outcome-history calibration (Brier < 0.25). |

"Key input" means |Spearman sensitivity| ≥ 0.3. The grade comes with `reasons: string[]`, the top 3 shown. Example: *"B — no history to test against; correlation between deals is assumed (0.15)."*

### 8.4a One holdout verdict (wave 4)
`holdoutVerdict(holdout)` in `validate.ts` is the single source for the coverage verdict. The grade, its reasons, `holdout.verdict` and the UI's validation line (`line`, `lineKey`) all read it, so "caught 6 of 9 … fewer than expected" can no longer sit next to "about what we'd expect".
- **Coverage** is judged against the binomial 95% band around 80% for H held-back points, half-width 1.96·√(0.16/H), as §8.1 already says. Below the band means `tooNarrow`, which caps the grade at **B**. Below the band and under 50% means `farTooNarrow`, which caps it at **C**. `tooWide` needs every point caught and coverage above the band, which is only possible from H = 16. This **replaces the fixed "[50%, 70%) → B" row** of the table. At the H = 9 the samples use, a perfectly calibrated model catches ≤ 6 of 9 with probability 26%, so the fixed rule marked about one in four correct models as "too narrow". The band flags ≤ 4 of 9 (P = 2% under calibration), and agrees with the fixed rule from H ≈ 40.
- **Total outside** (PIT < 0.05 or > 0.95) is C, and the line says the total landed outside, never "caught only 9 of 9". `holdout.verdict` stays `tooNarrow` in that case, so the 3-value contract field keeps its meaning.
- **Beats naive:** MASE below the naive MASE on the same origins (§13.2).
- **Passed** = coverage as expected, total inside, and beats naive.
- **Calibrated outcome history** now needs a Brier score < 0.25 (a coin flip). Before this, any Brier score counted as calibrated.
- **Reasons** use the copy.md §5.1 `quality.reason.*` wording, with no MASE, Brier, PIT, "80%" or raw scores. The numbers go in `gradeModel(...).details` (`qualityDetails(validation)`: `quality.details.mase`, `quality.details.brier`, plus coverage, PIT and MAPE lines) for "More details".

**Review of the frontend's monthly_financials observation** (default question, "$867k most likely", B, "80% range caught 6 of 9 held-back months", MASE 0.84 vs naive 0.80). On the current tree I could not reproduce those holdout figures. Through the app's own path (`newContext` → `prepare` → `proposeModel` → `prepareForSpec` → `validateModel`, seeds 1, 7, 12345, and trend or seasonality forced), the default question gives P50 $867k, 8 of 9 caught, PIT 0.57, MASE 1.39 vs naive 1.47 (pooled over 6 rolling origins), and grade **A**. The naive MASE does not depend on the seed, and here it is 1.47 rather than 0.80, so the frontend's figures came from a different spec or data state (a 12-month seasonal-naive scale gives values in that range). On the reported figures themselves:
- *6 of 9* is inside the band (lower edge 54%), so it is "about what we'd expect". The old "fewer than expected" reason was a false alarm. That reason is removed, and the UI's `slightlyNarrow` workaround in `QualityCard.tsx` should go (use `holdoutVerdict(h).line`).
- *MASE 0.84 vs 0.80*: the model was no more accurate than "same as last month" on those months, so A is not earned and **B is the right grade**. The honest message is the single reason "On your last 9 months it was no more accurate than guessing "same as last month"", next to a validation line that says the range was about right. No threshold change is warranted. A 5% gap on 9 points is within noise, but the rule only claims "no more accurate", which is true for a tie. Loosening it would let a model that has shown no skill reach A.

**KAT-8.4:** each row of the table has a fixture spec and report that yields exactly that grade and its reason string.

---

## 9. Model critic (`src/engine/critic.ts`, new)
`critique(spec, dataset, prep, fits, validation?, result?) → CriticFinding[]`. It runs on every proposal, on every edit (debounced; checks that need no result) and after every run (checks that need a result).
`CriticFinding = { id, severity: "info" | "warn" | "critical", message, inputs?, fix?: { label, patch: SpecPatch } }`. Fixes are one-click patches.

| ID | Check | Rule | Sev | Message (plain language; tokens in ⟨⟩) |
|---|---|---|---|---|
| C-01 | Too little data | an input's n < 3 (critical), < 8 (warn), < 30 with paramUncertainty off (warn) | crit / warn | "⟨col⟩ has only ⟨n⟩ values, so its range is very uncertain. ⟨fix: turn on parameter uncertainty / enter a range⟩" |
| C-02 | Horizon vs history (time) | §2.5 minimum for trend or seasonality not met | warn | "With ⟨n⟩ ⟨periods⟩ we can't detect a trend reliably." |
| C-03 | Missing values | share > 5% (warn), > 30% (crit), or any required cell missing in a rows model | warn / crit | "⟨k⟩ rows are missing ⟨col⟩; we left them out (worth ⟨impact⟩ in expected value)." |
| C-04 | Influential outlier | §2.2 rule | warn | "⟨col⟩ has an unusual value (⟨v⟩, row ⟨r⟩) that moves the result by ⟨x⟩%." |
| C-05 | Magnitude typo | > 10 × p95 and \|z\| > 3.5 | warn | "⟨v⟩ in ⟨col⟩ is over 10× the typical value: an extra zero?" |
| C-06 | Mixed scale | §2.3 per-value rescale happened | warn | "Some ⟨col⟩ values look like percentages (e.g. 70); we read them as 0.70." |
| C-07 | Inconsistent three-point | low > mode, mode > high, or low > high | warn | "Row ⟨r⟩: the most likely value is outside low–high; we fixed the order." |
| C-08 | Impossible sign | a negative in a non-negative column | warn | "⟨col⟩ has negative values (⟨k⟩ rows). Is that right?" |
| C-09 | Duplicates | §2.4 | warn / info | "⟨k⟩ rows are exact duplicates; we counted each once." |
| C-10 | Probabilities don't sum | the inputs of a categorical mixture or scenario set sum to ≠ 1 ± 0.01. The template `scenario` (phase 2) and any user expression using several probability inputs that are meant to be exclusive. | crit | "Scenario probabilities add up to ⟨s⟩, not 100%." |
| C-11 | Poor fit | GOF `poor` on a key input | warn | "No standard curve fits ⟨col⟩ well; consider 'replay history'." |
| C-12 | Empirical can't extrapolate | empirical input and (horizon > 1 sum, or the target beyond the historical range of the input) | info | "Replaying history never produces a ⟨col⟩ beyond ⟨max⟩." |
| C-13 | Irregular time axis | §4.1 | crit | "Dates are unevenly spaced; aggregate to ⟨grain⟩?" |
| C-14 | Extrapolation | h > n/2 (warn), h > n (crit) | warn / crit | "You're projecting ⟨h⟩ ⟨periods⟩ from ⟨n⟩ of history; treat the far end as a rough guide." |
| C-15 | Seasonality requested without 2 cycles | §4.4 | warn | "We need two full years to learn a month-of-year pattern." |
| C-16 | Clipping | > 1% of draws truncated or rejected at a bound | warn | "⟨x⟩% of simulated ⟨col⟩ values hit zero; the chosen curve may be wrong." |
| C-17 | Structure assumption (three-point) | an owner/resource column exists and serial is assumed | info | "We add the tasks one after another. If some run in parallel, the total is shorter." |
| C-18 | Fragile difference | the expression is a − b or a / b with residual ρ > 0.8 | info | "Profit is a small difference of two large numbers; modelling profit directly may be steadier." |
| C-19 | Stock summed | a stock-like column with `aggregate: sum` | warn | "⟨col⟩ is a level, not a flow; use the value at the end instead of the total?" |
| C-20 | Correlation ignored | a material pair (§5.1) sampled independently, or a rows model with ρ = 0 | warn | "⟨a⟩ and ⟨b⟩ move together (ρ = ⟨r⟩) but are drawn separately; this understates the spread." |
| C-21 | Matrix repaired | §5.2.1 changed an entry by > 0.05 | info | "Your correlations weren't mutually consistent; we used the nearest valid set." |
| C-22 | Lead time vs history | L > n/4 under `block` | warn | "Lead times are long compared with the demand history; patterns may repeat." |
| C-23 | Repeated per-order field | §6.3 | info | — |
| C-24 | Time window not applicable | the question names a window and there is no usable date column | warn | "You asked about ⟨window⟩, but there is no close date; we counted every deal." |
| C-25 | Assumed spread | a spread parameter (amountCv) has no data source | warn | "The ±⟨cv⟩ spread is an assumption, not learned from data." |
| C-26 | Target outside simulated range | the target < P0.1 or > P99.9 of the output | warn | "Your target ⟨v⟩ is outside almost every simulated outcome, so the probability is near ⟨0/100⟩% and sensitive to tail assumptions." |
| C-27 | Units mismatch | the expression adds or subtracts inputs with different units (currency ± units, days ± currency), or the target's unit ≠ the output unit | crit | "⟨a⟩ (⟨u1⟩) and ⟨b⟩ (⟨u2⟩) can't be added." |
| C-28 | Granularity mismatch | the question's unit is finer than the data (e.g. "next week" on monthly data) | warn | "Your data is monthly, so we can't answer week by week; we used ⟨h⟩ months." |
| C-29 | Trend ignored | trend `off` (user) while the trend test is significant | warn | "⟨col⟩ has grown ⟨g⟩% a year; ignoring that will understate the future." |
| C-30 | Convergence | the P(target) half-width > 1 pt after auto-trials | info | "Run ⟨N*⟩ trials for ±1 point accuracy." |
| C-31 | Stated assumption contradicted | an assumption string asserts X and a test rejects X: "no trend" vs a trend test, "independent" vs C-20, "bell curve" vs empirical/bootstrap sampling | warn | "We said ⟨assumption⟩ but your data shows ⟨evidence⟩." |
| C-32 | Probability out of range | p × multiplier > 1 for any row (clamped) | info | "⟨k⟩ deals hit 100% after the probability adjustment." |

Units are carried per input (`unit`, plus a new `timeUnit` for rates such as units/day). The expression checker (C-27) walks the AST: + and − require equal units, × and ÷ produce compound units (units/day × days = units).
**KATs (critic):** one fixture per check, each the minimal dataset or spec that triggers it, and one negative fixture (the clean sample datasets) that triggers none of the warn or critical checks once the v2 defaults are applied. Exception: C-25 on uncertain-amount.

---

## 10. User knobs (to expose; proposed bind paths)
| Knob | Bind | Default | Options / range | Templates |
|---|---|---|---|---|
| Distribution per input | `model.inputs.i.fit.family` | `auto` (best fit) | auto, normal, lognormal, gamma, PERT, triangular, uniform, empirical, empirical-smoothed | variables |
| Parameter uncertainty | `model.paramUncertainty` | `auto` | auto / on / off | all fitted |
| Missing-value rule | `prep.missing` (+ per column) | §2.1 per use | exclude-from-fit, drop-row, impute-median, interpolate | all |
| Outlier rule | `prep.outliers` | keep | keep / cap (fence or pct) / exclude | all |
| Outlier pct (if cap) | `prep.capPercentiles` | [1, 99] | 0–10 / 90–100 | all |
| Trend | `model.timeSeries.trend` | auto | auto / none / linear / log-linear | period-projection |
| Trend uncertainty | `model.timeSeries.trendUncertainty` | on | toggle | period-projection |
| Seasonality | `model.timeSeries.seasonality` | auto | auto / on / off | period-projection |
| Residuals | `model.timeSeries.residuals` | bootstrap | bootstrap / normal | period-projection |
| Drift adjustment | `model.timeSeries.drift` | 0 | −50%…+50% per year | period-projection |
| Horizon | `model.horizon` | from the question, else 1 cycle | 1 … 2n | period-projection, compound |
| Aggregate | `model.aggregate` | sum (flow) / last (stock) | sum, mean, last, min, max | variables |
| Dependence method | `model.dependence.method` | §5.2 rule | independent / copula / bootstrapRows / factor | all |
| Correlation strength | `model.dependence.strength` | template default (§5.3) | 0–0.9 (none / low / medium / high presets) | rows, variables |
| Bounds meaning | `model.boundsMeaning` | p5-p95 | absolute / p5-p95 / p10-p90 | three-point |
| Estimate bias | `model.estimateBias` | 1.0 | 0.8–1.5 | three-point |
| Probability adjustment | `model.probabilityMultiplier` | 1 | 0.5–1.5 | pipeline |
| Close-date window | `model.window` | from the question | date | pipeline |
| Slip probability | `model.slip` | 0 | 0–0.5 | pipeline |
| Daily demand method | `model.dailyMethod` | §6.2 rule | iid / block / ar1 | compound |
| Service target | `model.serviceTarget` | 0.95 | 0.5–0.999 | compound |
| Order quantity | `model.orderQuantity` | — | number | compound |
| Trials | `trials` | 10,000 (auto-extend on) | 1,000–100,000 | all |
| Auto-trials | `autoTrials` | on | toggle | all |
| Seed | `seed` | 42 | integer | all |

Progressive disclosure (for the UX designer): show Distribution, Trend, Seasonality, Correlation strength and Horizon by default. Put the rest under "Advanced".

---

## 11. Context hints (free text → structured)
Free text from the question or a "Tell us anything else" box is extracted into `ContextHint[]`, by Claude (structured output) or by regex fallbacks in the heuristic proposer. Each applied hint creates one assumption line and is reversible in the UI.

```ts
type ContextHint =
  | { kind: "exclude"; column: string; where: Cond; reason: string }            // "one-off $50k in Sept 2024"
  | { kind: "adjust";  column: string; where: Cond; delta: number; reason: string } // "Sept 2024 revenue includes a one-off $50k" → subtract 50,000 that period
  | { kind: "drift";   column: string; ratePerYear: number; from?: string }     // "prices rise 5% next year"
  | { kind: "level";   column: string; factor?: number; delta?: number; from?: string } // "we lose the Acme contract (−$20k/month) from March"
  | { kind: "correlate"; group?: string; columns?: string[]; strength: "low" | "medium" | "high" | number } // "deals in the same industry move together"
  | { kind: "independent"; columns?: string[] }
  | { kind: "window";  end: string; start?: string }                            // "this quarter", "by March"
  | { kind: "bounds";  column: string; min?: number; max?: number }             // "lead time never under 10 days"
  | { kind: "bias";    column?: string; factor: number }                         // "our estimates usually run 20% over"
  | { kind: "scenario"; name: string; probability: number; effect: ContextHint } // "30% chance we lose the big client"
  | { kind: "meaning"; column: string; value: "absolute" | "p5-p95" | "p10-p90" | "flow" | "stock" | "missing-is-zero" }
  | { kind: "asOf"; date: string };
type Cond = { column: string; op: "=" | "<" | "<=" | ">" | ">=" | "between"; value: string | number | [string | number, string | number] };
```
Rules:
1. **Hints change data or structure, never results directly.** `exclude`/`adjust` act at prep (§2), `drift`/`level` at simulation (§4.6), `correlate` at dependence (§5) and `window` at rows filtering (§7.1).
2. **Validate against the data.** A hint referring to a missing column or a period not in the data is dropped with an info finding. `adjust` reports whether the adjusted value is still an outlier.
3. **Precedence:** the user's explicit knob > a hint > a detected default. A hint never overrides a knob the user moved.
4. **Proposer prompt contract:** Claude returns `hints` alongside `ProposalChoice` and quotes the source phrase for each, as `evidence: string`, which the UI shows.

| Text | Hint |
|---|---|
| "revenue includes a one-off $50k in Sept 2024" | `adjust {column: revenue, where: month = 2024-09, delta: −50000}` |
| "deals in the same industry move together" | `correlate {group: industry, strength: medium}`. Needs an industry column, else C-24-style info. |
| "prices rise 5% next year" | `drift {column: revenue, ratePerYear: 0.05, from: next Jan}` |
| "ignore 2020, that was COVID" | `exclude {where: year = 2020}` |
| "our estimates are usually 20% optimistic" | `bias {factor: 1.2}` |

**KAT-11:** monthly_financials with `adjust(revenue, 2024-09, −50,000)` gives a prep value of 255,800 at that row, the outlier flag cleared, and the assumption text containing "one-off". `drift 5%` on a no-trend series with mean 100 and h = 12 monthly gives the mean of month 12 = 100·1.05 ± MC tolerance.

---

## 12. Contract changes needed (for the architect: contract v2)
1. **`Distribution`:** add `{ type: "gamma"; shape; scale }` and `{ type: "studentT"; mean; scale; df }`. Normal gets `truncate?: { lower?: number; upper?: number }`, which replaces `truncateAtZero` (proper truncation, §3.4). Empirical gets `smooth?: boolean` (KDE) and `discrete?: boolean`. Add a mixture/zero-inflated type (phase 2). All families need `quantile()` and `cdf()` in `distributions.ts`.
2. **`VariableInput`:** add `fit?: FitReport` (the family chosen, why, GOF, AICc table, n), `fitMode: "auto" | DistributionType`, `paramUncertainty?: "auto" | "on" | "off"`, `round?: boolean`, and `timeUnit?` for rates.
3. **`VariablesModel`:** add `timeSeries?: { timeColumn; granularity; trend: "auto" | "none" | "linear" | "loglinear"; seasonality: "auto" | "on" | "off"; residuals: "bootstrap" | "normal"; trendUncertainty: boolean; drift?: number; fitted?: { trend; coefficients; covariance; seasonal?: number[]; ar1?: number } }`, plus `dependence: { method: "independent" | "copula" | "bootstrapRows"; strength?: number; matrix?: { ids: string[]; spearman: number[][] } }`. Deprecate `sampling`: v1 `"bootstrapRows"` maps to `dependence.method`.
4. **`RowsModel`:** add `dependence: { method: "independent" | "factor"; strength: number; groupColumn?: string; withinGroup?: number }`, `boundsMeaning: "absolute" | "p5-p95" | "p10-p90"`, `estimateBias: number`, `window?: { dateColumn: string; start?: string; end: string }`, `slip?: number`, `amountNoise: { cv: number; discount: number; source: "data" | "assumed" }` (replaces `amountCv`), and `probabilityCalibration?: "as-recorded" | "stage-history"`.
5. **New model kind `"compound"`** for `lead-time-demand`: `{ kind: "compound"; demandColumn; leadTime: { column?: string; dist?: Distribution }; dailyMethod: "iid" | "block" | "ar1"; reviewPeriod?: number; orderQuantity?: number; serviceTarget: number }`. The template keeps its id, and the expression path is no longer used for it.
6. **`ModelSpec`:** add `prep: PrepSettings` (`missing`, `outliers`, `capPercentiles`, and per-column overrides), `context: { asOf: string; hints: (ContextHint & { evidence?: string; applied: boolean })[] }`, and `autoTrials: boolean`. Bump `SPEC_VERSION = 2`, with a `migrateV1toV2()`.
7. **`ColumnProfile`:** add the role hints `"outcome"` (won/lost), `"actual"` and `"group"`, plus `discrete: boolean`, `robustOutliers: number`, `scaleMix?: { fractions; percents; invalid }` (§2.3), and for date columns `granularity` and `regular`.
8. **`SimulationResult`:** add `probabilityCI?: [number, number]`, `percentileCI?` for P5/P50/P95, `convergence: { seP; trialsForOnePt; converged }`, `serviceMetrics?: { cycleServiceLevel; expectedShort; fillRate?; reorderPoint; safetyStock; safetyStockNormal }`, `stress?: { rho0: { p?; p5; p95 }; rho05: { p?; p5; p95 } }`, and `clipped: Record<inputId, number>` (the share of draws hitting a bound).
9. **New result types:** `PrepReport` (§2.6), `FitReport` (§3.3), `ValidationReport { holdout?: { hVal; mape; mase; coverage80; coverage95; pitTotal; baselines }; inputs: Record<id, FitReport["gof"]>; convergence; grade: "A" | "B" | "C"; reasons: string[] }` and `CriticFinding` (§9). They are carried on `Proposal` (`prep`, `validation`, `findings`) and refreshed after each run.
10. **`ProposalChoice` / the Claude schema:** `inputs[].distribution` gains `gamma`, `pert` and `empirical-smoothed`. Add `hints: ContextHint[]`, `timeSeries` overrides, `dependence`, `window`, `boundsMeaning` and `aggregateKind: "flow" | "stock"`.
11. **New exported functions** (contract table):
    - `prepare(ds, spec) → { dataset, report }` in `prepare.ts`
    - `fitInput(values, opts) → FitReport` in `fit.ts`. It replaces `fitDistribution`. The proposer's `defaultDistribution` is deleted.
    - `analyzeSeries(ds, timeColumn, valueColumn, opts) → SeriesFit` in `timeseries.ts`
    - `nearestCorrelation(R) → R'` and `estimateDependence(ds, columns) → { spearman, ci }` in `dependence.ts`
    - `quantile(d, u)` and `cdf(d, x)` in `distributions.ts`
    - `validateModel(spec, ds) → ValidationReport` in `validate.ts`
    - `critique(...) → CriticFinding[]` in `critic.ts`
    - `parseHorizon(question, granularity)` in `propose.ts`
12. **`parseQuestion`** must return `periodWord` even when there is no N, so that "next month" gives N = 1 (§4.2), and `window` for "this quarter / by <month>".

## 13. Test catalogue (summary)
| Area | Tests |
|---|---|
| Prep | KAT-2.1, 2.2, 2.3, 2.4 |
| Fitting | KAT-3.2, 3.3a–e, 3.4, 3.5, 3.6. Every new sampler gets a 50k-draw mean and variance test (agent rule). |
| Time series | KAT-4.2, 4.3a–d, 4.4a–b, 4.5, 4.6, 4.7 |
| Dependence | KAT-5.2a–c, 5.3a–c |
| Compound | KAT-6a–d |
| Rows | KAT-7.2, 7.3 |
| Validation | KAT-8.1, 8.2, 8.4 |
| Critic | one positive and one negative fixture per check |
| Context | KAT-11 |
| Regressions against the audit | each Critical/High finding in `model-audit.md` gets a test asserting the v2 behaviour on the sample datasets (PP-1 → 4.3d, LT-1 → 6d, WP-1 → window filter gives P(>$400k this quarter) < 1%, WP-3 → 2.3/2.4, PP-2 → editing a distribution changes the result). |

Statistical tests use a fixed seed and assert within 4 SE. Replication tests (coverage, selection rates) use ≤ 300 replications with small n, so they run in < 5 s. Mark them `@slow` if they do not.

### 13.1 Wave 1 implementation notes (statistician, 2026-11-29)
Implemented in `src/engine/{distributions,fit,timeseries,dependence,expression}.ts`, each with its KATs beside it. Rules and tolerances that differ from the text above, and why:
- **§3.3 tie rule:** a lognormal/gamma tie (Δ ≤ 2) goes to the lower AICc, not the list order. These two are equally simple, and with the order rule gamma(2, 10) data was labelled lognormal about 14% of the time, below KAT-3.3b's 85%. Measured over 400 replications: 3.3a lognormal 70–72%, 3.3b gamma 90–91%, 3.3c normal 89%.
- **§3.3 step 4:** a bimodality coefficient > 0.6 switches to empirical only when the best curve is not `good` on A². Sarle's coefficient is confounded by skewness: gamma(2) samples cross 0.6 about 1 time in 9.
- **§3.3 GOF bootstrap:** Besag–Clifford sequential stopping (stop at 10 exceedances, when p > 0.05 is certain). The verdict is identical to running the full B = 199.
- **§3.5:** the log-scale Student-t is used only for a quantity that can't be negative. A positive sample of a signed quantity doesn't qualify; this removed a −0.4% bias in KAT-3.5. The log-t is truncated at its 99.9% predictive quantile because E[e^T] is infinite.
- **§4.2:** across calendar families an overhang of < 1/3 of a period is dropped (a quarter is 91 days, a year is 52 weeks, 45 days is 2 months). Otherwise ceil.
- **§4.3:** over a significant straight line, a log-linear trend is taken (by AICc or by the holdout) only when the quadratic term is convex with t > 3. Otherwise ΔAICc and a 9-point holdout choose between near-identical curves by noise: 100 + 2t went log-linear 19% of the time. The holdout may switch only to an admissible candidate (`none`, or a trend that passed the slope test). Measured: 4.3a 99.9%, 4.3b 95.6%, 4.3c 100%.
- **§4.4:** the F-test is sequential (dummies on the trend residuals, df₂ = n − k_trend − m), which reproduces F(11, 22) = 1.61 and p = 0.164 for KAT-4.4b. KAT-4.4a's ±1.5 is about 1.2 sd of one replication's factor, so it is checked over 200 replications: mean within ±0.5, ≥ 70% individually within ±1.5 (measured 79%).
- **§4.5 / KAT-4.5:** the chain starts from the observed e_n, so the known answer is the conditional variance σ_u² Σ_j (Σ_{k≤h−j} φ^k)², not the stationary Σ φ^{|i−j|}/(1 − φ²). Ratio measured 0.996–1.012.
- **§3.6 empirical:** with a bank of B = 200 Dirichlet vectors the trial mean carries a fixed bank error of about s/√(nB), which the test allows for.
- **Tight spec tolerances (kept):** KAT-3.4 ± 0.006 is ≈ 1.7 SE at 50k draws, and KAT-3.6 ± 0.02 is ≈ 2.5 SE. Both pass on every seed tried.
- **normCdf** is now Hart/West for |z| < 3 and Laplace's continued fraction beyond, with relative error < 1e−12 against mpmath down to z = −30. The old A&S 7.1.26 was 1.5e−7 absolute.

### 13.2 Wave 2 implementation notes (statistician, 2026-11-29)
Implemented in `src/engine/simulate.ts` (v2) and `src/engine/validate.ts`, with KATs in `simulate.test.ts` and `validate.test.ts`. Rules and tolerances that differ from the text above, and why:
- **§7.2 bounds widening: two-sided solve, not a common k.** With a′ = m − k(m − low) and b′ = m + k(high − m), the PERT shape (α, β) does not depend on k, so PERT(a′, m, b′) is a location-scale family in k. One k cannot put both quantiles on low and high: for 3/5/9 the lower side needs k = 1.50 and the upper side 1.76, and the least-squares k gives P5/P95 = 2.74 / 8.84, which fails KAT-7.2. `widenThreePoint` therefore solves for a′ and b′ separately: a damped 2-D Newton on (ln(m − a′), ln(b′ − m)) with the mode fixed, so that Q(q) = low and Q(1 − q) = high exactly. For a non-negative quantity a′ is floored at 0 and only b′ is solved (bisection). This matches what the assumption tells the user ("only 1 in 20 tasks beats these"). KAT-7.2 measured P5 3.004, P95 9.007. The mean widening (b′ − a′)/(high − low) on project_estimates is 1.73 for P5/P95 (the text said 1.69, from the common-k rule) and 2.11 for P10/P90.
- **§7.1 / §7.3 amount noise is mean-preserving:** a lognormal multiplier with *mean* 1 − d and CV cv, not median 1 − d. With median 1 − d the expected total is inflated by √(1 + cv²) (0.5% at cv 0.1). That would disagree with every expected-value line (C-03's "worth $27,750", `expectedRowsTotal`, the proposer's Σ amount·p) and with KAT-7.3's "the mean stays 24". The latent-to-lognormal map changes ρ by under 0.1% at cv 0.1. KAT-7.3 measured 0.492 / 1.380. (`types.ts` says "median 1 − discount" in a comment; the architect should change it to "mean".)
- **§7.1 slip** is applied as p·(1 − slip) through the same latent, so a slipping deal moves with the market. The marginal is identical to an independent slip draw.
- **§4.3 holdout cross-check:** it may no longer drop a trend whose slope has |t| ≥ 3; it may still swap one trend form for another. On monthly_financials expenses fitted on 27 months (t = 6.5), the 6 months after the one-off Sept-2024 spike favoured "flat". Revenue kept its trend, so the profit forecast overshot: holdout PIT 0.016. With the guard the PIT is 0.80. KAT-4.3a–c are unchanged.
- **§4.6 / §4.7 trend uncertainty across series:** β* is drawn per series, with the standard normals correlated across the series that share τ by the Pearson correlation of their residuals. For a common design this gives Cov(β̂ᵢ, β̂ⱼ) = ρᵢⱼσᵢσⱼ(XᵀX)⁻¹, so the trend term of a difference uses the difference's own residual variance. Independent β draws would inflate KAT-4.7's profit sd from 27 to about 70.
  - KAT-4.7 is checked three ways: without trend uncertainty (15.7 vs 15.5); independent (49 ± 10%); and with it against s_d²(12 + gᵀ(XᵀX)⁻¹g) ± 10%.
  - Shared τ is the default for several series. It is switched off only by `dependence {method: "independent", source: "user"}`. Series in a copula get their innovations from the copula (inverse ECDF of the scaled innovations, or normal).
- **KAT-4.6:** "the mean of the 12-period sum is 2,196 ± 3" can't hold for one noisy sample: the fitted line's own error is sd ≈ 25. It is checked on residuals 5·(+1, −1, −1, +1), which are orthogonal to [1, t] with r₁ ≈ 0, so OLS recovers 100 + 2t exactly; measured within ±3. Over the 300 noisy replications the mean of the means is checked within ±6 (SE ≈ 1.45). The 80% coverage is 80 ± 5% as specified.
- **§6 compound:**
  - `block` is always a *circular* block bootstrap (Politis–Romano). Every day is equally likely to start a window, and a window that runs past the end wraps; C-22 still warns when L > n/4.
  - A fractional protection interval (continuous L, or a fractional review period) counts its last day pro rata.
  - `ar1` is on ln(1 + D), so zero-demand days are allowed, and it starts from the last observed day.
  - Negative daily draws, from an unbounded demand distribution, are clamped at 0 and reported in `clipped` (KAT-6c: 0.83% of days, sd 93.0).
  - A copula between lead time and demand is not implemented; the engine says so in `dependenceNote`.
  - The reorder point is the type-1 (inverse-ECDF) α-quantile, so that P(X ≤ ROP) ≥ α holds in the sample.
  - KAT-6d with `block` measured P(X > 1200) = 7.9%, inside [0.07, 0.12]. The text measured 9.2%, probably with a non-circular window.
- **KAT-5.3b** (sd 14.7, mean 119.17) holds with *absolute* bounds (measured 14.66 / 119.21). Under the v2 default `p5-p95` the same project has mean 129.7 and sd 24.7 at ρ = 0.3. That is the intended effect of reading the ranges as P5/P95.
- **§8.1 holdout:**
  - `mape`, `mase` and the baselines are pooled over the rolling origins when there are any.
  - `coverage80/95`, `hits80`, `pitTotal` and `verdict` come from the main holdout (the last h_val periods), so "caught 5 of 6" counts real held-back periods. Ties count ½ in the PIT.
  - `mape` holds the WAPE when WAPE is used (and `wape` is set).
  - Every non-series input with `fitMode` auto or a family is refitted on the training rows. Preparation itself is not re-run: `validate.ts` is pure and receives prepared data, so outlier fences see the whole file. This is a small, disclosed leak; the worker could pass raw data and prepare per origin if it matters.
  - KAT-8.1 measured MAPE 10.9% vs iid 15.2%, PIT 0.80, 6 rolling origins. Coverage80 on the real 2025 data is only 4 of 9, because 2025 profit is about twice as volatile month to month as 2023–24. The grade reports it.
- **§8.4 MASE:** "MASE ≥ 1 → B" becomes "MASE not below the naive last-value forecast's MASE on the same holdout → B" (and the same for A). MASE's scale is the in-sample *one-step* naive error, so for multi-step horizons the naive forecast itself scores above 1 (1.47 on monthly_financials). A fixed threshold of 1 would fail almost every multi-period model. The rule now says what the text means: "no better than same as last period".
- **§8.4 inputs to the grade:** `gradeModel` sees the validation, fits, checks and sensitivity but not the spec. "Default correlation used without data" therefore has to come from the critic as a finding with `caps: "B"` (info severity is fine). Every finding with `caps` contributes its first sentence as the reason. Without sensitivity, every fitted input counts as key.
- **§8.2:** `probabilityCI` is the Wilson score interval. `converged` is true when there is no target. Auto-trials extend to min(100k, max(N*, 1.1N)) on the same random stream, at most 4 rounds.
- **§5.3 stress band** runs for every rows model and for copula models. At ρ = 0 the group factor is off too. At ρ = 0.5 the within-group ρ is max(0.5, ρ_w).
- **Drift precedence (§11):** the `timeSeries.drift` knob applies to every series. A drift hint with a column applies to that column's input. A column-less drift hint applies to the series only when the knob is unset, so a knob the user moved wins. Level hints apply from their `from` period. Dismissed hints, and hints with `applied: false`, are ignored.

### 13.3 Wave 3 audit regressions (statistician, 2026-11-29)
`src/engine/pipeline.test.ts` runs the app's own chain on the bundled samples: parse → profile → prepare → `proposeModel` → `validateSpec` → `migrateSpec` → `prepareForSpec` → `simulate` (and `validateModel` / the worker's `execAssess`). It covers PP-1 (KAT-4.3d), LT-1 (KAT-6d), WP-1, WP-3 (KAT-2.1, 2.3, 2.4), PP-2, PP-4, TP-2, and the other High findings on the samples (WP-2, TP-1/KAT-5.3b, UA-1, PP-3), plus KAT-11 end to end. Every assertion held on 15 seeds. Measured values, and what differs from the text:
- **PP-1:** fitted on 2023–24, the 12-month profit has P5–P95 $526k–$990k and P50 $754k. The 2025 actual of 761,800 has PIT 0.52, the same as the audit's trend model.
- **LT-1:** P(X > 1200) = 8.1% with `block`, and sd 200. At the bundled 900 units, P(X > 900) is 34.5–35.7% across seeds. The audit's 39.2% was from a non-circular block (§13.2), so this check uses [0.30, 0.45].
- **WP-1:** the 9 Q4 deals have an expected total of **$184,450** (the audit rounded it to $184k), and P(> $400k) = 0.54%.
- **TP-2:** at ρ = 0, P(≤ 120 d) is 55.75% for absolute bounds (v1: 55.6%) and **20.6%** for `p5-p95`, with a mean of 129.5. The audit's 31.7% (mean 126) came from the common-k widening, which §13.2 replaced because it cannot hit both percentiles. The test checks 20.6% against a normal approximation to the sum of the widened PERTs (±2 pts) and the mean within 4 SE. The shipped default (`p5-p95`, ρ = 0.3) gives 36.3%, against 52.9% for absolute bounds at the same ρ.
- **KAT-5.3b through the chain:** this runs with 100k trials, because ±0.15 on the mean is only about 1 SE at the proposal's 10k trials.
- **Seasonality wording:** when the month-of-year F-test has p < 0.05 but AICc rejects the 11 extra factors, the reason now says "borderline … too little history" instead of "too weak". This happens on monthly_financials revenue after the KAT-11 one-off adjustment (p ≈ 0.04).
- **`flowOrStock`:** "by the end of" is now a flow (contract §7.8).

### 13.4 Wave 4: plain-language strings and sign-off (statistician, 2026-11-29)
Strings (data-context.md §9, copy.md §1):
- `dependenceNote` follows `results.drivers.shared`: "Deals move together, so they share credit for the result." For groups it reads "Deals, especially those with the same {column}, move together, …", and for variables "Your inputs move together, …". The ρ values stay in the spec (`dependence.strength`, `withinGroup`, `matrix`) for More details. A repaired matrix points to "How inputs behave" without the size of the change (as `check.c21.repaired` does).
- `analyzeSeries` reasons drop "p ≈", "lag-1 correlation", "linear model" and "shrunk by n%". The numbers remain in `seasonalP`, `seasonalF`, `ar1` and `tStat`.
- `fitInput.chosenBecause` drops the "AICc: …" list (the scores stay in `aicc` and `alternatives[].deltaAicc`) and "Student-t" ("bell curve with wider tails").
- Grade reasons: see §8.4a. The `holdoutSkipped` texts are shortened so that "We had no history to test the model against: {why}" stays near 20 words.

**Sign-off.** I have reviewed every number the engine shows against this standard. `npm run typecheck` and `npm test` are green: all KATs in §13 plus `pipeline.test.ts` (PP-1/KAT-4.3d, LT-1/KAT-6d, WP-1, WP-2, WP-3, PP-2 engine path, PP-3, PP-4, TP-1/KAT-5.3b, TP-2, UA-1, KAT-11 engine path). Status → **implemented**. Two items remain, both owned elsewhere and in progress: the frontend's PP-2 UI fix (an edited distribution must reach the run, and the notice must show) and the proposer's KAT-11 assumption lines (the one-off adjustment written into `spec.assumptions`). Neither changes an engine number. Contract follow-up for the architect: add `verdict?: "small" | "large"` to `SimulationResult.stress`, and `details?: string[]` to `ValidationReport`. Both are already produced at runtime.

## References
- Anderson, T. W. & Darling, D. A. (1954). A test of goodness of fit. *JASA* 49, 765–769. Stephens, M. A. (1974). EDF statistics for goodness of fit. *JASA* 69, 730–737. D'Agostino & Stephens (1986), *Goodness-of-Fit Techniques*, ch. 4 (modified A*² critical values 0.752 / 1.035).
- Burnham, K. P. & Anderson, D. R. (2002). *Model Selection and Multimodel Inference*, 2nd ed. (AICc, Δ ≤ 2 rule).
- Minka, T. (2002). Estimating a Gamma distribution (Newton update for k).
- Silverman, B. W. (1986). *Density Estimation for Statistics and Data Analysis*, §3.4.2 (bandwidth), §6.4.1 (shrunk smoothed bootstrap).
- Rubin, D. B. (1981). The Bayesian bootstrap. *Ann. Statist.* 9, 130–134.
- Gelman, A. et al. (2013). *Bayesian Data Analysis*, 3rd ed., §3.2 (normal with Jeffreys prior, t predictive).
- Iglewicz, B. & Hoaglin, D. (1993). *How to Detect and Handle Outliers* (modified z > 3.5). Tukey, J. W. (1977). *Exploratory Data Analysis*.
- Hyndman, R. J. & Athanasopoulos, G. (2021). *Forecasting: Principles and Practice*, 3rd ed. (residual bootstrap prediction intervals, MASE, rolling-origin evaluation). Hyndman & Koehler (2006). Another look at measures of forecast accuracy. *IJF* 22.
- Künsch, H. R. (1989). The jackknife and the bootstrap for general stationary observations (block bootstrap).
- Higham, N. J. (2002). Computing the nearest correlation matrix. *IMA J. Numer. Anal.* 22, 329–343.
- Vasicek, O. (2002). The distribution of loan portfolio value. *Risk* 15(12) (one-factor Gaussian latent).
- Iman, R. L. & Conover, W. J. (1982). A distribution-free approach to inducing rank correlation. *Commun. Stat.* B11.
- Fieller, E. C., Hartley, H. O. & Pearson, E. S. (1957). Tests for rank correlation coefficients I. *Biometrika* 44.
- Acklam, P. J. (2003). An algorithm for computing the inverse normal CDF. Press et al. (2007). *Numerical Recipes*, 3rd ed., §6.2, §6.4 (incomplete gamma and beta).
- Silver, E. A., Pyke, D. F. & Thomas, D. J. (2017). *Inventory and Production Management in Supply Chains*, 4th ed. (lead-time demand variance, cycle service level, fill rate).
- Lichtenstein, S., Fischhoff, B. & Phillips, L. D. (1982). Calibration of probabilities. In *Judgment under Uncertainty*. Hubbard, D. W. (2014). *How to Measure Anything*, 3rd ed. Vose, D. (2008). *Risk Analysis*, 3rd ed. (overconfident ranges, correlation in cost and schedule risk).
- James, W. & Stein, C. (1961). Estimation with quadratic loss (positive-part shrinkage).
