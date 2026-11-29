# Copy — Monte Carlo Studio

Owner: ux-designer · Last updated: 2026-11-29 · Flow: [`journeys.md`](journeys.md)

Every user-facing string, keyed by id. Frontend: put these in one strings module with the same keys; do not inline new copy without adding it here. `{placeholders}` are filled by the UI with formatted values (see §1).

**Voice:** answer first · second person · sentences ≤ 20 words · verbs on buttons · say what happened and what to do next · never "stochastic", "PDF", "σ", "iteration", "P50" in primary copy (allowed in "More details").

## 1. Formatting rules and plain-language translations

| Concept (engine) | Say this in the UI | Never in primary copy |
|---|---|---|
| P50 / median | **Most likely** | median, P50 |
| P5 | **Downside (1 in 20)** — "only 1 in 20 futures is lower" | P5, 5th percentile |
| P95 | **Upside (1 in 20)** — "only 1 in 20 futures is higher" | P95 |
| P5–P95 | **90% of futures fall between {p5} and {p95}** | confidence interval |
| trials | **simulated futures** | trials, iterations, draws |
| probability (target) | **chance** ("38% chance"), plus natural frequency ("about 2 in 5") | probability, likelihood |
| seed | **run number** ("Run #42 — repeatable") | seed, RNG |
| distribution | **shape of the uncertainty** / "how it varies" | distribution, PDF |
| sd | **spread** / "typical swing" | standard deviation, σ |
| coefficient of variation | **variability (±%)** | CV |
| Spearman rho | **influence** (Strong / Moderate / Small) | correlation, rho |
| bootstrap | **replay your history** | resample, bootstrap (except in the type name in parentheses) |
| standard error | **precision** ("results may shift by about ±{moe} between runs") | SE |

**Numbers**
- Currency: compact with symbol from the data, default `$`: `$372k`, `$1.2M`, `$84,000` when < $100k in tables. Headline uses compact.
- Percent: whole numbers in headlines (`38%`); one decimal only below 10% (`4.2%`); `< 1%` → "Less than 1%"; `> 99%` → "More than 99%".
- Days: `118 days`; Units: `912 units`; Number: thousands separators.
- Natural frequency for `{chanceWords}`: round probability to the nearest of: 1 in 100, 1 in 20, 1 in 10, 1 in 5, 1 in 4, 1 in 3, 2 in 5, 1 in 2, 3 in 5, 2 in 3, 3 in 4, 4 in 5, 9 in 10, 19 in 20, 99 in 100. Prefix "about".
- Multiplier: `×1.00`; variability: `±10%`.

## 2. Global

| id | String |
|---|---|
| `app.name` | Monte Carlo Studio |
| `app.tagline` | Turn a spreadsheet and a question into a range of likely outcomes. |
| `nav.step1` | 1 · Data |
| `nav.step2` | 2 · Question |
| `nav.step3` | 3 · Model |
| `nav.step4` | 4 · Simulate |
| `nav.stepLocked` | Finish the step before this one first. |
| `nav.startOver` | Start over |
| `nav.back.model` | Back to model |
| `toast.startOver` | Started over. |
| `toast.undo` | Undo |
| `toast.dataChanged` | New data loaded. We kept your question — propose a model again to update. |
| `toast.copied` | Summary copied. |
| `privacy.footer` | Your data stays in this browser. Nothing is uploaded or saved. Reloading the page clears it. |

## 3. Step 1 · Data

