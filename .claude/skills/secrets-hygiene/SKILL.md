---
name: secrets-hygiene
description: Keep API keys and credentials out of the repo, the client bundle and logs. Use whenever env vars or keys are involved.
---

# Secrets hygiene
- Only `VITE_*` variables reach the browser — never prefix a secret with `VITE_`.
- `.env` is git-ignored; `.env.example` lists names with empty values.
- Functions read `process.env.X`; never echo it, never return it, never log request bodies with data.
- Scan before commit: `git diff --cached | grep -E "sk-ant|service_role|PRIVATE KEY"` must be empty.
