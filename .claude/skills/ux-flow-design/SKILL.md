---
name: ux-flow-design
description: Design user journeys and screen flows for Monte Carlo Studio, using progressive disclosure and one decision per step. Use before building any new screen or step.
---

# UX flow design
Core journey: **Data → Question → Proposed model → Controls → Run → Results**.
For each step define: user goal, primary action (one), secondary actions, empty / loading / error / success states, what the user must understand to proceed, and the exit to the next step.
Heuristics: defaults that already run; show the model in words before showing knobs; never show a blank chart; results lead with the answer to *their* question ("38% chance of beating $400k"), then the distribution, then drivers.
Output: update `docs/ux/journeys.md` with a step table and acceptance criteria "A user can…".