| id | String |
|---|---|
| `upload.heading` | Your data |
| `upload.title` | Drop a file here, or choose one |
| `upload.button` | Choose a file |
| `upload.hint` | CSV, Excel or JSON. One row per item or per period, with a header row. |
| `upload.privacy` | Everything stays in your browser. |
| `upload.loading` | Reading {fileName}… |
| `upload.summary` | {rows} rows · {columns} columns · {typeBreakdown} |
| `upload.typeBreakdown` | e.g. "2 numeric, 1 probability, 2 text" — counts per detected type, numeric types first |
| `upload.replace` | Replace |
| `upload.viewAll` | Show all {rows} rows |
| `upload.viewLess` | Show fewer rows |
| `upload.columnType.number` | number |
| `upload.columnType.currency` | currency |
| `upload.columnType.percent` | percent |
| `upload.columnType.probability` | 0–1 |
| `upload.columnType.date` | date |
| `upload.columnType.category` | category |
| `upload.columnType.text` | text |
| `upload.columnType.id` | ID |
| `upload.warnings.heading` | A few things to know about this file |
| `upload.warnings.skippedRows` | We skipped {n} rows that were empty or couldn't be read. |
| `upload.warnings.missing` | {column} is blank in {n} rows. We'll leave those rows out of anything that uses it. |
| `upload.warnings.mixed` | {column} mixes numbers and text. We used the {n} values that are numbers. |
| `upload.warnings.percentScale` | {column} looks like percentages (0–100). We'll read 45 as 45%. |
| `upload.warnings.large` | This is a big file ({rows} rows). Everything still works; simulations may take a little longer. |
| `upload.warnings.firstSheet` | This workbook has {n} sheets. We used "{sheet}". To use another, save it as its own file. |
| `upload.warnings.engine` | {message} *(pass-through for any other `Dataset.warnings` entry)* |
| `samples.label` | Or try a sample: |
| `samples.pipeline.name` | Sales pipeline |
| `samples.pipeline.description` | 24 open deals with amounts and win chances. |
| `samples.pipeline.question` | What's the chance we close more than $400,000 this quarter? |
| `samples.projects.name` | Project estimates |
| `samples.projects.description` | Tasks with optimistic, likely and pessimistic days. |
| `samples.projects.question` | How likely are we to finish within 120 days? |
| `samples.financials.name` | Monthly financials |
| `samples.financials.description` | Revenue, expenses and new customers by month. |
| `samples.financials.question` | What will total profit be over the next 12 months? |
| `samples.inventory.name` | Inventory demand |
| `samples.inventory.description` | Daily units demanded and supplier lead times. |
| `samples.inventory.question` | What's the risk of a stockout if we hold 900 units? |
| `samples.loading` | Loading the {name} sample… |

## 4. Step 2 · Question

| id | String |
|---|---|
| `question.heading` | What do you want to know? |
| `question.locked` | Add your data first. |
| `question.label` | Your question |
| `question.placeholder` | e.g. What's the chance we close more than $400,000 this quarter? |
| `question.hint` | Mention a column, a time horizon, or a target number. |
| `question.submit` | Propose a model |
| `question.disabledHint` | Type a question first. |
| `question.suggestions.label` | Ideas for this data: |
| `question.suggestions.target` | What's the chance {outputColumn} totals more than {roundedP75}? |
| `question.suggestions.range` | What's a realistic range for total {outputColumn}? |
| `question.suggestions.horizon` | What will {outputColumn} add up to over the next 12 {periodWord}s? |
| `claude.toggle` | Use Claude for smarter proposals |
| `claude.toggleHelp` | Sends your column names, summary numbers (like min, average and max) and up to 20 rows to Claude to suggest a better model. The rest of your data and the simulation stay in your browser. |
| `claude.toggleOn` | On — Claude will see column summaries and up to 20 rows. |

## 5. Step 3 · Proposed model

| id | String |
|---|---|
| `proposal.heading` | Proposed model |
| `proposal.loading` | Reading your question… |
| `proposal.loadingClaude` | Asking Claude for a model… |
| `proposal.confidence.high` | Strong fit |
| `proposal.confidence.medium` | Reasonable fit — worth a check |
| `proposal.confidence.low` | Rough fit — see other options below |
| `proposal.confidence.help` | How well your question and columns match this kind of model. |
| `proposal.fact.output` | Output |
| `proposal.fact.inputs` | Uncertain inputs |
| `proposal.fact.inputsRows` | {n} per {rowNoun} |
| `proposal.fact.inputsVars` | {n} |
| `proposal.fact.answers` | Answers |
| `proposal.answers.above` | Chance of more than {target} |
| `proposal.answers.below` | Chance of {target} or less |
| `proposal.answers.range` | Likely range of {outputLabel} |
| `proposal.assumptionsHeading` | Assumptions you can change next |
| `proposal.assumptionsHint` | You'll be able to adjust each of these on the next screen. |
| `proposal.guessedColumns` | Your question didn't name a column, so we picked {columns}. Mention a column to steer it. |
| `proposal.alternatives.heading` | Other ways to model this |
| `proposal.alternatives.try` | Try this |
| `proposal.whyHeading` | Why this model? |
| `proposal.source.heuristic` | Proposed by the built-in proposer. |
| `proposal.source.claude` | Proposed with Claude. |
| `proposal.fallbackNote` | Claude wasn't available, so we used the built-in proposer. |
| `proposal.outdated` | You've edited your question since this was proposed. |
| `proposal.proposeAgain` | Propose again |
| `proposal.rephrase` | Rephrase question |
| `proposal.accept` | Looks right — build controls |

