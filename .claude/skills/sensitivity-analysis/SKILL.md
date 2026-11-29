---
name: sensitivity-analysis
description: Compute and explain which inputs drive the simulated output (rank correlation / tornado). Use after a run to build the 'what drives the result' panel.
---

# Sensitivity
- For each stored input series xᵢ and output y: Spearman ρ = Pearson correlation of ranks (average ranks for ties). Use ≤ 20k trials subsample for speed.
- Report top 6 by |ρ| with sign; label as "drives the result up/down".
- Plain-English line: "Whether <top input> happens matters more than anything else."
- Caveat for strongly correlated inputs: rank correlation spreads credit; note it under "Assumptions".
