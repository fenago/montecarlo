# Monte Carlo methods used in Monte Carlo Studio

Owner: monte-carlo-statistician · Code: `src/engine/{rng,distributions,fit,expression,simulate}.ts`
Last checked: 2026-11-29

## 1. Random numbers
- **Uniforms:** mulberry32, a 32-bit counter-based generator. It is tiny, fast and seedable, so the same `spec.seed` always gives exactly the same samples. Its period of 2³² is far more than a run needs (at most 200,000 trials × a few hundred draws each). It is **not** cryptographic, and it is not meant for runs of billions of draws.
- **Normals:** Box–Muller transform, caching the second value. We use `u₁ ∈ (0,1]` so `ln u₁` is always finite.
- Seeds that are not integers are hashed (FNV-1a), so 0.5 and 0.25 give different streams.

## 2. Samplers (`distributions.ts`)
| Distribution | Method | Notes |
|---|---|---|
| Normal(μ, σ) | μ + σ·Z | σ ≤ 0 means the value is fixed at μ. `truncateAtZero` returns **max(0, x)**, which puts a point mass at 0. It is not a re-normalised truncated normal. This simplification is only acceptable when P(X<0) is small. With it, the mean becomes μΦ(μ/σ)+σφ(μ/σ) (see `distributionMean`). |
| Lognormal(mean m, sd s) | exp(μ + σZ) | Parameterised by the **arithmetic** mean and sd so the sliders read in data units: σ² = ln(1 + s²/m²), μ = ln m − σ²/2. If m ≤ 0 we fall back to Normal(m, s). |
| Triangular(a, c, b) | Inverse CDF: u < (c−a)/(b−a) → a + √(u(b−a)(c−a)), otherwise b − √((1−u)(b−a)(b−c)) | Mean (a+c+b)/3. |
| PERT(a, m, b), λ = 4 | a + (b−a)·Beta(α, β), with α = 1 + 4(m−a)/(b−a) and β = 1 + 4(b−m)/(b−a) | Mean (a + 4m + b)/6. Beta = X/(X+Y) with X, Y gamma variates drawn by Marsaglia–Tsang. PERT puts less weight on the tails than the triangular, which is why it is the default for three-point estimates (Vose). |
| Uniform(a, b) | a + (b−a)u | |
| Empirical(column) | Bootstrap: draw one non-missing value of the column at random | Keeps the real shape, including skew and several peaks. It never produces a value outside the history. |
| Bernoulli(p) | u < p | Used for "does this row happen". |

How bad parameters are handled: the samplers fix them instead of throwing. If min > max, the two are swapped. The mode is clamped into [min, max]. If min = max, the value is fixed.

## 3. Default fits (`fit.ts`)
1. n < 8: Triangular(min, median, max). This is honest about how little data there is.
2. All values ≥ 0 and skew > 0.75: lognormal, fitted by moments.
3. n ≥ 30 and the shape is irregular: empirical bootstrap. "Irregular" means |skew| > 1.5, or Sarle's bimodality coefficient > 0.6. That coefficient is 0.555 for a uniform, so we use a slightly higher cut-off.
4. Otherwise: Normal(mean, sd), truncated at 0 when every value is ≥ 0.

`suggestRange` sets slider bounds. They run from min(0, min) (or about 2× a negative min) up to about 2× max, rounded outward to 1/2/2.5/5 × 10ᵏ.

## 4. Models (`simulate.ts`, v2)
`simulate` calls `migrateSpec` first, so v1 specs run with their v1 judgements (independence, absolute bounds, no parameter uncertainty) and the two mechanical v1 defects fixed (proper truncation instead of `max(0, x)`, and lead time as a compound sum instead of demand × lead time). Full rules: `robust-modeling.md` §5–§8; wave-2 decisions: §13.2.
- **Rows model.** Per trial, each row draws an occurrence and a size from a one-factor Gaussian latent: z = √ρ·M + √(ρ_w − ρ)·G_group + √(1 − ρ_w)·ε. The row occurs iff z < Φ⁻¹(p), so each p is kept exactly while the rows move together.
  - Three-point sizes are F⁻¹(Φ(z′)), using the same factor (a bad project is late everywhere). Low and high are read as P5/P95 (or P10/P90) by solving PERT bounds a′ ≤ low and b′ ≥ high whose quantiles hit them, floored at 0 for non-negative quantities. Each draw is multiplied by `estimateBias`.
  - Amounts are multiplied by a mean-preserving lognormal noise (mean 1 − discount, CV `amountNoise.cv`) drawn on a separate factor for pipelines. The expected total therefore stays Σ amount · p · (1 − discount).
  - A close-date window keeps rows dated ≤ end (a bare month means its last day). Slip multiplies p by (1 − slip).
  - Probability cells are read per value (§2.3). p × multiplier is clamped to [0, 1] and the clamped share is reported in `clipped.probability`.
- **Variables model.** Parameters are drawn once per trial for inputs fitted on a column (§3.6: Jeffreys posterior for normal and lognormal, a 200-refit bank for the others, a Bayesian bootstrap for empirical). `auto` means on when n < 30.
  - Series inputs (`timeSeries.series`) are projected as trend + season + residual. β* is drawn per trial, with the draws correlated across series like their residuals.
  - The residuals of the series share one past time index τ per period, which keeps their detrended correlation. They are independent only when the user chose "independent".
  - Other inputs are drawn independently, through a Gaussian copula (Spearman → Pearson, nearest correlation matrix, Cholesky; u = Φ(z), x = F⁻¹(u) through a z-grid quantile table), or by resampling whole rows. A row resample skips any input whose shape the user pinned.
  - Drift and level hints and the drift knob multiply the periods. `round: true` rounds draws.