Model text (`spec.title`, `spec.explanation`, `spec.assumptions`) is generated by the proposer. Rules for the ai-model-proposer: title ≤ 60 characters, "Name — what happens in one clause"; explanation ≤ 80 words, names columns exactly, says what one simulated future does and how many are run, no jargon; each assumption ≤ 12 words and maps to a control on the next screen. Reference example (weighted pipeline):

> **Weighted pipeline — each deal closes or it doesn't**
> In every simulated future, each of your 24 deals wins with its own `win_probability`. A winning deal brings in its `amount`, give or take 10%. We add up the winners and repeat 10,000 times to show the full range of outcomes.
> Assumptions: Deals are independent of each other · Deal size varies ±10% · Win chances are taken as recorded in your file

## 6. Step 4 · Controls

| id | String |
|---|---|
| `controls.heading` | Assumptions |
| `controls.intro` | These defaults already work. Change anything you disagree with, then run. |
| `controls.group.target` | Your target |
| `controls.group.assumptions` | Assumptions |
| `controls.group.inputs` | Uncertain inputs |
| `controls.group.more` | More options |
| `controls.reset` | Reset to defaults |
| `controls.resetDone` | Controls reset to the proposed defaults. |
| `controls.addTarget` | Add a target |
| `controls.removeTarget` | Remove target |
| `controls.fromColumn` | From column {column} |
| `controls.typeLabel` | Shape |
| `controls.preview` | Preview of the shape |

### 6.1 Global knobs (`ParameterDef` labels and help)

| id | Label | Value format / `aria-valuetext` | Help text |
|---|---|---|---|
| `param.target.value` | Target | `$400k` | The number your question is about. We'll tell you the chance of reaching it. |
| `param.target.direction` | I want the result to be | options: "More than the target" / "At or under the target" | Pick "at or under" for budgets, deadlines and stock limits. |
| `param.trials` | Simulated futures | `10,000` / "10,000 simulated futures" | How many possible futures to try. More gives steadier numbers but takes longer. 10,000 is plenty for most questions. |
| `param.trials.options` | — | 1,000 (quick look) · 10,000 (recommended) · 50,000 · 100,000 | — |
| `param.seed` | Run number | `#42` | Same run number and settings give the same results, so you can repeat or share a run. |
| `param.seed.new` | New run number | — | — |
| `param.amountCv` | {Amount} variability | `±10%` / "plus or minus 10 percent" | How far each {amount} might land from what's recorded. ±10% means most land within 10% either way. |
| `param.probabilityMultiplier` | Win-chance adjustment | `×1.00` / "times 1.00, as recorded" | Scale every {rowNoun}'s chance up or down. ×0.8 if your team tends to be optimistic. Capped at 100%. |
| `param.threePointShape` | Estimate shape | options: "Smooth (PERT)" / "Straight-line (Triangular)" | How your low / likely / high estimates are blended. Smooth leans toward "most likely"; straight-line gives the extremes more weight. |
| `param.horizon` | Periods to simulate | `12 months` | How many {periodWord}s each simulated future covers. |
| `param.aggregate` | Combine periods by | options: Total · Average · Final period · Lowest · Highest | How the per-{periodWord} results become one answer. |
| `param.sampling` | How to vary inputs | options: "Replay whole past {periodWord}s" / "Vary each input separately" | Replaying whole {periodWord}s keeps things that move together (like revenue and expenses) together. |
| `param.truncateAtZero` | Never below zero | toggle on/off | Use for things that can't be negative, like sales or units. |

`{Amount}`, `{amount}`, `{rowNoun}`, `{periodWord}` come from the spec: amount column label, label column's noun (default "item"; "deal" for pipelines, "task" for estimates), `periodLabel` (default "period").

### 6.2 Distribution types (picker options and tooltips)

| id | Picker label | Tooltip / help |
|---|---|---|
| `dist.normal` | Bell curve (Normal) | Most values sit near the typical value; big swings either way are rare and equally likely. Good for measures that hover around an average. |
| `dist.lognormal` | Skewed, never negative (Lognormal) | Usually modest, occasionally much larger — never below zero. Good for sales, costs and durations with a long tail. |
| `dist.triangular` | Low / likely / high (Triangular) | Straight-line blend of your lowest, most likely and highest guesses. Extremes get noticeable weight. |
| `dist.pert` | Low / likely / high, smooth (PERT) | Like Triangular but leans more toward "most likely". The usual choice for expert estimates. |
| `dist.uniform` | Anything in a range (Uniform) | Every value between low and high is equally likely. Use when you only know the limits. |
| `dist.empirical` | Replay your history (Historical) | Picks real values from your column at random. No shape is assumed — the future looks like your past. |
| `dist.constant` | Fixed (no uncertainty) | Uses one value every time. Use for things you know for sure. |
| `dist.changed` | — | Shape changed to {type}. We kept the same typical value and range. |

