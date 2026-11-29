---
name: netlify-supabase-architecture
description: Reference architecture for a Vite SPA on Netlify with Functions, and a Supabase phase 2 behind a Repository seam. Use when placing new code or planning persistence.
---

# Netlify + Supabase architecture
Phase 1 (now): static SPA (`dist/`) + Netlify Functions (`netlify/functions/*.mts`, routed `/api/*`). All data stays in the browser; only profiles go to `/api/propose-model`.
Phase 2: Supabase Auth (email magic link) + Postgres tables `datasets`, `models`, `runs` with RLS `owner_id = auth.uid()`; Storage bucket for raw uploads. Client uses anon key only; service role key only in Functions.
Seam: `src/services/repository.ts` exposes `saveDataset/saveModel/saveRun/list…`; phase 1 = `LocalRepository` (IndexedDB/localStorage), phase 2 = `SupabaseRepository`. UI depends on the interface only.
