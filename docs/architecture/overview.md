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

- Contract: `src/engine/types.ts`; module ownership and signatures: `contract.md`.
- Decisions: `adr/`.
- Phase 2 persistence plan: `supabase-plan.md`.
