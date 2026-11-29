# 0004. Contract v2 for robust modelling
Date: 2026-11-29   Status: Accepted

## Context
The statistician's audit (`docs/research/model-audit.md`) found four Critical and six High flaws in v1: no trend in projections (22% low on the sample), lead-time demand as a product instead of a sum, close dates ignored, one bad cell switching the template, no parameter uncertainty, everything independent, three-point bounds read as hard limits, no validation and no data preparation. Dr. Lee requires every model to meet expert-level standards. `docs/research/robust-modeling.md` specifies the fix as a seven-step pipeline (prepare → structure → fit → dependence → simulate → validate → critic), and `docs/ux/data-context.md` adds a Data-step context box, column settings, a quality grade and one-click checks. Constraints: browser-first, pure and testable modules, the simulation stays in the worker, the matchup work and the re-theme continue in parallel, and `npm run typecheck && npm test` must pass on every merge.

## Decision
1. **Bump `SPEC_VERSION` to 2** and extend `src/engine/types.ts` with one type per concept rather than overlapping ones:
   - `DataContext`, where a `HintEntry` is both the structured hint and its "We'll use this" line. The UX `understood` list and the statistician's `ContextHint` merge into this one type.
   - `PrepOptions`. The UX `PrepOptions` and the statistician's `PrepSettings` are the same object, held in `DataContext.prep` and copied into `ModelSpec.prep`.
   - One `Dependence` for every model kind. The UX "Auto" mode is `source !== "user"`, not a method.
   - `PrepReport`. Its single `changed[]` list replaces separate imputed, capped and rescaled lists.
   - `FitReport`. It also carries the UX sparkline histogram, the alternatives and a `SeriesSummary`.
   - `ValidationReport`, holding grade, reasons and holdout.
   - `CriticFinding`. It has the UX `severity` ("fix" | "info") plus `caps` ("B" | "C"), so that the statistician's warn/critical levels drive the grade without a second severity scale. Each fix is a typed `SpecPatch` (dot-path sets), and undo is the inverse patch.
2. **The spec holds settings and the Proposal holds evidence.** Reports are derived and recomputed. They are never stored in `ModelSpec`, so a spec plus the raw file always reproduces a result and no stored artefact can go stale. Time-series fits (`analyzeSeries`) are deterministic and are recomputed in the worker. The spec stores only the trend/seasonality settings and which inputs are series.
3. **Preparation is part of every run.** `simulate` receives `prepareForSpec(raw, spec)`, never the raw file. `prepare` lives in `src/data` (data-engineer), and only the worker and services orchestrate it, so pure engine modules still don't import `src/data`.
4. **A single fitting entry point.** `fit.ts#fitInput` replaces both `fitDistribution` and the proposer's `defaultDistribution` (audit FIT-1).
5. **Migration through `migrateSpec` → `CanonicalSpec`.** Every consumer reads the canonical form, so producers and consumers migrate in separate waves. Migration *preserves* v1 modelling judgements: independence, absolute bounds, no parameter uncertainty and exact trials, so that a saved model re-runs the same and the critic then flags those judgements. It *fixes* only mechanical defects: `truncateAtZero` becomes proper truncation, and the v1 lead-time product becomes `compound` (ADR 0005). New specs get the v2 defaults from `V2_DEFAULTS` in the proposers.
6. **Defaults confirmed by Dr. Lee (2026-11-29)**, each stated as an assumption and adjustable:
   - three-point optimistic/pessimistic are read as **P5/P95** (`boundsMeaning: "p5-p95"`; also "absolute", "p10-p90");
   - default correlation **ρ = 0.15** for pipelines and **0.3** for three-point and amount roll-ups, with a slider and a stress band at independent (ρ = 0) and strongly linked (ρ = 0.5).
7. **Staged widening.** Adding union members (gamma, studentT, compound) breaks exhaustive switches in files that are being edited concurrently. Those members therefore live in `DistributionV2` / `ModelDefV2` until a single architect "contract flip" at the start of wave 2.

## Consequences
- Good: every audit finding has a typed home and a known-answer test. Results become reproducible from the spec plus the raw data, which keeps the Supabase phase-2 seam clean: save raw uploads and specs, recompute everything else. Producers and consumers can land in any order within a wave.
- Bad: a temporary dual shape. There are optional v2 fields, deprecated v1 fields, `CanonicalSpec` next to `ModelSpec`, and `*V2` aliases. Every shim is tagged `v2-shim` and listed in `contract.md` §4 with its removal wave. Recomputing series fits on each run costs a little CPU (OLS on n ≤ a few thousand, negligible).
- Follow-ups:
  - the wave-2 contract flip;
  - wave-4 removal of the shims;
  - phase 2: mixture/zero-inflated and scenario hints, `recency` weighting, critical-path dependencies for three-point;
  - calibration against an external outcome history.
- No new dependencies. All the numerics (Acklam, incomplete gamma/beta, Higham) are small, pure functions with known-answer tests.

## Alternatives
- **Store fits and reports in the spec** (as the statistician's draft proposed `VariableInput.fit` and `timeSeries.fitted`). Rejected: it duplicates derived data, goes stale after a prep change and bloats saved models.
- **Separate UX and statistician types** (`ModelQuality` + `ValidationReport`, `ModelCheck` + `CriticFinding`, `understood` + `hints`). Rejected: they overlap, and the UI would need adapters.
- **Big-bang v2 with all fields required.** Rejected: it breaks typecheck in files owned by agents working concurrently, and it blocks parallel waves.
- **Migration that applies v2 defaults** (ρ, P5/P95). Rejected for saved models: it silently changes old answers. The critic and grade surface those judgements instead, and one click applies the v2 default.
