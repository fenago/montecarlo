---
name: release-checklist
description: Pre-deploy checklist for Monte Carlo Studio. Use before every Netlify deploy.
---

# Release checklist
- [ ] `npm ci && npm run typecheck && npm test && npm run build` green
- [ ] E2E check passes on all four samples
- [ ] No secrets in `dist/` (`grep -r "sk-ant" dist` empty)
- [ ] Lighthouse a11y ≥ 95 on the main screen
- [ ] `netlify.toml` redirects `/api/*` → functions; function works with and without `ANTHROPIC_API_KEY` (falls back)
- [ ] docs/README.md and CHANGELOG updated
