# 0003. Defer Supabase to phase 2 behind a Repository seam
Date: 2026-11-29 · Status: Accepted
## Context
Dr. Lee asked to prove the concept without Supabase first.
## Decision
No backend storage in phase 1. Saved state (if any) goes through a `Repository` interface with a local implementation; Supabase implements the same interface later (`supabase-plan.md`).
## Consequences
Faster POC; adding accounts and history later is additive, not a rewrite.
