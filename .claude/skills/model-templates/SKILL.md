---
name: model-templates
description: The library of Monte Carlo model families the proposer chooses from and how each maps to columns. Use when proposing or extending model types.
---

# Model templates
1. **Weighted pipeline / risk register** (rows): amount × Bernoulli(probability) [× Normal(1, cv)], sum. Signals: probability column + amount column.
2. **Three-point estimate roll-up** (rows): PERT or triangular(low, mode, high) per row, sum. Signals: low/mode/high triple. Use for durations, costs.
3. **Uncertain-amount roll-up** (rows): Normal(value, cv·value) per row, sum. Signals: one amount column, no probability. Default cv 10%.
4. **Period projection** (variables): fit each relevant column, evaluate expression per period, sum over horizon. Signals: period/date column + numeric columns; question mentions "next N months/weeks".
5. **Lead-time demand / stockout** (variables): demand per day × lead time (sampled), compare to stock target (below). Signals: demand + lead time columns.
6. **Single-metric distribution** (variables): fit one column, horizon 1 — fallback when nothing else fits.
Each template yields parameters with defaults; the user can always switch distribution per input.
