# Module contract and ownership

Owner: architect · Last updated: 2026-11-29

Types live in `src/engine/types.ts`. These are the exported functions each module must provide. Agents may add internal helpers freely but must not change these signatures without the architect.

| File | Owner | Exports |
|---|---|---|
| `src/data/parse.ts` | data-engineer | `parseNumber(v: unknown): number \| null` · `parseText(text: string, name: string): Dataset` (CSV/TSV) · `parseJson(text: string, name: string): Dataset` · `parseFile(file: File): Promise<Dataset>` (CSV/TSV/TXT/JSON/XLSX/XLS) |
| `src/data/profile.ts` | data-engineer | `profileDataset(ds: Dataset): ColumnProfile[]` · `numericValues(ds: Dataset, column: string): number[]` |
| `src/data/samples.ts` | data-engineer | `SAMPLES: SampleInfo[]` where `SampleInfo = { id, name, file /* "/samples/x.csv" */, description, question }` · `loadSample(id): Promise<Dataset>` (fetch + parseText) |
| `public/samples/*.csv` | data-engineer | four sample datasets (see skill `sample-datasets`) |
| `src/engine/rng.ts` | statistician | `createRng(seed: number): Rng` where `Rng = { next(): number /* [0,1) */; normal(): number }` |
| `src/engine/distributions.ts` | statistician | `sampleDistribution(d: Distribution, rng: Rng, empirical?: (column: string) => number): number` · `distributionMean(d: Distribution): number \| null` · `samplePert(min, mode, max, rng)` · `sampleTriangular(min, mode, max, rng)` |
| `src/engine/fit.ts` | statistician | `fitDistribution(values: number[], column?: string): { dist: Distribution; reason: string }` · `suggestRange(values: number[]): { min: number; max: number }` |
| `src/engine/expression.ts` | statistician | `compileExpression(expr: string, allowedIds: string[]): (vars: Record<string, number>) => number` (throws `Error` with a readable message on bad input; no `eval`/`Function`) |
| `src/engine/simulate.ts` | statistician | `simulate(spec: ModelSpec, dataset: Dataset, onProgress?: ProgressFn): SimulationResult` · `summarize(samples: Float64Array): SummaryStats` · `spearman(x: ArrayLike<number>, y: ArrayLike<number>): number` |
| `src/engine/spec.ts` | ai-model-proposer | `validateSpec(spec: unknown, profiles: ColumnProfile[]): { ok: true; spec: ModelSpec } \| { ok: false; errors: string[] }` · `getAtPath(obj, path)` · `setAtPath<T>(obj: T, path, value): T` (immutable) · `defaultParameters(spec): ParameterDef[]` (trials, target value, template-specific knobs) |
| `src/engine/propose.ts` | ai-model-proposer | `parseQuestion(q: string): { target?: number; direction?: "above" \| "below"; horizon?: number; periodWord?: string; mentioned: string[] /* raw tokens */ }` · `proposeModel(question: string, dataset: Dataset, profiles: ColumnProfile[]): Proposal` |
| `netlify/functions/propose-model.mts` | ai-model-proposer | `POST /api/propose-model` body `{ question, profiles, sampleRows }` (client sends all rows when the dataset has ≤ 500 rows, else the first 20; only the first 20 go to Claude, all received rows feed server-side stats) → `200 Proposal` (source "claude") or `4xx/5xx { error }`; `GET` → `{ enabled: boolean }` (whether a key is configured) |
| `src/services/proposeModel.ts` | frontend-engineer | `proposeModelSmart(question, dataset, profiles, opts: { useClaude: boolean }): Promise<Proposal>` (calls API, validates, falls back to heuristic with a note) |
| `src/engine/sports/*` | sports-analytics-modeler | `fitRatings(games, opts?): RatingsFit` · `predictGame(fit, aId, bId, site: 1 \| 0 \| -1): GamePrediction` (`{ muMargin, sigmaMargin, pWinA, pWinB, muTotal, sigmaTotal, interval80, … }`) · `pairContext(fit, aId, bId)` / `predictPair(ctx, site)` · `buildCfbMarginModel` / `buildCfbTotalModel` (spec builders used by `propose.ts`) · `readCfbMeta(ds)` · backtest + metrics (see `docs/research/college-football-model.md`) |
| `src/data/sources/collegeFootball.ts` | sports-analytics-modeler (data loading) | `loadMatchup(teamAId, teamBId, season, opts?: { site?: 1 \| 0 \| -1 }): Promise<Dataset>` (rows: both teams' games; `meta`: `CfbMatchupMeta`, kind `"cfb-matchup"`) · `fetchSeason(season)` |
| `netlify/functions/cfb.mts` | sports-analytics-modeler | `GET /api/cfb?action=teams` · `?action=games&team=&season=` · `?action=season&season=` → `{ season, games, fbsTeamIds, fetchedAt, complete, missing, rejected, neutralGuessed }` |
| `src/engine/worker.ts`, `src/services/runSimulation.ts` | frontend-engineer | `runSimulation(spec, dataset, onProgress): { promise: Promise<SimulationResult>; cancel(): void }` |
| `src/ui/*`, `src/App.tsx`, `src/main.tsx`, `src/styles/*` | frontend-engineer (look: ui-designer, flow/copy: ux-designer) | the app |

## Dataset.meta (added 2026-11-29, additive, SPEC_VERSION unchanged)
`Dataset.meta?: Record<string, unknown>` carries non-tabular source context. Producers set a `kind` string and
keep it structured-cloneable (it travels to the simulation worker). Consumers ignore kinds they don't recognise.
It is **not** sent to `/api/propose-model`. Current kinds:
- `"cfb-matchup"` (`CfbMatchupMeta` in `src/engine/sports/specs.ts`): season, data source and as-of date, the two
  team ids/names, the team-A site if known, the fitted pair context (ratings, SEs, HFA, σ_margin, σ_total, rating
  uncertainty by site, expected total) and a ratings table (rank context for every FBS team).

## Rules
- `src/engine/**` and `src/data/**` never import React or touch the DOM (except `parseFile`, which reads a `File`).
- No `eval`, no `new Function`.
- The browser never holds `ANTHROPIC_API_KEY`.
- Every pure module has a `*.test.ts` beside it; `npm test` must pass.