### 6.3 Distribution parameters

| id | Label | Help |
|---|---|---|
| `distParam.mean` | Typical value | The middle of the bell; the value you'd expect on average. |
| `distParam.sd` | Spread | How far values typically land from the typical value. About 2 in 3 land within one spread. |
| `distParam.lognormal.mean` | Average | The long-run average, including the occasional big value. |
| `distParam.lognormal.sd` | Spread | Bigger spread means a longer tail of high values. |
| `distParam.min` | Lowest plausible | The lowest value you'd realistically expect. |
| `distParam.mode` | Most likely | The value you'd bet on if you had to pick one. |
| `distParam.max` | Highest plausible | The highest value you'd realistically expect. |
| `distParam.uniform.min` | Low | Nothing below this. |
| `distParam.uniform.max` | High | Nothing above this. |
| `distParam.column` | Use history from | The column whose past values we replay. |
| `distParam.column.summary` | — | {n} past values, from {min} to {max}. |
| `distParam.value` | Fixed value | Used in every simulated future. |
| `distParam.exact` | Exact value for {label} | *(accessible name of the number box beside each slider)* |

### 6.4 Validation errors

| id | String |
|---|---|
| `errors.param.order` | "Most likely" must be between "Lowest plausible" and "Highest plausible". |
| `errors.param.minMax` | "Low" must be less than "High". |
| `errors.param.negative` | Spread can't be negative. |
| `errors.param.notNumber` | Enter a number, like 400000. |
| `errors.param.outOfRange` | Use a value between {min} and {max}. |
| `errors.param.trials` | Choose between 1,000 and 200,000 simulated futures. |
| `run.blockedHint` | Fix {n} highlighted setting(s) to run. |

## 7. Run

