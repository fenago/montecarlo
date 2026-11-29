# 0001. Browser-first SPA with Vite + React + TypeScript
Date: 2026-11-29 · Status: Accepted
## Context
Netlify hosts static sites and functions. Users' data may be sensitive; simulations of 10k–100k trials are cheap in modern browsers.
## Decision
Parse, profile and simulate entirely in the browser (simulation in a Web Worker). Vite + React 18 + TS strict. Only column summaries go to the server, and only when the user opts into Claude.
## Consequences
Private by default, zero server cost for the core loop, instant feedback. Very large files are bounded by browser memory (guard at 20 MB / 200k rows).
## Alternatives
Server-side simulation (Python/NumPy) — more power, but data leaves the device and adds latency/cost; revisit for >1M-row datasets.
