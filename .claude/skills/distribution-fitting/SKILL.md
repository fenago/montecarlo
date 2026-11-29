---
name: distribution-fitting
description: Choose and fit a default probability distribution to a column of data. Use when turning historical values into a random input.
---

# Distribution fitting (`src/engine/fit.ts`)
Given numeric values x (n ≥ 2):
- n < 8 → triangular(min, median, max) — honest about scarce data.
- all x ≥ 0 and skewness > 0.75 → lognormal by moments: σ² = ln(1 + s²/m²), μ = ln m − σ²/2.
- n ≥ 30 and shape irregular (|skew| > 1.5 or bimodal) → empirical bootstrap.
- else → normal(mean, sd), truncated at 0 if all x ≥ 0.
Always record why in `assumptions` ("revenue looks right-skewed, so we used a lognormal"). Expose the parameters as sliders with a range of ±50% around the fitted value (sd: 0 → 2×).
Correlation: if two inputs have |Pearson r| > 0.3, default to sampling whole historical rows (bootstrap) or note independence as an assumption.
