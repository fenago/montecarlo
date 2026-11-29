# The experts this product needs — and how each became a Claude agent

Owner: research-librarian · Last checked: 2026-11-29

| Expert you'd hire | Why the product needs them | Agent |
|---|---|---|
| Engineering lead / project manager | Breaks work down, sequences it, integrates, reports | **orchestrator** |
| "Team builder" (staff engineer / eng manager) | Grows and tunes the team itself | **meta-agent** |
| Software architect | Contracts between parsing, modelling, simulation and UI; Netlify/Supabase seams | **architect** |
| UX researcher / designer | Non-statisticians must succeed on the first try; flow, copy, accessibility | **ux-designer** |
| Visual / UI designer | Glass design system, Claude Design mockups, chart styling | **ui-designer** |
| Data engineer | Messy CSV/Excel in, clean typed data + column roles out | **data-engineer** |
| Statistician / quantitative risk analyst | Distribution choice, correct samplers, convergence, sensitivity | **monte-carlo-statistician** |
| Sports analytics / quantitative sports modeler | Opponent-adjusted team ratings, home-field advantage, calibrated win/spread/total probabilities, walk-forward backtests; replaces the naive points-average matchup model | **sports-analytics-modeler** (added 2026-11-29 after Dr. Lee's review of the college-football matchup feature) |
| Applied AI / prompt engineer | Question + profile → model spec; Claude structured output; validation | **ai-model-proposer** |
| Frontend engineer | React app, auto-generated controls, Web Worker, charts | **frontend-engineer** |
| QA / test engineer | Statistical tests, E2E on all samples, release checklist | **qa-engineer** |
| DevOps / platform engineer | Netlify build and functions, secrets, Supabase (phase 2) | **devops-engineer** |
| Research librarian / technical writer | Evidence and the docs folder | **research-librarian** |

Later, when the product grows: a **security reviewer** agent (auth, RLS, file-upload threats) for phase 2, and a **domain advisor** agent per vertical (finance, construction, supply chain) that adds templates.

How agents and skills are wired: see `docs/research/building-claude-agents.md`.
