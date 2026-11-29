---
name: orchestrate-build
description: Plan a Monte Carlo Studio change as tasks owned by specialist agents, with dependencies and a verification step. Use at the start of any multi-agent request.
---

# Orchestrate a build
1. Restate the goal and the user-visible outcome in one sentence.
2. Read `docs/agents/ROSTER.md` and `docs/architecture/overview.md`.
3. Split into tasks; each task has **one owner**, inputs, outputs (files), and a check.
4. Order by dependency. Default pipeline:
   `architect (contract) → ux-designer (flow+copy) → ui-designer (look) → data-engineer ∥ monte-carlo-statistician ∥ ai-model-proposer → frontend-engineer → qa-engineer → devops-engineer`
5. Launch tasks with no unmet dependencies **in parallel** (multiple Agent calls in one message).
6. After each wave, run `integration-review`. Loop failures back to the owner.
7. Finish with a short report: done / verified how / open items.

Anti-patterns: two agents editing one file; skipping UX review for user-facing work; letting an agent change `src/engine/types.ts` without the architect.
