# Agent roster

Owner: meta-agent · Last updated: 2026-11-29

Definitions live in `.claude/agents/<name>.md`; skills in `.claude/skills/<skill>/SKILL.md`. Each agent preloads its skills (the `skills:` frontmatter field).

| Agent | Model | Owns | Skills |
|---|---|---|---|
| **orchestrator** (you talk to this one) | opus | the plan, delegation, integration, reporting | orchestrate-build, delegate-task, integration-review |
| **meta-agent** | opus | `.claude/agents`, `.claude/skills`, this roster | create-agent, create-skill, agent-audit |
| **architect** | opus | `src/engine/types.ts`, `docs/architecture/` | architecture-decision-record, model-spec-contract, netlify-supabase-architecture |
| **ux-designer** | opus | `docs/ux/` — journeys, copy, accessibility | ux-flow-design, usability-heuristics, plain-language-copy, accessibility-audit |
| **ui-designer** | opus | `src/styles/`, `docs/design/`, Claude Design canvas | glass-design-system, claude-design-mockup, data-visualization |
| **data-engineer** | sonnet | `src/data/`, `public/samples/` | data-ingestion, column-profiling, sample-datasets |
| **monte-carlo-statistician** | opus | `src/engine/{rng,distributions,fit,expression,simulate}.ts`, methodology doc | distribution-fitting, monte-carlo-simulation, model-templates, sensitivity-analysis, walk-forward-backtest |
| **sports-analytics-modeler** | opus | `src/engine/sports/**`, `netlify/functions/lib/cfbRatings*.ts`, `scripts/backtest-cfb.mjs`, `docs/research/college-football-model.md` | team-strength-ratings, game-outcome-simulation, walk-forward-backtest, sports-data-feeds |
| **ai-model-proposer** | opus | `src/engine/{spec,propose}.ts`, `netlify/functions/{propose-model.mts,lib/prompt.ts}` | question-to-model, claude-structured-proposal, model-spec-contract |
| **frontend-engineer** | sonnet | `src/App.tsx`, `src/ui/`, `src/services/`, worker | react-glass-components, dynamic-controls, web-worker-simulation, data-visualization |
| **qa-engineer** | sonnet | tests, `scripts/e2e.mjs`, `docs/qa/` | vitest-testing, e2e-browser-check, release-checklist |
| **devops-engineer** | sonnet | `netlify.toml`, env, `supabase/` (phase 2) | netlify-deploy, supabase-integration, secrets-hygiene |
| **research-librarian** | sonnet | `docs/research/`, `docs/README.md` | research-and-cite, docs-maintenance |

## How delegation flows
```
            you
             │
       orchestrator ──────────────► meta-agent (grows/fixes the team)
             │
   architect (contract first)
             │
   ux-designer → ui-designer (flow + copy → look, Claude Design)
             │
   data-engineer ∥ monte-carlo-statistician ∥ ai-model-proposer
             │      ▲ reviews
             │   sports-analytics-modeler (sports/game prediction; backtest → statistician sign-off)
             │
   frontend-engineer
             │
   qa-engineer → devops-engineer (deploy)
   research-librarian supports any step
```

## Running it
- `.claude/settings.json` sets `"agent": "orchestrator"`, so `claude` started in this repo *is* the orchestrator. Or explicitly: `claude --agent orchestrator`.
- The orchestrator's `tools` include `Agent(architect, ux-designer, …)` — an allowlist of the specialists it may spawn. This allowlist only applies when it runs as the main thread.
- Ask for a specialist directly with "use the qa-engineer agent to …" or `@qa-engineer`.