| id | String |
|---|---|
| `run.button` | Run simulation |
| `run.again` | Run again |
| `run.cancel` | Cancel |
| `run.progress` | Simulating futures… {done} of {total} |
| `run.timeLeft` | About {seconds} s left |
| `run.cancelled` | Stopped. Nothing changed — your earlier results are still shown. |
| `run.cancelledFirst` | Stopped before finishing. Run again when you're ready. |
| `run.newSeedNote` | Same settings, fresh random draws (run #{seed}). Small differences are normal. |
| `run.done.sr` | Simulation finished. {headline} |
| `errors.run.model` | The model couldn't run: {message}. Go back to the model or adjust the highlighted setting. |
| `errors.run.crashed` | The simulation stopped unexpectedly. Try fewer simulated futures, or reload the page. |
| `errors.run.noWorker` | Your browser blocked background processing. Try another browser, or reload the page. |

## 8. Results

| id | String |
|---|---|
| `results.empty` | Run the simulation to see your answer here. |
| `results.headline.above` | {probability} chance of more than {target} |
| `results.headline.below` | {probability} chance of {target} or less |
| `results.headline.stockout` | {probability} chance of a stockout *(template `lead-time-demand`, direction above; answer tile label "Stockout risk")* |
| `results.subline.stockout` | Demand during the lead time exceeds your {target} in {chanceWords} simulated futures. |
| `results.headline.none` | Most likely {outputLabel}: {p50}; 90% of futures fall between {p5} and {p95} |
| `results.subline.target` | That's about {chanceWords} simulated futures. |
| `results.subline.none` | Based on {trials} simulated futures. |
| `results.probability.low` | Less than 1% |
| `results.probability.high` | More than 99% |
| `results.targetOutside` | Your target is outside every simulated future, so treat this as "very unlikely" (or "almost certain"), not impossible. |
| `results.tile.p50` | Most likely |
| `results.tile.p5` | Downside (1 in 20) |
| `results.tile.p95` | Upside (1 in 20) |
| `help.p50` | Half of the simulated futures came in below this, half above. |
| `help.p5` | Only 1 in 20 futures came in lower than this. A cautious planning number. |
| `help.p95` | Only 1 in 20 futures came in higher than this. A stretch outcome. |
| `results.chart.title` | Range of {outputLabel} |
| `results.chart.caption` | {trials} simulated futures · run #{seed} |
| `results.chart.targetLabel` | Target {target} |
| `results.chart.yAxis` | Number of futures |
| `results.chart.alt` | Bar chart of {trials} simulated futures. Values range from {min} to {max}, peaking near {mode}. {targetSentence} |
| `results.chart.altTarget` | {probability} of futures are {directionWord} the target of {target}. |
| `results.chart.showTable` | Show as table |
| `results.chart.hideTable` | Show as chart |
| `results.chart.table.range` | Range |
| `results.chart.table.count` | Futures |
| `results.drivers.heading` | What drives the result |
| `results.drivers.help` | Longer bars matter more. Narrow these down and your range narrows too. |
| `results.drivers.strength.strong` | Strong influence |
| `results.drivers.strength.moderate` | Moderate influence |
| `results.drivers.strength.small` | Small influence |
| `results.drivers.direction.up` | higher {label} → higher result |
| `results.drivers.direction.down` | higher {label} → lower result |
| `results.drivers.more` | + {n} more, each with a small effect |
| `results.drivers.none` | No single input stands out. The range comes from many small uncertainties adding up. |
| `results.summary.heading` | In plain English |
| `results.summary.target` | You have roughly {chanceWords} chance of {targetPhrase}. |
| `results.summary.targetPhrase.above` | reaching more than {target} |
| `results.summary.targetPhrase.below` | staying at or under {target} |
| `results.summary.range` | Most likely you'll land near {p50}; 9 in 10 futures fall between {p5} and {p95}. |
| `results.summary.driver` | {topDriver} matters more than anything else{rowSuffix}. |
| `results.summary.driverRowSuffix` | in the {rowNoun} list *(rows models: " in the pipeline" for pipelines)* |
| `results.summary.noDriver` | No single input dominates the outcome. |
| `results.summary.copy` | Copy summary |
| `results.stale` | Settings changed since this run. |
| `results.staleAction` | Run again to update |
| `results.degenerate` | Every simulated future gave the same result, {value}. Nothing in this model is uncertain — check that at least one input has a spread. |
| `results.download` | Download results (CSV) |
| `results.downloadHelp` | One row per simulated future, plus a summary at the top. |
| `results.download.filename` | {datasetName}-simulation-run{seed}.csv |
| `results.details.heading` | More details |
| `results.details.mean` | Average (mean) |
| `results.details.percentiles` | 10th / 25th / 75th / 90th percentile |
| `results.precision` | With {trials} futures, the chance shown may shift by about ±{moe} between runs. |
| `results.details.duration` | Ran in {seconds} s |

Strength thresholds: |rho| ≥ 0.5 strong, ≥ 0.2 moderate, else small; `results.drivers.none` when the top |rho| < 0.2. `{moe}` for probabilities = 1.96·√(p(1−p)/trials), shown as a percentage point.

Plain-English paragraph assembly: with target → `summary.target` + `summary.range` + (`summary.driver` | `summary.noDriver`); without target → `summary.range` + driver sentence. Example (pipeline sample): "You have roughly a 2-in-5 chance of reaching more than $400k. Most likely you'll land near $372k; 9 in 10 futures fall between $241k and $508k. Litware platform matters more than anything else in the pipeline."

CSV layout: first lines `# Question: {question}`, `# Model: {spec.title}`, `# Simulated futures: {trials}, run #{seed}`, `# Most likely,{p50}`, `# Downside (1 in 20),{p5}`, `# Upside (1 in 20),{p95}`, `# Chance of target,{probability}` (if target); then header `future,{outputLabel}` and one row per sample, raw numbers (no currency symbols).

## 9. Errors (data and proposal)

| id | String |
|---|---|
| `errors.unsupportedType` | We can't read {extension} files. Use CSV, Excel (.xlsx, .xls) or JSON. |
| `errors.parseFailed` | We couldn't read {fileName}. Check that it has a header row and one item per row, or try a sample. |
| `errors.empty` | {fileName} has no rows of data. Check you exported the right sheet, or try a sample. |
| `errors.noNumeric` | We couldn't find any numbers in this file. Check the header row, or try a sample. |
| `errors.tooLarge` | This file is {size} — larger than the 100 MB we can handle in a browser. Filter it to the rows you need and try again. |
| `errors.jsonShape` | This JSON isn't a list of records. Use an array like [{"deal": "A", "amount": 100}]. |
| `errors.proposeFailed` | We couldn't build a model from that question. Try naming a column and a target, like "chance amount totals more than 400,000". |
| `errors.sampleFailed` | The sample didn't load. Check your connection and try again. |
