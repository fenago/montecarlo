# Module contract and ownership (v2)

Owner: architect · Last updated: 2026-11-29 · `SPEC_VERSION = 2` · Decisions: [ADR 0004](adr/0004-robust-modeling-v2.md), [ADR 0005](adr/0005-compound-model-kind.md) · Plan: [build-plan-v2.md](build-plan-v2.md)

Types live in `src/engine/types.ts`. Methodology (every threshold, default and formula): `docs/research/robust-modeling.md` (cited as §n). UI behaviour: `docs/ux/data-context.md`. Agents may add internal helpers freely but must not change these signatures without the architect.

## 1. Data flow (v2)

```
raw Dataset ──profileDataset──► raw ColumnProfile[] ──defaultColumnSettings──► DataContext (UI state)
                                                         user: notes · chips · column role/unit/include · prep · time
DataContext.notes ──interpretNotes──► HintEntry[]   chips ──chipHint──► HintEntry      (both: "We'll use this")
prepare(raw, { prep, hints, timeColumn })  ──► { prepared Dataset, PrepReport }         Data step: health line, flags, fixes
profileDataset(prepared) ──applyColumnSettings(ctx.columns)──► profiles
proposeModelSmart(question, prepared, profiles, { context })
   heuristic: proposeModel ── fitInput · analyzeSeries · parseHorizon · estimateDependence · resolveHints · V2_DEFAULTS
   Claude:    POST /api/propose-model → ProposalChoice v2 → buildSpecFromChoice (same builders) → validateSpec
   ──► Proposal { spec (prep + context copied in), fits, prep, notesUsed, hints }
assessModel(spec, raw)           [worker] migrateSpec → prepareForSpec → validateModel → holdout / calibration
critique({ spec, prepared, profiles, prep, fits, validation })  → checks;   gradeModel → validation.grade + reasons   Step 3
controls / one-click fixes: applyPatch → validateSpec → critique (debounced, no-result checks) → gradeModel
runSimulation(spec, raw)         [worker] migrateSpec → prepareForSpec → simulate (autoTrials, copula/factor, stress)
critique({ …, result })  → result checks (C-16, C-26, C-30, C-32);  gradeModel                                        Results
```
Invariants:
- **The raw dataset is never mutated.** Every run is `raw → prepareForSpec(spec)`, so a spec plus the raw file reproduces a result (seeded). This is also the Supabase seam: we save raw uploads and specs, never prepared copies.
- **Settings in the spec, evidence on the Proposal.** `ModelSpec` holds only what the user or proposer *chose* (prep, hints, time-series settings, dependence, fit mode). `PrepReport`, `FitReport`, `ValidationReport`, `CriticFinding` are derived, live on `Proposal`, and are recomputed; they are never stored in the spec.
- **Every consumer reads `migrateSpec(spec)`** (a `CanonicalSpec`), never the raw spec. That is what lets producers and consumers migrate in different waves.
- **Pure engine modules never import `src/data`.** Only the orchestrators (`src/engine/worker.ts`, `src/services/*`) call `prepare`/`prepareForSpec`.
- Row numbers in every report are 0-based indices into the **raw** `Dataset.rows`.

## 2. Module table

