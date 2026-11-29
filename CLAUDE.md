# Monte Carlo Studio

Upload structured data → ask a question → approve a proposed Monte Carlo model → tune auto-generated controls → run. Vite + React + TypeScript SPA on Netlify; Claude is called only from a Netlify Function. Supabase is phase 2.

- Talk to the **orchestrator** (`claude --agent orchestrator`); it delegates to the specialists in `.claude/agents/` (roster: `docs/agents/ROSTER.md`).
- Contract: `src/engine/types.ts` + `docs/architecture/contract.md`. Only the architect changes it.
- Commands: `npm run dev` · `npm run typecheck` · `npm test` · `npm run build` · `npm run e2e`.
- Design: Apple-inspired glassmorphism (`docs/design/design-system.md`, tokens in `src/styles/tokens.css`). Customer experience is paramount — UX and UI agents review every user-facing change.
- Docs live in `docs/` (index: `docs/README.md`).
