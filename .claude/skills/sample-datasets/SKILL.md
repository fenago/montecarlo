---
name: sample-datasets
description: The four bundled sample datasets, their shapes and the question each demonstrates. Use when adding, changing or testing samples.
---

# Sample datasets (`public/samples/`)
| File | Rows | Model kind | Demo question |
|---|---|---|---|
| sales_pipeline.csv | deal, stage, amount, win_probability, close_month | rows (Bernoulli × amount) | What's the chance we close more than $400,000 this quarter? |
| project_estimates.csv | task, owner, optimistic_days, most_likely_days, pessimistic_days | rows (PERT, sum) | How likely are we to finish within 120 days? |
| monthly_financials.csv | month, revenue, expenses, new_customers | variables (profit = revenue − expenses, 12 periods, sum) | What will total profit be over the next 12 months? |
| inventory_demand.csv | date, units_demanded, lead_time_days | variables (demand over lead time vs stock) | What's the risk of a stockout if we hold 900 units? |
Keep values realistic and varied (skew, a few outliers). Each sample lists its question in `src/data/samples.ts`.
