# 0007. Pure engine modules may import `src/data/dates.ts`; nothing else in `src/data`
Date: 2026-11-29   Status: Accepted

## Context
The contract (§1, §6) says pure engine modules never import `src/data/**`, so the engine stays testable without the data layer and only the orchestrators (`worker.ts`, `src/services/*`) run `prepare`. Contract §7.11 also asks for **one** window-comparison helper shared by the proposer and `prepareForSpec`, so "this quarter" means the same rows in both places. That helper landed as `inWindow` in `src/data/dates.ts`, and `src/engine/propose.ts` imports it, which breaks the rule as written.

`dates.ts` is pure: no React, no DOM, no I/O. Its only import is `import type { Granularity } from "../engine/types"`. It has no dependency on `prepare`, `profile` or `parse`.

## Decision
Keep `dates.ts` where it is and make it a named exception. Pure engine modules may import `src/data/dates.ts`, and no other module in `src/data`. To keep the exception safe, `dates.ts` must:
- stay pure (no React, DOM, I/O or module state);
- import from `src/engine` with `import type` only, so there is no runtime cycle;
- import nothing else from `src/data`.

The data-engineer owns the file. Changes to `inWindow` semantics (contract §7.11, coarser-precision comparison, unparseable = out) go through the architect, because the proposer, `prepareForSpec` and `simulate` must agree.

## Consequences
- No import changes for anyone. `propose.ts` is compliant as it stands.
- Any other `src/engine/* → src/data/*` import is still a boundary violation (the worker is exempt as an orchestrator).
- Follow-up for the statistician: `simulate.ts#setupRows` re-filters `model.window` with its own `boundDay`/`parseTimeValue` (day precision, and it keeps unparseable dates). That disagrees with §7.11 in edge cases, such as a month cell against a mid-month `start`. It should call `inWindow`, which this ADR allows, or drop the second filter, because `prepareForSpec` has already applied the window.

## Alternatives
- **Move it to `src/engine/dates.ts`.** This is the cleaner layering, but `profile.ts`, `prepare.ts`, `propose.ts` and `dates.test.ts` (three owners) would all need their imports changed during the final wave, for no behaviour change. It is still the better home if the file grows. If someone takes that on, it is a pure move plus re-export.
- **Duplicate the helper in the engine.** Rejected. Duplication is how the §7.11 drift between `prepare.ts` and `propose.ts` happened in the first place.
