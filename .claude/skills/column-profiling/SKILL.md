---
name: column-profiling
description: Profile each column (type, stats, role hints) so a model can be proposed from field structure. Use after ingestion and before proposing.
---

# Column profiling (`src/data/profile.ts`)
For each column compute: inferred `type` (number if ≥ 90% of non-empty values parse; date if ≥ 90% parse as dates; category if distinct ≤ max(12, 5% of n); id if all distinct and text; else text), counts, missing, numeric stats (min, max, mean, sd, p5/p25/p50/p75/p95, skewness), distinct count, top values.
Role hints from name + values:
- `probability`: name matches /prob|chance|likelihood|win|rate|odds/ and values ⊂ [0,1] (or [0,100] with %)
- `low|mode|high`: /min|low|optimistic|best/ · /likely|mode|expected|base/ · /max|high|pessimistic|worst/
- `amount`: currency-like names (/amount|value|revenue|cost|price|sales|deal|budget/)
- `period`: date column or /month|week|day|period|year|quarter/
- `quantity`: /demand|units|qty|quantity|volume|count/