- **Compound (lead-time demand).** X = Σ_{d=1}^{L+R} D_d with L drawn per trial (whole days unless `leadTime.round` is false; a fractional last day counts pro rata). Daily demand is drawn three ways:
  - `iid`: from its distribution.
  - `block`: as a circular block of L consecutive historical days.
  - `ar1`: from AR(1) on ln(1 + D), started from the last day.
  Negative daily draws are clamped at 0 and reported in `clipped`.

## 5. Outputs and convergence
- **Summary statistics.** Mean, sd (n−1), min and max. Percentiles use linear interpolation between order statistics (Hyndman–Fan type 7).
- **Standard error of the mean:** SE = sd/√n.
- **P(target).** "Above" counts X > v. "Below" counts X ≤ v. The standard error of p̂ is √(p̂(1−p̂)/n): at most 0.005 at 10,000 trials, so a 95% interval is about **±1 percentage point**. `probabilityCI` is the Wilson score interval, which behaves well near 0 and 1.
- **Percentile CI.** Distribution-free order-statistic interval: ranks Nq ∓ 1.96√(Nq(1 − q)).
- **Convergence and auto-trials.** `trialsForOnePt` = ⌈1.96² p̂(1 − p̂)/0.01²⌉ (9,604 at p̂ = 0.5). With `autoTrials` and a target, the run is extended (same random stream) until the half-width is ≤ 1 point, capped at 100,000 trials.
- **Stress band.** Rows models and copula models also run 2,000 trials at ρ = 0 and at ρ = 0.5, reporting P(target), P5, P95 and sd for each. Both lines use the **same random stream** (common random numbers), so their difference reflects ρ rather than sampling noise. `stressVerdict(stress)` (also attached at runtime as `stress.verdict`) says whether the assumption matters: **large** when P(target) differs by ≥ 5 points, or for a rare event (both chances < 10% or both > 90%) by ≥ 2 points with the smaller tail at least doubled, or when the P5–P95 widths differ by a factor ≥ 1.2. Otherwise **small**. Rationale: robust-modeling.md §5.3a.
- **Service metrics (compound).** These are:
  - the cycle service level and E[(X − s)⁺] at the stock s (the target, or else the reorder point);
  - the fill rate 1 − ESC/Q;
  - the reorder point (the type-1 α-quantile, with an order-statistic CI), the safety stock ROP − E[X], and the textbook z_α·σ_X for comparison.
- **Trials** are clamped to [100, 200,000]. Progress is reported about every 5%.
- **Histogram.** 40 equal bins between the 0.5th and 99.5th percentiles. Values outside that span are counted in the end bins. If the output is constant, the span is widened by ±1% of the value, or ±0.5 when the value is 0.

## 6. Sensitivity
- **Method.** Spearman rank correlation ρ between each input's per-trial value and the output. This is the Pearson correlation of the ranks, with tied values given their average rank. It is computed on the first ≤ 20,000 trials; trials are independent, so these are a random subsample.
  - For a rows model, the input is each row's contribution, for the 12 rows with the largest |expected contribution|.
  - For a variables model, the input is the mean of that input's draws across the trial's periods.
- **Ranking.** Inputs that never vary are dropped, and the rest are sorted by |ρ|.
- **Reading the result.** ρ measures monotone association, not each input's share of the variance. When inputs are correlated, for example under `bootstrapRows`, the credit is spread between them.

## 7. Limitations and assumptions
- Correlation is a model choice: the factor ρ for rows and the copula matrix for variables are stated as assumptions, and the stress band shows how much they matter. Rank-correlation sensitivity spreads credit between inputs that move together (`dependenceNote`).
- Lead time and daily demand are independent in the compound model (a copula between them is not implemented).
- The empirical bootstrap never goes beyond the values seen in the data (the smoothed variant extends it by a kernel).
- Validation holdouts refit the series and every auto-fitted input on the training part, but preparation (outlier fences, imputation) has already run on the full file (`validate.ts` is pure). The leak is small, and it is disclosed.
- Results are only as good as the data and the chosen formula. Monte Carlo propagates uncertainty in the inputs; it does not check whether the model is right. That is what the holdout and the grade are for.

## Sources
- Vose, D. (2008). *Risk Analysis: A Quantitative Guide*, 3rd ed. Wiley. PERT, triangular, bootstrap, and rank-correlation tornado charts.
- Wikipedia, "PERT distribution". https://en.wikipedia.org/wiki/PERT_distribution (α, β and mean formulas verified 2026-11-29).
- Wikipedia, "Beta distribution". https://en.wikipedia.org/wiki/Beta_distribution
- Wikipedia, "Triangular distribution". https://en.wikipedia.org/wiki/Triangular_distribution
- NIST/SEMATECH e-Handbook of Statistical Methods, §1.3.6.6.9 "Lognormal Distribution". https://www.itl.nist.gov/div898/handbook/eda/section3/eda3669.htm
- Wikipedia, "Log-normal distribution" (arithmetic moments ↔ μ, σ). https://en.wikipedia.org/wiki/Log-normal_distribution
- Box, G. E. P. & Muller, M. E. (1958). A note on the generation of random normal deviates. *Ann. Math. Statist.* 29(2), 610–611.
- Marsaglia, G. & Tsang, W. W. (2000). A simple method for generating gamma variables. *ACM TOMS* 26(3), 363–372.
- Hyndman, R. J. & Fan, Y. (1996). Sample quantiles in statistical packages. *The American Statistician* 50(4), 361–365.
- Pfister, R. et al. (2013). Good things peak in pairs: a note on the bimodality coefficient. *Frontiers in Psychology* 4:700.
- Wikipedia, "Spearman's rank correlation coefficient". https://en.wikipedia.org/wiki/Spearman%27s_rank_correlation_coefficient
