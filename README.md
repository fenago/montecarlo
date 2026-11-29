# Monte Carlo Studio

Run a Monte Carlo analysis on any structured data, without building the model yourself.

1. **Data**: upload CSV, Excel or JSON, pick one of four samples, or pull a **live college football matchup** (ESPN).
2. **Question**: ask in plain English: *"What's the chance we close more than $400,000 this quarter?"*
3. **Model**: the app reads your columns and proposes a Monte Carlo model in plain words. Accept it or rephrase.
4. **Simulate**: knobs, sliders and distribution pickers are generated with sensible defaults. Press **Run**.

Results lead with the answer to your question, then the range of outcomes, what drives the result, and a CSV download.

## Run locally
```bash
npm install
npm run dev          # app only (proposals use the built-in proposer; live football needs functions)
npx netlify dev      # app + Netlify Functions (/api/propose-model, /api/cfb)
```
Checks: `npm run typecheck` · `npm test` · `npm run build` · `npm run e2e`

## Deploy to Netlify
Connect the repo in Netlify (build `npm run build`, publish `dist`; both are already in `netlify.toml`).
Optional: set `ANTHROPIC_API_KEY` in **Site settings → Environment variables** to enable "Use Claude for smarter proposals". Without it, the built-in proposer is used.

## Privacy
Parsing and simulation run in your browser. Data is only sent if you switch on Claude: column summaries plus up to 500 rows go to the proposal function. Live football calls fetch public scores only.

## How it was built
A team of Claude Code agents. Start `claude` in this repo to talk to the **orchestrator** (see `docs/agents/ROSTER.md`).
Docs index: [`docs/README.md`](docs/README.md).