| File | Owner | Exports (v2) |
|---|---|---|
| `src/engine/types.ts`, `src/engine/migrate.ts` | architect | the contract · `migrateSpec(spec: ModelSpec \| CanonicalSpec, opts?: { asOf?: string }): CanonicalSpec` (pure, idempotent, never mutates) · `V2_DEFAULTS` (ρ per template 0.15 / 0.3 / 0.3, presets, stress ρ 0 / 0.5, `boundsMeaning` "p5-p95", amount CV 0.1 "assumed", service target 0.95, trials 10k, auto-trials on, ±1 pt, 100k cap) · `defaultPrep(): PrepOptions` · `defaultTimePrefs(): TimePrefs` |
| `src/data/parse.ts` | data-engineer | unchanged: `parseNumber` · `parseText` · `parseJson` · `parseFile` |
| `src/data/profile.ts` | data-engineer | `profileDataset(ds): ColumnProfile[]` (v2 fills `discrete`, `nonNumeric`, `robustOutliers`, `scaleMix`, `granularity`, `regular`; roles `group` / `outcome` / `actual`; the probability role follows the ≥ 90% per-value rule and is never lost to one cell, §2.3) · `numericValues(ds, column): number[]` · `defaultColumnSettings(profiles): ColumnSetting[]` (include off for `id`/`text`) · `applyColumnSettings(profiles, settings): ColumnProfile[]` (user role first in `roles`, `unit` set, excluded columns removed) |
| `src/data/prepare.ts` (new) | data-engineer | `prepare(ds, opts: PrepareOptions): { dataset: Dataset; report: PrepReport }` with `PrepareOptions = { prep: PrepOptions; hints?: HintEntry[]; timeColumn?: string \| null; granularity?: Granularity; use?: PrepUse }`, `PrepUse = { kind: "rows" \| "variables" \| "compound"; columns: string[]; required: string[]; groupColumn?: string; window?: RowsModel["window"] }`. Without `use` (Data step) it applies only dataset-level actions (duplicates, probability rescale, three-point swap, hint `exclude`/`adjust`, explicit per-column overrides) and *detects* the rest. · `prepUseOf(spec: CanonicalSpec): PrepUse` · `prepareForSpec(ds, spec: CanonicalSpec): { dataset; report }` (adds per-use rules of §2.1, the rows `window` filter, interpolation of series gaps) · `robustZ(values): number[]` · `tukeyFences(values, k): [number, number]` |
| `src/data/samples.ts`, `public/samples/*.csv` | data-engineer | unchanged |
| `src/engine/rng.ts` | statistician | unchanged: `createRng(seed): Rng` |
| `src/engine/distributions.ts` | statistician | `sampleDistribution(d: DistributionV2, rng, empirical?: EmpiricalSource): number` · `quantile(d: DistributionV2, u: number, empirical?: EmpiricalSource): number` · `cdf(d: DistributionV2, x: number, empirical?: EmpiricalSource): number` · `distributionMean(d: DistributionV2): number \| null` · `normCdf(z)` · `normQuantile(p)` (Acklam + one Halley step) · `samplePert` · `sampleTriangular` · `sampleGamma` · `sampleTruncatedNormal(mean, sd, t: Truncate, rng)`; `EmpiricalSource = (column: string) => ArrayLike<number> /* sorted ascending */` |
| `src/engine/fit.ts` | statistician | `fitInput(values: number[], opts: FitOptions): FitReport` with `FitOptions = { id: string; label: string; column?: string; nonNegative?: boolean; discrete?: boolean; family?: "auto" \| FitFamily; paramUncertainty?: ParamUncertainty; bounds?: Truncate; seed?: number }` (§3: AICc selection, A² GOF, small-n Student-t, discrete empirical, KDE fallback) · `andersonDarling(sorted: number[], cdf: (x: number) => number): number` · `suggestRange(values)` · `niceCeil(x)`. **Replaces** both `fitDistribution` (deleted in wave 4) and the proposer's `defaultDistribution` (deleted in wave 2). |
| `src/engine/timeseries.ts` (new) | statistician | `analyzeSeries(ds, timeColumn, valueColumn, opts?: { granularity?: Granularity; trend?: "auto" \| Trend; seasonality?: "auto" \| "on" \| "off"; residuals?: "bootstrap" \| "normal"; horizon?: number }): SeriesFit` (`SeriesFit extends SeriesSummary` with `coefficients`, `covariance`, `residuals`, `innovations`, `period m`, `lastResidual`, `scale`; §4.3–4.5) · `detectGranularity(values: CellValue[]): { granularity: Granularity; regular: boolean; missingPeriods: number }` · `parseHorizon(question: string, granularity: Granularity): { periods: number; source: "question" \| "default"; phrase?: string }` (bare unit = 1; default one cycle; §4.2) · `periodsPerYear(g)` · `flowOrStock(column: string, question: string): "flow" \| "stock"` (§4.9) |
| `src/engine/dependence.ts` (new) | statistician | `estimateDependence(ds, columns: string[], opts?: { residuals?: Record<string, number[]> }): { ids: string[]; spearman: number[][]; ci: [number, number][][]; pairs: number[][]; material: { a: string; b: string; rho: number }[] }` (§5.1; < 10 pairs → not estimated) · `nearestCorrelation(R: number[][]): { matrix: number[][]; maxChange: number }` (Higham + Dykstra, §5.2.1) · `spearmanToPearson(rho)` · `cholesky(R)` |
| `src/engine/expression.ts` | statistician | `compileExpression(expr, allowedIds)` (unchanged) · new `parseExpression(expr, allowedIds): ExprNode` (the AST, for the critic's unit check C-27 and C-18) |
| `src/engine/simulate.ts` | statistician | `simulate(spec: ModelSpec \| CanonicalSpec, dataset /* prepared */, onProgress?, opts?: { stress?: boolean; empirical?: EmpiricalSource }): SimulationResult` — calls `migrateSpec` first; rows: factor latent (§5.3), `boundsMeaning` widening (§7.2), `estimateBias`, `window`/`slip`, lognormal amount noise; variables: series inputs via `analyzeSeries` (§4.6), Gaussian copula / joint residual-index bootstrap (§4.7, §5.2), parameter uncertainty drawn once per trial (§3.6), drift/level hints; **compound** (§6, ADR 0005) with `serviceMetrics`; auto-trials (§8.2); `probabilityCI`, `percentileCI`, `convergence`, `stress` (ρ = 0 and 0.5, 2,000 trials each, whenever the model has a correlation knob), `clipped`. · `summarize(samples)` · `spearman(x, y)` |
| `src/engine/validate.ts` (new) | statistician | `validateModel(spec: ModelSpec \| CanonicalSpec, prepared: Dataset, opts?: { trials?: number /* 5000 */; seed?: number }): Omit<ValidationReport, "grade" \| "reasons">` (§8.1 holdout + rolling origins + baselines, §8.3 calibration) · `gradeModel(input: { validation: Omit<ValidationReport, "grade" \| "reasons">; fits: FitReport[]; checks: CriticFinding[]; sensitivity?: SimulationResult["sensitivity"] }): Pick<ValidationReport, "grade" \| "reasons">` (§8.4 table; findings contribute through `caps`) · `trialsForHalfWidth(p, delta): number` |
| `src/engine/spec.ts` | ai-model-proposer | v2 zod schemas mirroring types (incl. `ProposalSchema` with the reports) · `validateSpec(spec, profiles)` v2 (per-kind `dependence.method`, compound, `timeSeries.series ⊆ inputs`, window column is a date, `strength` 0–0.95, `serviceTarget` 0.5–0.999) · `getAtPath` · `setAtPath` · new `applyPatch(spec, patch: SpecPatch): { spec: ModelSpec; undo: SpecPatch }` · `defaultParameters(spec)` v2 (the §10 knob table; group "How inputs behave"; `advanced` for the rest) · `ProposalChoiceSchema` v2 |
| `src/engine/propose.ts` | ai-model-proposer | `parseQuestion(q, opts?: { asOf?: string }): { target?; direction?; horizon?; periodWord? /* also without N */; window?: { start?: string; end: string; phrase: string }; aggregateKind?: "flow" \| "stock"; mentioned }` · `proposeModel(question, dataset /* prepared */, profiles, context?: DataContext, prep?: PrepReport): Proposal` (fits via `fitInput` only; horizon via `parseHorizon`; defaults from `V2_DEFAULTS`, each written as an assumption; `lead-time-demand` emits the compound kind; fills `fits`, `prep`, `notesUsed`) · `buildSpecFromChoice(choice, …)` v2. `defaultDistribution` is deleted. |
| `src/engine/hints.ts` (new) | ai-model-proposer | `CHIPS: { id: ContextChipId; label: string; sentence: string; more: boolean; asks?: "rowNoun" \| "period" }[]` · `chipHint(id, value: string \| undefined, profiles): HintEntry` · `interpretNotes(notes, profiles, asOf): HintEntry[]` (in-browser keyword rules, §11 table) · `resolveHints(hints, dataset, profiles): HintEntry[]` (validates against the data, sets `applied` / `note`) |
| `src/engine/critic.ts` (new) | ai-model-proposer | `critique(input: { spec: ModelSpec \| CanonicalSpec; dataset: Dataset /* prepared */; profiles: ColumnProfile[]; prep: PrepReport; fits: FitReport[]; validation?: Omit<ValidationReport, "grade" \| "reasons">; result?: SimulationResult; question?: string }): CriticFinding[]` — checks C-01…C-32 (§9), message in the user's columns and units, `fixes` as `SpecPatch`, stable `key`, `caps` per the statistician's severity (warn → B, critical → C) |
| `netlify/functions/propose-model.mts` | ai-model-proposer | `POST /api/propose-model` body `{ question, profiles, sampleRows, context?: { notes, hints, columns } }` (`context` only when the Claude switch is on; nothing else about notes leaves the browser) → `200 Proposal` v2 (`source: "claude"`, `hints` each with `evidence`, `notesUsed`) or `4xx/5xx { error }`; `GET` → `{ enabled }`. ProposalChoice v2 adds: `inputs[].distribution` ∈ auto, normal, lognormal, gamma, pert, triangular, uniform, empirical, empirical-smoothed · `hints` · `timeSeries { trend, seasonality } \| null` · `dependence { strength, groupColumn } \| null` · `window { start, end } \| null` · `boundsMeaning \| null` · `aggregateKind \| null`. |
| `src/services/proposeModel.ts` | frontend-engineer | `proposeModelSmart(question, dataset /* prepared */, profiles, opts: { useClaude: boolean; context: DataContext }): Promise<Proposal>` (validates, falls back with a note) |
| `src/engine/worker.ts`, `src/services/runSimulation.ts` | frontend-engineer | `runSimulation(spec, rawDataset, onProgress): { promise: Promise<SimulationResult>; cancel(): void }` · new `assessModel(spec, rawDataset): { promise: Promise<{ prep: PrepReport; validation: Omit<ValidationReport, "grade" \| "reasons"> }>; cancel(): void }` · worker messages `{ type: "run" \| "assess"; spec; dataset }`. The worker is the only engine-side file that imports `src/data/prepare.ts`. |
| `src/ui/*`, `src/App.tsx`, `src/main.tsx`, `src/styles/*` | frontend-engineer (look: ui-designer, flow/copy: ux-designer) | the app. New state: `DataContext` (Data step), `Proposal.validation/checks/fits` (Step 3), dismissed check keys. `src/ui/state.ts` owns the TimePrefs ↔ `spec.model.timeSeries` mirror (criterion 44). |
| `src/engine/sports/*`, `src/data/sources/collegeFootball.ts`, `netlify/functions/cfb.mts`, `netlify/functions/lib/espn.ts` | sports-analytics-modeler | unchanged by v2 (see the v1 table entries below); matchup specs are variables models with `dependence.method "independent"` after migration |

Sports-analytics entries (unchanged):
- `src/engine/sports/*`: `fitRatings(games, opts?): RatingsFit` · `predictGame(fit, aId, bId, site: 1 | 0 | -1): GamePrediction` · `pairContext(fit, aId, bId)` / `predictPair(ctx, site)` · `buildCfbMarginModel` / `buildCfbTotalModel` · `readCfbMeta(ds)` · backtest + metrics (see `docs/research/college-football-model.md`).
- `src/data/sources/collegeFootball.ts`: `loadMatchup(teamAId, teamBId, season, opts?)` (rows: both teams' games; `meta` kind `"cfb-matchup"`) · `fetchSeason(season)`.
- `netlify/functions/cfb.mts`: `GET /api/cfb?action=teams` · `?action=games&team=&season=` · `?action=season&season=`.

## 3. Type summary (what changed from v1)
| Area | v2 |
|---|---|
| Context | `DataContext { notes, hints: HintEntry[], columns: ColumnSetting[], prep: PrepOptions, time: TimePrefs, asOf? }`. `HintEntry` = structured `ContextHint` (16 kinds, §11) + `{ id, text, source, chip?, evidence?, dismissed?, applied?, note? }` — one entry is one "We'll use this" line. |
| Spec | `prep`, `context { asOf, hints }`, `autoTrials`, `output.currencySymbol`. `ParameterDef.advanced`. |
| Distributions | `gamma`, `studentT` (`DistributionV2`), `truncate { lower?, upper? }` (replaces `truncateAtZero`), `empirical.smooth/discrete`. |
| Rows | `dependence`, `boundsMeaning`, `estimateBias`, `window`, `slip`, `amountNoise` (replaces `amountCv`), `probabilityCalibration`, `actualColumn`. |
| Variables | `dependence` (replaces `sampling`), `timeSeries` (settings + `series` ids), `paramUncertainty`; inputs gain `fitMode`, `round`, `timeUnit`. |
| Compound | new `kind: "compound"` for `lead-time-demand` (ADR 0005). |
| Dependence | one `Dependence` type for all kinds; `source` drives the UX "Auto" state. |
| Reports | `PrepReport`, `FitReport` (with `SeriesSummary`, alternatives, histogram), `ValidationReport` (grade + reasons + holdout), `CriticFinding` (`severity` fix/info, `caps` B/C, `fixes[].patch: SpecPatch`). |
| Proposal | `prep`, `fits`, `validation`, `checks`, `notesUsed`, `hints`. |
| Result | `probabilityCI`, `percentileCI`, `convergence`, `serviceMetrics`, `stress { independent, strong }`, `clipped`, `dependenceNote`. |
| Profile | roles `group`/`outcome`/`actual`; `discrete`, `nonNumeric`, `robustOutliers`, `scaleMix`, `granularity`, `regular`, `unit`. |

## 4. Transition shims (all tagged `v2-shim` in `types.ts`; removed per the build plan)
| Shim | Why | Removed |
|---|---|---|
| New v2 fields optional (`RowsModel`, `VariablesModel`, `ModelSpec`, `ColumnProfile`, `SimulationResult`) | v1 producers still compile | wave 4 (made required where the type says so) |
| `RowsModel.amountCv` kept **required**, `@deprecated` | `spec.ts` reads it; spec.ts is being edited by sports work | optional at the wave-2 flip, deleted wave 4 |
| `VariablesModel.sampling` optional `@deprecated` | v1 writers/readers | wave 4 |
| `normal.truncateAtZero` `@deprecated` | v1 writers; migrateSpec converts | wave 4 |
| `Distribution` = v1 families; `DistributionV2` adds gamma/studentT | exhaustive switches in `spec.ts`, `ui/dist.ts`, `distributions.ts` | **contract flip** at the start of wave 2 |
| `ModelDef` = rows \| variables; `ModelDefV2` adds compound | `spec.ts`, `simulate.ts`, `ui/ProposalCard.tsx` treat "not rows" as variables | **contract flip** at the start of wave 2 |
| `CanonicalSpec` separate from `ModelSpec` | consumers get required fields before producers emit them | wave 4 (`type CanonicalSpec = ModelSpec`) |
| `migrateSpec` fills v1-preserving defaults | saved v1 models re-run the same | permanent (v1 → v2 migration of saved models) |

## 5. Dataset.meta (added 2026-11-29, additive)
`Dataset.meta?: Record<string, unknown>` carries non-tabular source context. Producers set a `kind` string and keep it structured-cloneable (it travels to the simulation worker). Consumers ignore kinds they don't recognise. It is **not** sent to `/api/propose-model`. `prepare` copies it unchanged to the prepared dataset. Current kinds:
- `"cfb-matchup"` (`CfbMatchupMeta` in `src/engine/sports/specs.ts`): season, data source and as-of date, the two team ids/names, the team-A site if known, the fitted pair context (ratings, SEs, HFA, σ_margin, σ_total, rating uncertainty by site, expected total) and a ratings table.

## 6. Rules
- `src/engine/**` and `src/data/**` never import React or touch the DOM (except `parseFile`, which reads a `File`).
- Pure engine modules never import `src/data/**`; only `worker.ts` and `src/services/*` orchestrate prepare → simulate.
- Simulation, validation holdouts and stress runs execute in the Web Worker, never on the UI thread. `critique`, `gradeModel`, `fitInput` (single input) and `applyPatch` are cheap and may run on the main thread.
- No `eval`, no `new Function`.
- The browser never holds `ANTHROPIC_API_KEY`. Notes go to Claude only when the switch is on.
- Every pure module has a `*.test.ts` beside it with the known-answer tests listed in the build plan; `npm run typecheck && npm test` must pass on every merge.
