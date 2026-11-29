---
name: integration-review
description: Integrate and verify specialist output — read diffs, run typecheck/tests/build, route failures back. Use after each wave of delegated work.
---

# Integration review
1. `git status` / `git diff --stat` — confirm only the expected files changed.
2. Run `npm run typecheck`, `npm test`, `npm run build`. Capture output.
3. Check boundaries: `src/engine` and `src/data` import no React; no secrets in `src/`; Claude only called from `netlify/functions`.
4. Smoke the flow (qa-engineer's `e2e-browser-check`) when UI changed.
5. Failures → back to the owning agent with the exact command and error text.
