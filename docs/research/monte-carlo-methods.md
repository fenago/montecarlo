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

## 4. Models (`simulate.ts`)
- **Rows model.** In each trial, each row draws a base and an occurrence.
  - Base: three-point (PERT or triangular), or amount × max(0, 1 + cv·Z).
  - Occurrence: Bernoulli(clamp(p × multiplier, 0, 1)).
  - The trial's result is the sum of base × occurrence over all rows.
  - Rows with missing needed cells are skipped.
  - In a probability column, if any value is greater than 1, the whole column is read as percentages and divided by 100.
- **Variables model.** Each trial runs `horizon` periods. In each period every input is drawn: independently, or by resampling a whole historical row (`bootstrapRows`), which keeps the correlations between columns. The safe expression parser (no `eval`) then computes the period value, and the periods are combined with sum, mean, last, min or max. A non-finite value, such as a division by zero, stops the run with a readable error.

## 5. Outputs and convergence
- **Summary statistics.** Mean, sd (n−1), min and max. Percentiles use linear interpolation between order statistics (Hyndman–Fan type 7).
- **Standard error of the mean:** SE = sd/√n.
- **P(target).** "Above" counts X > v. "Below" counts X ≤ v. The standard error of an estimated probability p̂ is √(p̂(1−p̂)/n). At the default n = 10,000 this is at most 0.005, so a 95% interval is about **±1 percentage point**. That is the "±1% at 10k trials" rule of thumb. To halve the error you need four times the trials.
- **Trials** are clamped to [100, 200,000]. Progress is reported about every 5%.
- **Histogram.** 40 equal bins between the 0.5th and 99.5th percentiles. Values outside that span are counted in the end bins. If the output is constant, the span is widened by ±1% of the value, or ±0.5 when the value is 0.

## 6. Sensitivity
- **Method.** Spearman rank correlation ρ between each input's per-trial value and the output. This is the Pearson correlation of the ranks, with tied values given their average rank. It is computed on the first ≤ 20,000 trials; trials are independent, so these are a random subsample.
  - For a rows model, the input is each row's contribution, for the 12 rows with the largest |expected contribution|.
  - For a variables model, the input is the mean of that input's draws across the trial's periods.
- **Ranking.** Inputs that never vary are dropped, and the rest are sorted by |ρ|.
- **Reading the result.** ρ measures monotone association, not each input's share of the variance. When inputs are correlated, for example under `bootstrapRows`, the credit is spread between them.

## 7. Limitations and assumptions
- Inputs are **independent** unless `bootstrapRows` is used. There is no correlation matrix or copula, so independent sampling can understate the spread when inputs really move together.
- Truncation at 0 uses max(0, x), which piles probability onto 0 (see §2).
- Amount noise is symmetric before it is truncated, so for large cv the mean sits slightly above the amount.
- The empirical bootstrap never goes beyond the values seen in the data.
- Rows are independent of each other. In real pipelines, deals may close or slip together.
- Results are only as good as the data and the chosen formula. Monte Carlo propagates uncertainty in the inputs; it does not check whether the model is right.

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
