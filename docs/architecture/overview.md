# Architecture overview

Owner: architect · Last updated: 2026-11-29

```
┌──────────────────────────── Browser (Vite + React + TypeScript) ────────────────────────────┐
│ src/data      parseFile → Dataset → profileDataset → ColumnProfile[]                        │
│ src/engine    propose.ts (heuristic) ─┐                                                     │
│               spec.ts validateSpec    ├─► ModelSpec ─► worker.ts ─► simulate.ts ─► Result   │
│ src/services  proposeModelSmart ──────┘        ▲ applyParameters (controls)                 │
│ src/ui        Data → Question → Model → Simulate (glass design system)                      │
└───────────────┬─────────────────────────────────────────────────────────────────────────────┘
                │ POST /api/propose-model  {question, profiles, ≤20 sample rows}
┌───────────────▼──────────── Netlify Functions ─────────────┐      ┌──── Phase 2: Supabase ────┐
│ propose-model.mts → Claude (structured output) → validate  │      │ Auth · Postgres + RLS ·    │
│ ANTHROPIC_API_KEY (server-only)                            │      │ Storage (uploads)          │
└────────────────────────────────────────────────────────────┘      └────────────────────────────┘
```

- Contract: `src/engine/types.ts` (v2, `SPEC_VERSION = 2`); module ownership, signatures and the v2 data flow: `contract.md`.
- v2 pipeline (robust modelling): Dataset + DataContext → `prepare` → profile → propose (`fitInput`, `analyzeSeries`, `estimateDependence`, hints) → Proposal → worker `assess` (`validateModel`) → `critique` + `gradeModel` → controls → worker `run` (`prepareForSpec` → `simulate`). Build plan: `build-plan-v2.md`.
- Decisions:
  - [0001 Browser-first Vite + React](adr/0001-browser-first-vite-react.md)
  - [0002 One contract, two proposers](adr/0002-one-contract-two-proposers.md)
  - [0003 Supabase in phase 2](adr/0003-supabase-phase-2.md)
  - [0004 Contract v2 for robust modelling](adr/0004-robust-modeling-v2.md)
  - [0005 Compound model kind for lead-time demand](adr/0005-compound-model-kind.md)
  - [0006 Period-index time axis (calendar flag)](adr/0006-period-index-time-axis.md)
  - [0007 Pure engine may import the shared dates helper](adr/0007-shared-dates-helper.md)
- Phase 2 persistence plan: `supabase-plan.md`.
