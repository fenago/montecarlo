# Skills catalogue

Owner: meta-agent · Last updated: 2026-11-29 · Generated from `.claude/skills/*/SKILL.md`

| Skill | Used by | What it's for |
|---|---|---|
| `accessibility-audit` | ux-designer | Audit UI for WCAG 2.2 AA including glass-specific risks (contrast over blur, reduced transparency/motion). Use before release and on every new component. |
| `agent-audit` | meta-agent | Audit the agent team for overlap, missing skills, over-broad tools and weak descriptions. Use periodically or when delegation goes to the wrong agent. |
| `architecture-decision-record` | architect | Write a short ADR in docs/architecture/adr for any significant technical decision. Use when choosing a library, a boundary, or a data flow. |
| `claude-design-mockup` | ui-designer | Create or revise screen mockups on a Claude Design canvas (the Design artifact type) before implementation. Use when a new screen or a visual change needs sign-off. |
| `claude-structured-proposal` | ai-model-proposer | Call Claude from a Netlify Function to propose a ModelSpec as validated structured output. Use when building or changing /api/propose-model. |
| `column-profiling` | data-engineer | Profile each column (type, stats, role hints) so a model can be proposed from field structure. Use after ingestion and before proposing. |
| `correlation-modeling` | monte-carlo-statistician | Model dependence between inputs and rows — Spearman on residuals, Gaussian copula with nearest-correlation repair, row bootstrap, one-factor/grouped latent models, correlation-strength knob and stress band. Use whenever inputs or rows could move together. |
| `create-agent` | meta-agent | Create a new Claude Code subagent file in .claude/agents with correct frontmatter, least-privilege tools and preloaded skills. Use when the team needs a new specialist. |
| `create-skill` | meta-agent | Create a new skill folder with SKILL.md (frontmatter + instructions + optional scripts/references). Use when an agent needs reusable know-how. |
| `data-context-capture` | ux-designer | Elicit and structure what a user knows about their data (free-form notes, quick-pick chips, column roles, preparation settings) and map those hints to modelling choices without blocking the default path. Use when designing or changing the Data step, the notes box, chips, column settings, or how hints feed the proposer and model critic. |
| `data-ingestion` | data-engineer | Parse CSV, Excel and JSON files in the browser into a clean Dataset with numeric cleaning. Use when reading user uploads or samples. |
| `data-preparation` | monte-carlo-statistician, data-engineer | Clean data before modelling — missing values, robust outliers, mixed probability scales, signs, duplicates, minimum sample sizes — recorded in a PrepReport. Use before fitting any input or building any model. |
| `data-visualization` | frontend-engineer, ui-designer | Specify and build charts for simulation results — histogram, percentile tiles, tornado sensitivity, convergence. Use for any chart. |
| `delegate-task` | orchestrator | Write a self-contained brief for a specialist subagent. Use every time the orchestrator hands work to another agent. |
| `distribution-fitting` | monte-carlo-statistician | Choose and fit a default probability distribution to a column of data. Use when turning historical values into a random input. |
| `docs-maintenance` | research-librarian | Keep the docs/ folder organised and indexed. Use after any change that affects architecture, UX, design, agents or research. |
| `dynamic-controls` | frontend-engineer | Generate sliders, number inputs, selects and toggles automatically from ModelSpec.parameters with sensible defaults. Use when building the controls step. |
| `e2e-browser-check` | qa-engineer | Drive the built app in Chromium with Playwright through the full flow on each sample dataset. Use to verify UI changes end to end. |
| `game-outcome-simulation` | sports-analytics-modeler | Turn team ratings into a game-outcome distribution — margin and total as (bivariate) normals, win probability, spread and over/under cover and push probabilities, with a seeded Monte Carlo cross-check. Use when predicting a single game or simulating a season/bracket from ratings. |
| `glass-design-system` | ui-designer | Apple-inspired glassmorphism design tokens and rules for Monte Carlo Studio. Use when styling anything. |
| `integration-review` | orchestrator | Integrate and verify specialist output — read diffs, run typecheck/tests/build, route failures back. Use after each wave of delegated work. |
| `model-critic` | monte-carlo-statistician, ai-model-proposer, architect | Automatic checklist (32 checks) run on every proposed/edited/run model, each with rule, severity, plain-language message and optional one-click fix. Use whenever a model is proposed, edited or run. |
| `model-spec-contract` | ai-model-proposer, architect | The ModelSpec JSON contract shared by the heuristic proposer, Claude and the simulation engine. Use whenever producing, validating or changing a model specification. |
| `model-templates` | monte-carlo-statistician | The library of Monte Carlo model families the proposer chooses from and how each maps to columns. Use when proposing or extending model types. |
| `model-validation` | monte-carlo-statistician, frontend-engineer | Holdout/rolling-origin backtests (MAPE, MASE, coverage, PIT), GOF verdicts, calibration, convergence and auto-trials, and the A/B/C model-quality grade. Use after building or editing a model and before reporting numbers. |
| `monte-carlo-simulation` | monte-carlo-statistician | Implement and run the Monte Carlo engine — seeded RNG, samplers, trial loop, summary statistics. Use when writing or debugging simulation code. |
| `netlify-deploy` | devops-engineer | Configure and deploy the Vite SPA and Functions to Netlify. Use for netlify.toml, functions, env vars and deploys. |
| `netlify-supabase-architecture` | architect | Reference architecture for a Vite SPA on Netlify with Functions, and a Supabase phase 2 behind a Repository seam. Use when placing new code or planning persistence. |
| `orchestrate-build` | orchestrator | Plan a Monte Carlo Studio change as tasks owned by specialist agents, with dependencies and a verification step. Use at the start of any multi-agent request. |
| `plain-language-copy` | ux-designer | Write microcopy and model explanations a non-statistician understands. Use for every user-facing string. |
| `question-to-model` | ai-model-proposer | Turn a natural-language question plus column profiles into a ModelSpec deterministically (no LLM). Use for the offline/heuristic proposer and as the Claude fallback. |
| `react-glass-components` | frontend-engineer | Reusable React components implementing the glass design system (GlassPanel, Button, Pill, Stepper, MetricTile, Field). Use when building UI. |
| `release-checklist` | qa-engineer | Pre-deploy checklist for Monte Carlo Studio. Use before every Netlify deploy. |
| `research-and-cite` | research-librarian | Research a question with primary sources and write findings with citations and dates. Use for methodology, tooling or product research. |
| `sample-datasets` | data-engineer | The four bundled sample datasets, their shapes and the question each demonstrates. Use when adding, changing or testing samples. |
| `secrets-hygiene` | devops-engineer | Keep API keys and credentials out of the repo, the client bundle and logs. Use whenever env vars or keys are involved. |
| `sensitivity-analysis` | monte-carlo-statistician | Compute and explain which inputs drive the simulated output (rank correlation / tornado). Use after a run to build the 'what drives the result' panel. |
| `sports-data-feeds` | sports-analytics-modeler | Where college-football game data comes from and how to read it safely — ESPN's public (unofficial, keyless) endpoints, CollegeFootballData.com as an optional keyed source, and the repo fixture data/cfb/2025-games.json. Use when fetching, caching, validating or mapping game results for ratings or backtests. |
| `supabase-integration` | devops-engineer | Phase-2 plan and patterns for adding Supabase (auth, Postgres with RLS, storage) behind the Repository interface. Use only when the orchestrator green-lights persistence. |
| `team-strength-ratings` | sports-analytics-modeler | Fit opponent-adjusted team strength ratings from game results via ridge-regularised least squares on margins (plus an offense/defense variant on points), with home-field advantage, blowout capping, recency weighting, FCS pooling and a preseason prior. Use whenever a sports model needs team ratings instead of raw points averages. |
| `time-series-projection` | monte-carlo-statistician | Project dated series — granularity and horizon mapping, trend selection (none/linear/log-linear), shrunk seasonality, residual bootstrap/AR(1), trend uncertainty, drift hints, guardrails. Use whenever a model projects values over future periods. |
| `usability-heuristics` | ux-designer | Review a screen against Nielsen's 10 heuristics and Apple HIG principles; produce prioritized findings. Use to review UI before it ships. |
| `ux-flow-design` | ux-designer | Design user journeys and screen flows for Monte Carlo Studio, using progressive disclosure and one decision per step. Use before building any new screen or step. |
| `vitest-testing` | qa-engineer | Write fast unit and statistical tests with Vitest for engine, data and proposer code. Use for any new pure function. |
| `walk-forward-backtest` | monte-carlo-statistician, sports-analytics-modeler | Evaluate a game-prediction model honestly by refitting on all games before each week and predicting that week — Brier, log loss, accuracy, margin MAE/RMSE, 10-bin calibration and reliability-plot data, versus coin-flip, home-team and naive points-average baselines. Use before shipping or reviewing any sports model. |
| `web-worker-simulation` | frontend-engineer | Run simulations in a Web Worker with progress and cancellation, using Vite's worker import. Use when wiring the Run button. |
