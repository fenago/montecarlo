---
name: e2e-browser-check
description: Drive the built app in Chromium with Playwright through the full flow on each sample dataset. Use to verify UI changes end to end.
---

# E2E check
1. `npm run build && npx vite preview --port 4173 &`
2. Playwright script (`node scripts/e2e.mjs`): for each sample → click sample chip → fill question → "Propose a model" → assert proposal title → "Looks right" → "Run simulation" → wait for result headline → screenshot to `docs/qa/screenshots/`.
3. Fail on console errors. Playwright and Chromium are preinstalled (`require('playwright')`); do not reinstall.
