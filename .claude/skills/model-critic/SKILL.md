---
name: model-critic
description: Run the automatic model critic on every proposed or edited ModelSpec — 32 checks (insufficient data, missing/outliers/duplicates/mixed scales, poor fit, extrapolation, seasonality without cycles, correlation ignored, probabilities not summing, units and granularity mismatch, stock summed as flow, target outside simulated range, contradicted assumptions, convergence) each with a rule, severity, plain-language message and an optional one-click fix. Use whenever a model is proposed, edited or run.
---

# Model critic (`src/engine/critic.ts`; full table in spec §9)

```ts
critique(spec, dataset, prep, fits, validation?, result?) → CriticFinding[]
CriticFinding { id: "C-01"…; severity: "info" | "warn" | "critical"; message; inputs?; fix?: { label; patch } }
```
When it runs:
- Checks that need no result run on proposal and on every edit (debounced).
- Checks that need a result (C-16, C-26, C-30) run after each run.

## Checks (rule → severity)
| ID | Check | Rule | Severity |
|---|---|---|---|
| C-01 | Too little data | n < 3 | crit |
| | | n < 8 | warn |
| | | n < 30 with parameter uncertainty off | warn |
| C-02 | Too short for trend or seasonality | below the minimum | warn |
| C-03 | Missing values | > 5% | warn |
| | | > 30% | crit |
| | | A required rows-model cell is missing. List the expected-value impact. | warn |
| C-04 | Influential outlier | moves the result by > 10% | warn |
| C-05 | Magnitude typo | > 10 × p95 and \|z\| > 3.5 | warn |
| C-06 | Mixed probability scale | rescaled per value | warn |
| C-07 | Inconsistent three-point | low ≤ mode ≤ high violated | warn |
| C-08 | Impossible sign | a negative in a non-negative column | warn |
| C-09 | Duplicates | duplicate rows or keys | warn / info |
| C-10 | Probabilities don't sum | exclusive scenario probabilities ≠ 1 ± 0.01 | crit |
| C-11 | Poor fit | AD verdict poor on a key input | warn |
| C-12 | Empirical can't extrapolate | the target or horizon is beyond history | info |
| C-13 | Irregular time axis | uneven date spacing | crit |
| C-14 | Extrapolation | h > n/2 | warn |
| | | h > n | crit |
| C-15 | Seasonality requested | fewer than 2 cycles | warn |
| C-16 | Clipping | > 1% of draws at a bound | warn |
| C-17 | Serial-tasks assumption | an owner column exists | info |
| C-18 | Fragile difference | residual ρ > 0.8 | info |
| C-19 | Stock summed as flow | a stock column with `sum` | warn |
| C-20 | Correlation ignored | a material pair drawn independently, or rows at ρ = 0 | warn |
| C-21 | Matrix repaired | an entry changed by > 0.05 | info |
| C-22 | Block length | lead time > n/4 | warn |
| C-23 | Repeated per-order field | a per-order value repeated on daily rows | info |
| C-24 | Window but no date column | the question names a window with no date to filter on | warn |
| C-25 | Assumed spread | the spread has no data source | warn, and the grade is capped at C |
| C-26 | Target outside simulated range | target outside [P0.1, P99.9] | warn |
| C-27 | Units mismatch | ± across units, or target unit ≠ output unit | crit |
| C-28 | Granularity mismatch | question finer than the data | warn |
| C-29 | Trend ignored | trend off while the trend test is significant | warn |
| C-30 | Convergence | half-width > 1 point | info |
| C-31 | Stated assumption contradicted by data | e.g. "no trend" with a significant trend, "independent" with C-20, "bell curve" while bootstrapping | warn |
| C-32 | Probability clamped at 1 | p × multiplier > 1 | info |

## Writing messages
- Plain words. Name the column and the row. Give the size of the effect ("worth $27,750 in expected value", "moves the result by 12%").
- End with what to do. Offer a `fix` patch when one exists: turn on parameter uncertainty, set the trend to linear, switch to empirical, set aggregate to last, set correlation to low.
- Never block a run. Critical findings grade the model C and appear first.

## Units
Walk the expression AST:
- + and − need equal units.
- × and ÷ compose them (units/day × days = units).
- A bare number is unitless.

## Tests
- Each check has a minimal fixture that triggers it and a clean fixture that doesn't.
- The bundled samples under the v2 defaults raise no warn or critical findings, except C-25 for uncertain-amount.
- The v1 audit cases trigger their finding:
  - a `70` in the probability column → C-06
  - a blank probability → C-03
  - duplicated rows → C-09
  - "no trend" on monthly_financials → C-31
  - "this quarter" with no window applied → C-24 or the window filter
