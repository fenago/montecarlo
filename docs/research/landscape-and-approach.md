# Monte Carlo on any structured data — landscape and approach

Owner: research-librarian · Last checked: 2026-11-29

## The problem
People have a spreadsheet and a question ("will we hit $400k?", "will we finish in 120 days?"). Traditional Monte Carlo tools assume they already know how to build a model: pick inputs, assign distributions, wire formulas, run. Monte Carlo Studio inverts that: **the data's structure suggests the model**, the user's question sets the output and the target, and the user only confirms and tunes.

## What exists today
| Product | Form | What it does well | Gap for our users |
|---|---|---|---|
| @RISK (Lumivero) | Excel add-in | Deep distribution library, works inside existing models | You must build the model yourself; desktop Excel; ~€2.9–3.5k/yr per seat |
| Analytic Solver (Frontline) | Excel add-in + web | Simulation + optimisation from the makers of Excel Solver | Same modelling burden; ~$2.5k/yr |
| Crystal Ball (Oracle) | Excel add-in | Long-established, Oracle integration | Reported as legacy / limited new sales |
| ModelRisk (Vose) | Excel add-in | Advanced risk modelling, copulas | Expert-oriented |
| MonteSheet | Google Sheets add-on | Fast, private, in-browser | Still formula-driven modelling |

Common thread: powerful engines, but **the user designs the model**. None start from "here is my data and my question".

## Our approach
1. **Profile** every column: type (number, currency, probability, date, category…) and *role hints* from names and values (amount, probability, low/most-likely/high, period, quantity, duration).
2. **Parse the question**: target number, direction (above/below), horizon ("next 12 months"), mentioned columns.
3. **Match a model template** (see `.claude/skills/model-templates`):
   - *Weighted pipeline / risk register* — rows with a probability and an amount (each item happens or not).
   - *Three-point roll-up* — rows with low / most-likely / high (PERT), summed (project durations, cost estimates).
   - *Uncertain-amount roll-up* — rows with one amount, each ± a variability.
   - *Period projection* — a time series; fit each column, evaluate an expression per period (e.g. revenue − expenses), aggregate over a horizon; optional row bootstrap to keep correlations.
   - *Lead-time demand* — demand × lead time vs stock (stockout risk).
   - *Single metric* — fallback: fit one column.
4. **Explain in plain English** and list assumptions; the user accepts or rephrases.
5. **Generate controls** from the spec (trials, target, variability, probability adjustment, horizon, sampling, and a distribution editor per input) with defaults fitted from data, so the first run needs zero tuning.
6. **Simulate in a Web Worker** (seeded, reproducible), then answer the question first (probability of meeting the target), then show the distribution, percentiles, and what drives the result (Spearman rank sensitivity).

Two proposers share one contract (`ModelSpec`): a deterministic heuristic (offline, always available, tested) and Claude via a Netlify Function for messier data and questions. Claude only makes the judgement calls (template, columns, expression, explanation); the server builds and validates the final spec with the same builders, so a bad answer can never reach the engine.

## Why "any structured data" is tractable
Most business tables fall into a handful of shapes — lists of uncertain items, three-point estimates, time series, and inventory/flow — and those shapes are recognisable from column names and value ranges. When the shape isn't clear, the single-metric fallback still gives an honest answer, and the low-confidence badge plus alternatives tell the user so.

## Limitations (state them in the UI)
- Inputs are independent unless row bootstrap is chosen.
- History is assumed to represent the future (no trend extrapolation in v1).
- Normal draws on non-negative quantities are truncated at zero.
- Demand-over-lead-time uses one representative daily demand per trial (overstates variance slightly).

## Sources
- Lumivero, @RISK product page — https://lumivero.com/products/atrisk/
- Vose Software, "Top 5 Risk Analysis Add-Ins for Excel (2026)" — https://www.vosesoftware.com/Risk-In-Excel/Five-Best-Risk-Analysis-Add-Ins-for-Excel.php (vendor-authored; weigh accordingly)
- Wikipedia, "Comparison of risk analysis Microsoft Excel add-ins" — https://en.everybodywiki.com/Comparison_of_risk_analysis_Microsoft_Excel_add-ins
- MonteSheet (Google Workspace Marketplace) — https://workspace.google.com/marketplace/app/montesheet/614819374970
- Methodology details: `docs/research/monte-carlo-methods.md`
