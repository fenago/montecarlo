---
name: supabase-integration
description: Phase-2 plan and patterns for adding Supabase (auth, Postgres with RLS, storage) behind the Repository interface. Use only when the orchestrator green-lights persistence.
---

# Supabase (phase 2)
- Migration `supabase/migrations/0001_init.sql`: tables `datasets(id, owner_id, name, columns jsonb, row_count, storage_path, created_at)`, `models(id, owner_id, dataset_id, question, spec jsonb, created_at)`, `runs(id, owner_id, model_id, parameters jsonb, summary jsonb, created_at)`; `enable row level security`; policies `owner_id = auth.uid()` for select/insert/update/delete.
- Storage bucket `uploads` (private), path `<uid>/<dataset_id>/<file>`.
- Client: `createClient(VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY)`; implement `SupabaseRepository` matching `Repository`.
- Run Supabase advisors (security + performance) after each migration.
