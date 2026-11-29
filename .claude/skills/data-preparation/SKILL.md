---
name: data-preparation
description: Clean a dataset before modelling — missing values, outliers (robust z / IQR, on residuals for time series), mixed probability scales, impossible signs, duplicates, minimum sample sizes — and record every change in a PrepReport. Use before fitting any input or building any model.
---

# Data preparation (`src/engine/prepare.ts`; spec: `docs/research/robust-modeling.md` §2)

The rule: **nothing silent.** Never mutate the raw Dataset. Return `{ dataset: cleanedCopy, report: PrepReport }`, and turn every change into a critic finding and an assumption line.

## 1. Missing values
| Use | Default | Alternatives |
|---|---|---|
| A variables-model input | `exclude-from-fit` (fit on the column's non-missing values) | `drop-row`, `impute-median` |
| A required cell in a rows model (amount, p, low/mode/high) | `drop-row`, **reporting the excluded expected value** | `impute-median`, or the group median when there are ≥ 3 rows per group. That is the default for p when ≤ 10% is missing and a group column exists. |
| A time series | `interpolate` linearly over interior gaps of ≤ 2 periods | A longer gap means using the latest contiguous segment if it is ≥ 70% of n, else warn |
| Treat as 0 | only through a context hint | — |

Warn when > 5% is missing, and raise critical when > 30%.

## 2. Outliers
- **Detector:** robust z = 0.6745(x − median)/MAD, flagged when |z| > 3.5. If MAD = 0, use Tukey fences (k = 1.5 mild, 3 extreme).
  - Positive, right-skewed columns (skew > 1): detect on ln x.
  - Time series: detect on the residuals after trend and seasonality. Growth is not an outlier.
- **Action:** `keep` (default; tails are the point of Monte Carlo), `cap` (k = 3 fence or p1/p99), or `exclude`. Exclude only through a hint or a user toggle. In a time series, an excluded value is replaced by its fitted value.
- **Warn** if a flagged value moves the fitted mean or the output mean by > 10%.
- **Possible typo:** v > 10 × p95 and |z| > 3.5. Message: "an extra zero?"

## 3. Scales, signs, consistency
- **Probability columns:** classify *each* value (fraction ∈ [0, 1], percent ∈ (1, 100], invalid).
  - ≥ 90% fractions: convert the stray percents one by one and warn.
  - ≥ 90% percents: convert the whole column ÷100.
  - Otherwise: ambiguous, critical, ask the user.
  - **Never let one cell drop the probability role or change the template.**
- Three-point rows: if low > high, swap them, and clamp the mode into [low, high]. Warn.
- A negative value in an amount, demand or duration column gives a warning.
- Integers with ≤ 30 distinct values are **discrete**. Tell the fitter.

## 4. Duplicates
- With a key (an id or label column, or the date): drop exact duplicate rows and warn. Keep a repeated key with different values, and warn.
- For a time series, aggregate a duplicate period: sum for flows, last for stocks.
- Without a key: keep the rows and report the count at info.

## 5. Minimum n
| Use | Minimum |
|---|---|
| Any fit | 3 (below it, ask for a range) |
| Parameter uncertainty may be turned off | 30 |
| Empirical as default | 30 and ≥ 10 distinct values |
| GOF test meaningful | 8 |
| Correlation | 10 pairs |
| Trend | 8 |
| Seasonality | 2 full cycles |
| Holdout | h_val + 8 |

## 6. Report
```ts
PrepReport { rowsIn, rowsUsed, excluded[{row,column?,reason,expectedImpact?}], imputed[], capped[], rescaled[], outliers[{row,column,value,z,action}], discrete[] }
```

## Tests (known answers)
- A blank p on the $185k / 0.15 deal with `drop-row` lowers the expected total by exactly 27,750 and lists the row. `impute-median` by stage restores 378,900.
- 1..20 plus 500: only 500 is flagged (z ≈ 66). The cap goes to 46.
- One `70` in a 0–1 column becomes 0.70. The template stays the same and the total equals the clean file's.
- 3 exact duplicate rows give 3 drops and an unchanged total.
