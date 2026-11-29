---
name: data-visualization
description: Specify and build charts for simulation results — histogram, percentile tiles, tornado sensitivity, convergence. Use for any chart.
---

# Results visualization
- **Histogram**: 40 bins, rounded-top bars; bars beyond the target tinted accent, others neutral `#A9B4C6`; vertical target line with label; x-axis 4–5 formatted ticks; `role="img"` + `aria-label` summarising the shape.
- **Metric tiles**: answer first (P(target)), then median, P5, P95; tabular numbers; compact currency ($372k).
- **Tornado**: top 6 inputs by |Spearman ρ| with the output, sorted, bar length = |ρ|, label + signed value.
- **Convergence** (advanced): running mean ± 1.96·SE vs trials.
Prefer plain SVG (no chart lib) so it inherits tokens and stays light. Colors differ in lightness, not hue alone.
