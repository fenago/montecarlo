# Phase 2 — Supabase plan

Owner: devops-engineer · Status: not started (waiting for POC sign-off)

1. **Auth**: email magic link + Google. Anonymous use stays possible; signing in enables saving.
2. **Tables** (`supabase/migrations/0001_init.sql`), all with RLS `owner_id = auth.uid()`:
   - `datasets (id uuid pk, owner_id uuid, name text, columns jsonb, row_count int, storage_path text, created_at timestamptz)`
   - `models (id, owner_id, dataset_id fk, question text, spec jsonb, source text, created_at)`
   - `runs (id, owner_id, model_id fk, parameters jsonb, summary jsonb, created_at)`
3. **Storage**: private bucket `uploads`, path `<uid>/<dataset_id>/<filename>`.
4. **Client**: `@supabase/supabase-js` with `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`; `SupabaseRepository implements Repository`.
5. **Features unlocked**: "My models" history, share a read-only result link, re-run a saved model on a new file with the same columns.
6. Run Supabase security and performance advisors after every migration.
