# Build plan: contract v2 (robust modelling)

Owner: architect · Date: 2026-11-29 · Contract: [`contract.md`](contract.md) · Decisions: [ADR 0004](adr/0004-robust-modeling-v2.md), [ADR 0005](adr/0005-compound-model-kind.md) · Method: `docs/research/robust-modeling.md` (§, KAT ids) · UX: `docs/ux/data-context.md`, `docs/ux/journeys.md` criteria 26–44

## Status (2026-11-29)
| Step | State |
|---|---|
| Wave 0: contract | **done** |
| Wave 1: building blocks | **done** |
| Contract flip | **done** (contract decisions in [`contract.md` §7](contract.md#7-contract-decisions-at-the-wave-2-start-2026-11-29-architect), [ADR 0006](adr/0006-period-index-time-axis.md)) |
| Wave 2: engine on v2 | **done** |
| Wave 3: integration | **done**. `src/engine/pipeline.test.ts` has no `it.todo` left: PP-1, LT-1, WP-1, WP-3, TP-2, PP-4, PP-2 (editing a distribution changes the result) and KAT-11 end to end (the notes reach prep, `notesUsed` and `assumptions`) are all real tests. |
| Wave 4: cleanup | **architect's part done; three owner fixes open.** Contract additions: `SimulationResult.stress.verdict`, `ValidationReport.details`; dates-helper exception ([ADR 0007](adr/0007-shared-dates-helper.md)). After the owners' §4 items: every v2 field is required, `amountCv` / `sampling` / `truncateAtZero` are deleted from the canonical types, `CanonicalSpec = ModelSpec`, `DistributionTypeV2` / `ModelDefV2` are gone, and saved v1 JSON is typed `LegacySpec` for `migrateSpec`. Open (listed by file:line in [`contract.md` §4](contract.md#4-transition-shims-wave-4-status-2026-11-29-after-the-owners-4-items)): `src/data/profile.ts` (`discrete`) and `src/engine/spec.ts` (`amountCv`, `sampling` reads) break typecheck; the `DistributionV2` and `Canonical{Rows,Variables}Model` aliases are still imported by statistician files. |
| Research status | `docs/research/robust-modeling.md` says **implemented** (statistician sign-off §13.4). Its "pending PP-2 / KAT-11" note is now stale: both have landed. |
| Acceptance gate | **pending QA's final pass** (item 2). Architect review (item 3): see below. |

### Architect review (acceptance gate item 3), 2026-11-29
| Check | Result |
|---|---|
| No `v2-shim` left | **Not met yet (2 aliases left).** The deprecated fields and optional v2 fields are gone. Left: `DistributionV2` (`fit.ts`, `distributions.ts`) and `CanonicalRowsModel` / `CanonicalVariablesModel` (`simulate.ts`, `validate.ts`), all statistician-owned find-and-replace. See contract.md §4. |
| No React or DOM in `src/engine` / `src/data` | **Pass.** No React imports and no `document`, `localStorage` or `navigator`. `fetch` appears only in `src/data/samples.ts` and `src/data/sources/collegeFootball.ts` (I/O loaders, not DOM). |
| Only the worker and services import `prepare` | **Pass.** Outside tests, `src/engine/worker.ts` and `src/services/proposeModel.ts` are the only importers. `propose.ts` imports `src/data/dates.ts` only (ADR 0007). |
| Simulation, holdout and stress run only in the worker | **Pass.** `simulate` and `validateModel` are called only in `worker.ts`. `services/runSimulation.ts` runs the same `execRun`/`execAssess` on the main thread only when `Worker` is undefined (tests, SSR). The UI imports cheap pure helpers only: `stressVerdict`, `MAX_TRIALS`/`MIN_TRIALS`, `holdoutVerdict`, `gradeModel`. Note: those imports pull `simulate.ts` and `validate.ts` into the main chunk (660 kB). Code-splitting the constants and helpers into a small module would shrink it. |
| No secrets in the bundle | **Pass.** A production build has no `sk-ant`, `ANTHROPIC_API_KEY`, `service_role` or `api.anthropic.com`. There are no `VITE_*` secrets, and `.env*` is git-ignored. The key is read only in `netlify/functions/propose-model.mts`. |
| Notes leave the browser only with the Claude switch | **Pass.** `proposeModelSmart` returns the local proposal before any POST when `useClaude` is false (`src/services/proposeModel.ts:77`). `context` (notes, non-dismissed hints, columns) is attached only to the Claude POST. No other `fetch` carries notes. Phase-2 note: `spec.context.hints` holds note-derived text, so `SupabaseRepository.saveModel` stores it. That is the user's own data under RLS, but the privacy copy should say so. |

Statistician's wave-1 rule and tolerance changes (`docs/research/robust-modeling.md` §13.1: the lognormal/gamma AICc tie rule, the bimodality guard, Besag–Clifford GOF stopping, log-t only for non-negative quantities, the horizon overhang rule, the log-linear convexity guard, the sequential seasonal F-test, KAT-4.4a checked over replications, KAT-4.5's conditional variance, the empirical bank error, the new normCdf) are **acknowledged** by the architect and are the method of record. Acceptance gate 1 still requires the final §13 note to list every tolerance changed in waves 2–3.

## Decided defaults (confirmed by Dr. Lee, 2026-11-29)
1. **Three-point bounds are read as P5/P95 by default** (`boundsMeaning: "p5-p95"`). The user can switch to hard min/max (`"absolute"`) or P10/P90. Stated as an assumption: *"We read your optimistic/pessimistic as 'only 1 in 20 tasks beats these'…"*.
2. **Small default correlation:** ρ = **0.15** for weighted pipelines, **0.3** for three-point and uncertain-amount roll-ups (`V2_DEFAULTS.correlation`). It is stated as an assumption and has a slider. The results show a stress band at independent (ρ = 0) and strongly linked (ρ = 0.5).

These are not open questions any more. Proposers read them from `src/engine/migrate.ts#V2_DEFAULTS`, and nobody hard-codes them.

## Rules for every wave
- **One owner per file.** Only the listed owner edits a file. Anyone else who needs a change asks the owner (or the architect, for `types.ts` / `migrate.ts`).
- Every merge keeps `npm run typecheck && npm test` green.
- Consumers call `migrateSpec()` and read `CanonicalSpec`. Producers may emit partial v2 until wave 4.
- Statistical tests use a fixed seed and assert within 4 SE. Replication tests use ≤ 300 replications and run in < 5 s, or are marked `@slow`.
- `propose.ts` and `spec.ts` are edited by **sports-analytics-modeler** right now (matchup parts). ai-model-proposer starts on those two files only after that work is committed. Until then it works in its new files (`hints.ts`, `critic.ts`).

---

## Wave 0: contract (architect) — done
| File | Content |
|---|---|
| `src/engine/types.ts` | v2 types; wave 4 made them required (two aliases left, contract.md §4) |
| `src/engine/migrate.ts` + `migrate.test.ts` | `migrateSpec`, `V2_DEFAULTS`, `defaultPrep`, `defaultTimePrefs` |
| `docs/architecture/contract.md`, `adr/0004`, `adr/0005`, this plan, `overview.md` | |

## Wave 1: pure building blocks (all four in parallel; no shared files) — done
| Owner | Files | Deliverable | Known-answer tests |
|---|---|---|---|
| **statistician** | `src/engine/distributions.ts` | `quantile`, `cdf`, `normQuantile`, `sampleTruncatedNormal`, gamma / studentT / smoothed-empirical / discrete-empirical sampling on `DistributionV2` (the v1 `Distribution` switch stays exhaustive until the flip) | KAT-3.4 (N(1,1) truncated at 0: mean 1.2876 ± 0.006, no zeros) · KAT-5.2c (`quantile(cdf(x)) = x`, 1e−6, every family) · 50k-draw mean and variance test for every new sampler |
| statistician | `src/engine/fit.ts` | `fitInput` (§3.1–3.6), `andersonDarling`. Keep `fitDistribution` until wave 4. | KAT-3.2 (lead time: empirical discrete, P(L < 12) = 0) · KAT-3.3a–e (selection rates; the AD fixture; `units_demanded` → lognormal with AICc 1075.6 / 1084.3 / 1119.8) · KAT-3.5 (n = 5, 90% predictive covers 90 ± 0.6%) · KAT-3.6 (parameter-draw helper: variance 1.414 ± 0.02) |
| statistician | `src/engine/timeseries.ts` (new) | `analyzeSeries`, `detectGranularity`, `parseHorizon`, `periodsPerYear`, `flowOrStock` | KAT-4.2 (`parseHorizon("next quarter","month") = 3`, "next month" = 1, "next 2 weeks"/day = 14) · KAT-4.3a–c (trend selection rates, b̂) · KAT-4.4a–b (seasonal factor +10 ± 1.5; monthly_financials not kept, p ≈ 0.16) · KAT-4.5 (AR(1) residual simulator, sum variance within 5%) |
| statistician | `src/engine/dependence.ts` (new), `src/engine/expression.ts` | `estimateDependence`, `nearestCorrelation`, `spearmanToPearson`, `cholesky`; `parseExpression` | KAT-5.2a (Higham matrix ± 1e−4) · Fisher-z CI known values · `parseExpression` round-trip with `compileExpression` |
| **data-engineer** | `src/data/profile.ts`, `src/data/prepare.ts` (new) | profile v2 fields, the per-value probability rule, roles group/outcome/actual, `defaultColumnSettings`, `applyColumnSettings`; `prepare`, `prepUseOf`, `prepareForSpec`, `robustZ`, `tukeyFences` | KAT-2.1 (blank probability: drop-row −27,750 with `expectedImpact`; group-median impute → 378,900) · KAT-2.2 (robust z flags only 500; cap → 46; the time-series variant flags only t = 20) · KAT-2.3 (a single 70 → 0.70, role stays `probability`) · KAT-2.4 (3 exact duplicates dropped, expected total unchanged) · KAT-11 prep part (`adjust` → 255,800, outlier flag cleared) · `prepare` never mutates its input · `meta` passes through |
| **ai-model-proposer** | `src/engine/hints.ts` (new), `src/engine/critic.ts` (new) | `CHIPS`, `chipHint`, `interpretNotes`, `resolveHints`; `critique` for every check that needs only spec, prep and fits (C-01…C-25, C-27–C-29, C-31), against fixture reports | §11 table: each example sentence → its hint · chip toggle round-trip · a hint for a missing column → `applied: false` + `note` · critic: one positive and one negative fixture per check · clean samples raise no fix-severity findings except C-25 on uncertain-amount |
| **frontend-engineer** | new `src/ui/ColumnsPanel.tsx`, `ContextPanel.tsx`, `PrepPanel.tsx`, `QualityCard.tsx`, `ChecksList.tsx`, `FitsPanel.tsx`, `BehavePanel.tsx` | Presentational components on the v2 types with fixture props, not yet wired into `App.tsx`. Copy from `docs/ux/copy.md`, look from ui-designer. | Component tests where they exist. Keyboard and a11y per `accessibility.md` §11. |

## Contract flip (architect, at the start of wave 2; one commit, after the sports work has landed) — done 2026-11-29
- `Distribution := DistributionV2`, `DistributionType := DistributionTypeV2`, `ModelDef := ModelDefV2`. `RowsModel.amountCv` becomes optional.
- To keep typecheck green, the same commit adds minimal branches, with the owners' review:
  - gamma and studentT cases in `spec.ts#DistributionSchema` and `ui/dist.ts` labels;
  - a `compound` branch that throws "not yet supported" in `simulate.ts`, `spec.ts#validateSpec/defaultParameters` and `ui/ProposalCard.tsx`.

  Wave 2 replaces each of these with the real implementation.

  As landed: `DistributionV1` names the v1 members; `DistributionV2`, `DistributionTypeV2`, `ModelDefV2` are aliases until wave 4. `spec.ts#RowsModelSchema.amountCv` is optional; `checkDistribution` has gamma/studentT cases. `ui/dist.ts` has gamma/studentT labels, params, moments and conversion (placeholder copy for ux-designer). `ui/ProposalCard.tsx` shows "2 (daily demand and lead time)" for compound instead of throwing, so a wave-2 compound proposal can't crash the page before wave 3. `migrate.ts` and `simulate.ts` guard the now-optional `amountCv`.

  Contract additions in the same change (contract.md §7, all optional): `FitReport.round`; `ColumnProfile.calendar`, `PrepReport.regular/calendar`, `detectGranularity → calendar` (ADR 0006: C-13 fires only on `regular === false`); hint kind `unit`; PrepReport reason `aggregated`; `PrepUse.roles` and the `SeriesFit` fields accepted.

## Wave 2: the engine on v2 (three owners in parallel)
| Owner | Files | Deliverable | Known-answer tests |
|---|---|---|---|
| **statistician** | `src/engine/simulate.ts` | `simulate` v2 (contract table). It calls `migrateSpec` first. | KAT-3.6 end to end · KAT-4.6 (mean of the 12-period sum 2,196 ± 3; 80% coverage 80 ± 5% over 300 replications) · KAT-4.7 (profit sd ≈ 15.5 ± 10% with ρ = 0.9 residuals) · KAT-5.2b (copula Spearman 0.600 ± 0.01) · KAT-5.3a (sd of count 22.47 ± 0.3; ρ = 0 → 5.00 ± 0.05) · KAT-5.3b (project sd 14.7 ± 0.5 at ρ = 0.3, mean 119.17 ± 0.15) · KAT-5.3c (stress monotone) · KAT-6a (750 ± 2, sd 162.8 ± 1.5) · KAT-6b ({50, 150}, ESC 25, ROP 150) · KAT-6c (sd 93.5 ± 1) · KAT-7.2 (P5/P95 = 3 ± 0.05 / 9 ± 0.1) · KAT-7.3 (0.490 / 1.377) · KAT-8.2 (SE 0.00458, N* = 8,068) · KAT-11 drift (month 12 mean 105) · the v1 simulate tests still pass on migrated v1 specs (update only the `truncateAtZero` expectation, which is a deliberate change) |
| statistician | `src/engine/validate.ts` (new) | `validateModel`, `gradeModel`, `trialsForHalfWidth` | KAT-8.1 (profit holdout: MAPE < the iid baseline, PIT ∈ [0.05, 0.95]; synthetic coverage 80 ± 5%) · KAT-8.4 (one fixture per grade-table row → exact grade and reason) |
| **ai-model-proposer** | `src/engine/spec.ts`, `src/engine/propose.ts`, `src/engine/critic.ts` (result checks), `netlify/functions/propose-model.mts` | schemas and `validateSpec` v2, `applyPatch`, `defaultParameters` (§10, "How inputs behave", `advanced`); `parseQuestion` (window, bare period word, flow/stock); `proposeModel` v2 using `fitInput` (delete `defaultDistribution`), `parseHorizon`, `analyzeSeries`, `estimateDependence`, `resolveHints`, `V2_DEFAULTS`, compound for lead time, `notesUsed`; critic C-16, C-26, C-30, C-32; `ProposalChoice` v2 and the request `context` | `applyPatch` → undo restores a deep-equal spec · "revenue next month" → horizon 1 (PP-4) · "this quarter" with asOf 2026-11-29 → window end 2026-12-31 (WP-1) · a single 70 keeps `weighted-pipeline` (WP-3) · `units_demanded` lognormal via `fitInput` · every sample proposal validates and carries `fits` · the Claude path builds through the same builder (mock) · new pipelines get ρ 0.15 and new three-point models get `p5-p95`, both visible in `assumptions` |
| **frontend-engineer** | `src/engine/worker.ts`, `src/services/runSimulation.ts`, `src/services/proposeModel.ts`, `src/ui/dist.ts`, `src/ui/Controls.tsx` | worker `run`/`assess` messages (`migrateSpec → prepareForSpec → simulate / validateModel`), `assessModel`, `proposeModelSmart(…, { context })`, distribution editors for gamma/studentT/truncate/smooth, the "How inputs behave" controls group | a worker smoke test via the no-Worker fallback path · a cancel test |

Dependencies inside wave 2: `simulate.ts` needs wave-1 fit, timeseries and dependence. `propose.ts` needs fit, timeseries, dependence, hints and data-engineer's `prepare`. `worker.ts` needs `prepareForSpec`. Nobody in wave 2 depends on another wave-2 deliverable except through the frozen contract.

## Wave 3: integration (frontend-engineer leads; others fix what it finds in their own files)
| Owner | Files | Deliverable |
|---|---|---|
| frontend-engineer | `src/App.tsx`, `src/ui/state.ts`, `DataPanel.tsx`, `QuestionPanel.tsx`, `ProposalCard.tsx`, `Results.tsx` | `DataContext` state and the Data-step flow, outdated marking (criterion 34), the Step-3 quality card, checks (apply, undo, dismiss, restore) and fits, the TimePrefs ↔ `timeSeries` mirror (criterion 44), results with the P(target) CI, the percentile CI, the stress band, service metrics and the convergence note |
| statistician | `src/engine/pipeline.test.ts` (new) | Audit regressions on the samples: **PP-1** → KAT-4.3d (2025 actual inside the 90% interval) · **LT-1** → KAT-6d (P(X > 1200) ∈ [0.07, 0.12] with `block`) · **WP-1** → P(> $400k this quarter) < 1% · **WP-3** → KAT-2.3 / 2.4 through the whole pipeline · **PP-2** → editing a distribution changes the result |
| ux-designer, ui-designer | docs and styles only | copy keys and visual review against `data-context.md` |

## Wave 4: cleanup (architect first, then owners)
- types.ts:
  - make the v2 fields required;
  - delete `amountCv`, `sampling` and `truncateAtZero`;
  - set `type CanonicalSpec = ModelSpec`;
  - fold the `*V2` aliases.
- Owners update their emitters: proposer, sports specs, tests.
- Statistician deletes `fitDistribution`.
- `migrateSpec` stays, for saved v1 models.

## Acceptance gate (all required before v2 is called done)
1. **Statistician sign-off:**
   - every KAT in robust-modeling.md §13 is implemented and green;
   - the five audit regressions pass;
   - a written note in `docs/research/robust-modeling.md` (status → implemented) lists any tolerance changed and why.
2. **QA** (`docs/qa/report.md`):
   - journeys criteria 26–44 pass;
   - the happy path is still sample → Propose → Looks right → Run with no new clicks (criterion 35);
   - a C grade never disables "Looks right" (41);
   - every fix has a working undo (32, 38);
   - a11y checks pass (`npm run qa:a11y`), e2e passes (`npm run e2e`).
3. **Architect review:**
   - no `v2-shim` left;
   - no React or DOM in `src/engine`/`src/data`;
   - only the worker and services import `prepare`;
   - simulation, holdout and stress runs only in the worker;
   - no secrets in the bundle;
   - notes leave the browser only with the Claude switch on.
4. `npm run typecheck && npm test && npm run build` green. **Status 2026-11-29:** tests (643) and `vite build` green; `typecheck` (so `npm run build`) red only on the owner fixes in contract.md §4 (`profile.ts`, `spec.ts`).
