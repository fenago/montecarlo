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
| `toast.dataChanged` | New data loaded. We kept your question and notes — propose a model again to update. |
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

Spec for §3.1–3.4: [`data-context.md`](data-context.md).

### 3.1 Data health and columns

| id | String |
|---|---|
| `health.clean` | Looks clean — no blanks, unusual values or duplicates. |
| `health.issues` | {n} things to check below. The defaults already handle them. |
| `health.fixAll` | Fix all with recommended settings |
| `health.fixed` | {n} fixes applied to a working copy. Your file is unchanged. |
| `health.showOriginal` | Show original values |
| `columns.heading` | Your columns |
| `columns.intro` | We guessed how to use each one. Change anything that's wrong. |
| `columns.col.name` | Column |
| `columns.col.looks` | What it looks like |
| `columns.col.role` | Use as |
| `columns.col.unit` | Unit |
| `columns.col.include` | Use |
| `columns.include.a11y` | Use {column} in the model |
| `columns.role.a11y` | How to use {column} |
| `columns.unit.a11y` | Unit for {column} |
| `columns.showAll` | Show all {n} columns |
| `columns.showFewer` | Show fewer columns |
| `columns.notUsed` | Not used |
| `columns.roleClash` | {otherColumn} is already the {role}. |
| `columns.roleClash.swap` | Swap them |
| `columns.roleClash.both` | Use both |
| `columns.role.invalid` | Not available — {column} doesn't contain {kind}. |
| `columns.changed.a11y` | {column} will be used as {role}. |
| `columns.type.amount` | Amount (money) |
| `columns.type.number` | Number |
| `columns.type.percent` | Percent |
| `columns.type.probability` | Chance (0–1) |
| `columns.type.date` | Date |
| `columns.type.category` | Category |
| `columns.type.text` | Text |
| `columns.type.id` | ID (row name) |
| `columns.role.amount` | Amount (money or value) |
| `columns.role.probability` | Chance it happens (0–1 or %) |
| `columns.role.low` | Low estimate |
| `columns.role.mode` | Likely estimate |
| `columns.role.high` | High estimate |
| `columns.role.date` | Date or period |
| `columns.role.quantity` | Count or quantity |
| `columns.role.duration` | Time it takes |
| `columns.role.label` | Name of each row |
| `columns.role.group` | Group (rows in a group move together) |
| `columns.role.ignore` | Don't use this column |
| `columns.unit.currency` | Currency ({symbol}) |
| `columns.unit.currencyOther` | Other currency… |
| `columns.unit.percent` | Percent |
| `columns.unit.days` | Days |
| `columns.unit.units` | Units |
| `columns.unit.number` | Plain number |

### 3.2 Data-quality flags and fixes

| id | String |
|---|---|
| `flag.missing` | {n} blank ({pct}) |
| `flag.missing.help` | {n} of {rows} rows have no {column}. By default we skip just those cells. |
| `flag.outliers` | {n} unusual values |
| `flag.outliers.help` | These are far from the rest of {column}: {examples}. Keep them if they could happen again. |
| `flag.mixed` | {n} values aren't numbers |
| `flag.mixed.help` | We used the {count} values that are numbers. Others: {examples}. |
| `flag.duplicates` | {n} rows appear twice |
| `flag.percentScale` | Read as percent |
| `flag.percentScale.help` | {column} looks like 0–100, so we read 45 as 45%. |
| `flag.constant` | Same value in every row |
| `fix.fillMedian` | Fill with typical value |
| `fix.dropRows` | Remove those rows |
| `fix.cap` | Cap them |
| `fix.exclude` | Leave them out |
| `fix.keep` | Keep |
| `fix.removeDuplicates` | Remove duplicates |
| `fix.plainNumbers` | They're plain numbers |
| `fix.dontUse` | Don't use |
| `fix.showValues` | Show them |
| `fix.done.fill` | Filled {n} blanks with {value}. |
| `fix.done.dropRows` | Removed {n} rows. |
| `fix.done.cap` | Capped {n} values at {limit}. |
| `fix.done.exclude` | Left out {n} unusual values. |
| `fix.done.duplicates` | Removed {n} duplicate rows. |
| `toast.fixApplied` | {fixDone} Your file is unchanged. |
| `toast.fixesApplied` | Applied {n} recommended fixes. Your file is unchanged. |

### 3.3 Tell us about this data

| id | String |
|---|---|
| `context.label` | Tell us about this data |
| `context.optional` | Optional |
| `context.hint` | Anything a colleague would need to know: what a row is, units, what's unusual, what moves together. |
| `context.placeholder.default` | e.g. Each row is a month of sales in euros. March 2023 had a one-off bulk order. |
| `context.placeholder.pipeline` | e.g. Each row is a deal in our Q3 pipeline. Amounts are in USD. Deals in the same industry tend to close together. |
| `context.placeholder.projects` | e.g. Each row is a task. Days are working days. Our estimates usually run about 20% optimistic. |
| `context.placeholder.financials` | e.g. Each row is a month. Amounts are in USD. December is always our busiest month, and revenue has grown steadily. |
| `context.placeholder.inventory` | e.g. Each row is a day. Demand spikes on public holidays. Lead times got longer after we changed supplier in March. |
| `context.placeholder.matchup` | e.g. Each row is one game. Early-season games matter less. The starting quarterback was injured for weeks 4–6. |
| `context.counter` | {used} of 1,000 characters |
| `context.tooLong` | That's {over} characters over the limit. Shorten it a little — we'll keep what you've written. |
| `context.chips.label` | Quick add: |
| `context.chips.more` | More |
| `context.chips.fewer` | Fewer |
| `context.chip.rowIsPeriod` | Each row is a period |
| `context.chip.rowIsItem` | Each row is a deal / task / item |
| `context.chip.oneOffSpike` | Contains a one-off spike |
| `context.chip.growsOverTime` | Values grow over time |
| `context.chip.seasonal` | Seasonal business |
| `context.chip.cantBeNegative` | Can't go below zero |
| `context.chip.moveTogether` | Things move together |
| `context.chip.optimistic` | Estimates run optimistic |
| `context.chip.recentMatters` | Recent data matters most |
| `context.chipText.rowIsPeriod` | Each row is one {period}. |
| `context.chipText.rowIsItem` | Each row is one {rowNoun}. |
| `context.chipText.oneOffSpike` | There's a one-off spike that won't repeat. |
| `context.chipText.growsOverTime` | Values tend to grow over time. |
| `context.chipText.seasonal` | The business is seasonal. |
| `context.chipText.cantBeNegative` | These values can't be negative. |
| `context.chipText.moveTogether` | Some of these tend to move together. |
| `context.chipText.optimistic` | Our estimates tend to be optimistic. |
| `context.chipText.recentMatters` | Recent periods matter more than old ones. |
| `context.ask.rowNoun` | Each row is one… |
| `context.ask.rowNoun.options` | Deal · Task · Project · Item · Other… |
| `context.ask.period` | Each row covers one… |
| `context.ask.period.options` | Day · Week · Month · Quarter · Year |
| `context.understood.heading` | We'll use this: |
| `context.understood.remove` | Remove "{text}" |
| `context.understood.removed` | Removed. We won't use "{text}". |
| `context.understood.rowNoun` | Each row is a {rowNoun}. |
| `context.understood.period` | Each row is one {period}, in order of {column}. |
| `context.understood.currency` | Amounts are in {currencyName} ({symbol}). |
| `context.understood.spike` | Look for one-off spikes and suggest leaving them out. |
| `context.understood.growth` | Check for growth over time. |
| `context.understood.seasonal` | Look for a pattern that repeats every {cycle}. |
| `context.understood.nonNegative` | Never go below zero. |
| `context.understood.together` | Keep {things} linked so they move together. |
| `context.understood.togetherGroup` | {rowNoun}s in the same {column} move together. |
| `context.understood.optimistic` | Start from slightly less optimistic estimates (you can change this). |
| `context.understood.recent` | Give recent {period}s more weight. |
| `context.howUsed.toggle` | How is this used? |
| `context.howUsed` | Your notes help us pick the right kind of model and sensible defaults — what a row means, whether values grow, what moves together. We show what we picked up under "We'll use this", and you can remove anything we got wrong. The built-in model builder reads your notes in your browser. If you turn on Claude, your notes are sent with your question. |
| `context.privacy` | Your notes stay in this browser unless you turn on Claude in the next step. |
| `context.privacyNoClaude` | Your notes stay in this browser. |

### 3.4 Data preparation

| id | String |
|---|---|
| `prep.heading` | Data preparation |
| `prep.summary` | Blanks: {missing} · Unusual values: {outliers}{timePart}{trendPart}{seasonPart} |
| `prep.summary.time` | · Time: {granularity} (from {column}) |
| `prep.summary.trend` | · Growth: {trend} |
| `prep.summary.season` | · Seasonal: {seasonality} |
| `prep.reset` | Reset preparation |
| `prep.resetDone` | Preparation reset to the defaults. |
| `prep.missing.label` | Blank cells |
| `prep.missing.omit` | Skip just the blank cells |
| `prep.missing.median` | Fill with the typical value |
| `prep.missing.dropRows` | Remove the whole row |
| `prep.missing.help` | Skipping uses every value you have. Removing whole rows keeps rows consistent across columns. |
| `prep.missing.short.omit` | skipped |
| `prep.missing.short.median` | filled |
| `prep.missing.short.dropRows` | rows removed |
| `prep.outliers.label` | Unusual values |
| `prep.outliers.keep` | Keep them |
| `prep.outliers.cap` | Cap them at a sensible limit |
| `prep.outliers.exclude` | Leave them out |
| `prep.outliers.help` | Capping keeps the row but pulls extreme values in. Leave them out only if they really won't happen again. |
| `prep.outliers.short.keep` | kept |
| `prep.outliers.short.cap` | capped |
| `prep.outliers.short.exclude` | left out |
| `prep.time.label` | Time column |
| `prep.time.none` | None — rows aren't in time order |
| `prep.time.help` | Tells us the order of your rows, so we can spot growth and seasons. |
| `prep.time.unreadable` | We couldn't read {column} as dates, so we'll use the row order instead. |
| `prep.granularity.label` | Each row covers |
| `prep.granularity.auto` | Auto ({detected}) |
| `prep.granularity.options` | Day · Week · Month · Quarter · Year |
| `prep.granularity.help` | Detected from the gaps between your dates. |
| `prep.trend.label` | Values grow over time |
| `prep.trend.auto` | Auto |
| `prep.trend.none` | No growth |
| `prep.trend.linear` | By a steady amount |
| `prep.trend.percent` | By a steady percentage |
| `prep.trend.help` | Auto checks your history and only adds growth if it's clearly there. |
| `prep.trend.detected` | We see growth of about {rate} per {period}. |
| `prep.trend.notDetected` | We don't see clear growth in your history. |
| `prep.season.label` | Seasonal pattern |
| `prep.season.auto` | Auto |
| `prep.season.off` | Off |
| `prep.season.on` | On |
| `prep.season.help` | A pattern that repeats every {cycle}. We need at least two full cycles of history to spot one. |
| `prep.season.detected` | Busiest: {peak} (about {peakPct} above average). Quietest: {trough}. |
| `prep.season.notEnough` | You have {n} {period}s of history — not enough to confirm a yearly pattern. |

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
| `claude.toggleHelp` | Sends your question, your notes about the data, your column names and settings, summary numbers (like min, average and max) and up to {rowLimit} rows to Claude to suggest a better model. The rest of your data and the simulation stay in your browser. |
| `claude.toggleOn` | On — Claude will see your notes, column summaries and up to {rowLimit} rows. |

`{rowLimit}` comes from the server config. **Open issue:** `QuestionPanel.tsx` currently says 500 rows; this file previously said 20. The disclosure must state the real number — architect to confirm.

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
| `proposal.outdatedData` | You've changed your data settings since this was proposed. |
| `proposal.notesUsed` | From your notes: {items} |

### 5.1 Model quality

| id | String |
|---|---|
| `quality.heading` | Model quality |
| `quality.grade.A` | Solid |
| `quality.grade.B` | Usable — check the notes below |
| `quality.grade.C` | Shaky — read the checks before relying on it |
| `quality.grade.pending` | Checking… |
| `quality.grade.a11y` | Model quality {grade}: {label} |
| `quality.help` | We grade the model on three things: how much history each input has, how well the shapes fit your data, and — for projections — how it did when we tested it on your recent past. |
| `quality.reason.enoughData` | {n} {period}s of history for each input |
| `quality.reason.littleData` | Only {n} values for {input} — the range may be too narrow |
| `quality.reason.goodFit` | Shapes fit your data well |
| `quality.reason.roughFit` | {input} fits only roughly |
| `quality.reason.linked` | {a} and {b} move together — kept linked |
| `quality.reason.trend` | Includes growth of about {rate} per {period} |
| `quality.reason.seasonal` | Includes your seasonal pattern |
| `quality.reason.estimates` | Built from your estimates, not history |
| `quality.reason.validated` | Passed a test on your recent history |
| `quality.reason.validationFailed` | Missed too often when tested on your recent history |

### 5.2 Validation (projections)

| id | String |
|---|---|
| `validation.running` | Testing on your recent history… |
| `validation.result.asExpected` | Tested on your last {holdout} {period}s: the likely range (8 in 10) caught {hits} of {holdout} actual values. That's about what we'd expect. |
| `validation.result.tooNarrow` | Tested on your last {holdout} {period}s: the likely range caught only {hits} of {holdout} actual values. The real range is probably wider. |
| `validation.result.tooWide` | Tested on your last {holdout} {period}s: the likely range caught all {holdout}, and was much wider than needed. The real range is probably narrower. |
| `validation.notEnough` | Not enough history to test this model (we need at least {min} {period}s). |
| `validation.how` | We built the model without your last {holdout} {period}s, then checked how often the real values landed inside its likely range. |

`{level}` is fixed at 80 % in v1 and always said as "8 in 10" in primary copy.

### 5.3 Checks (model critic)

| id | String |
|---|---|
| `checks.heading` | Checks |
| `checks.severity.fix` | Worth fixing |
| `checks.severity.info` | Good to know |
| `checks.allPassed` | {n} checks passed |
| `checks.showMore` | Show {n} more |
| `checks.dismiss` | Dismiss this check |
| `checks.dismissed` | Dismissed checks ({n}) |
| `checks.restore` | Bring back |
| `check.spike` | {column} has {n} one-off spikes ({examples}). They make the range much wider. |
| `check.spike.fix` | Leave them out |
| `check.spike.alt` | Keep them |
| `check.littleData` | Only {n} values for {input}. With this little history, the range shown is probably too narrow. |
| `check.littleData.fix` | Account for limited data |
| `check.linked` | {a} and {b} move together in your history (when one is high, so is the other). |
| `check.linked.fix` | Keep them linked |
| `check.linked.alt` | Treat as independent |
| `check.trendFound` | {column} grows by about {rate} per {period}, but the model ignores growth. |
| `check.trendFound.fix` | Include growth |
| `check.trendNotFound` | Your notes say values grow, but we don't see clear growth in {column}. |
| `check.trendNotFound.fix` | Follow the data |
| `check.trendNotFound.alt` | Include growth anyway |
| `check.seasonFound` | {column} has a repeating pattern: {peak} runs about {peakPct} above average. |
| `check.seasonFound.fix` | Use the pattern |
| `check.seasonFound.alt` | Ignore it |
| `check.seasonShort` | Your notes say the business is seasonal, but {n} {period}s isn't enough to measure the pattern reliably. |
| `check.seasonShort.fix` | Use a gentle pattern |
| `check.seasonShort.alt` | Turn seasons off |
| `check.roughFit` | No standard shape fits {input} well — it has {feature}. |
| `check.roughFit.fix` | Replay your history instead |
| `check.duplicates` | {n} rows appear twice. If they're the same {rowNoun}, they're counted twice. |
| `check.duplicates.fix` | Remove duplicates |
| `check.negative` | Some simulated {input} values go below zero, which your notes say can't happen. |
| `check.negative.fix` | Never below zero |
| `check.groupMissing` | Your notes say {rowNoun}s move together, but no column groups them. |
| `check.groupMissing.fix` | Choose a group column |
| `check.optimistic` | Your notes say estimates run optimistic. We've lowered win chances to ×{multiplier}. |
| `check.optimistic.alt` | Use them as recorded |
| `check.validation` | When tested on your recent history, the likely range missed {misses} of {holdout} actual values. |
| `check.validation.fix` | Widen the range |

### 5.4 How we fit each input

| id | String |
|---|---|
| `fits.heading` | How we fit each input |
| `fits.summary.allGood` | {n} inputs · all fit well |
| `fits.summary.some` | {n} inputs · {k} fit only roughly |
| `fits.quality.good` | Good fit |
| `fits.quality.fair` | Fair fit |
| `fits.quality.rough` | Rough fit |
| `fits.why.skewed` | Best of {k} shapes for your {n} {period}s: mostly modest values with a few large ones. |
| `fits.why.bell` | Best of {k} shapes for your {n} values: they cluster evenly around {typical}. |
| `fits.why.history` | No standard shape fits well, so we replay your {n} past values as they are. |
| `fits.why.fromEstimates` | From your low, likely and high estimates — no history to fit. |
| `fits.why.fixed` | You set this as fixed, so it doesn't vary. |
| `fits.why.limited` | Fitted from only {n} values, so we've widened it to allow for what we haven't seen. |
| `fits.alsoConsidered` | Also considered |
| `fits.useShape` | Use this shape |
| `fits.chart.a11y` | *(not used — sparklines are decorative; meaning is in the fit word and the "why" sentence)* |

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

### 6.1a How inputs behave (Controls group 5)

| id | Label | Value format / `aria-valuetext` | Help text |
|---|---|---|---|
| `behave.heading` | How inputs behave | — | — |
| `behave.summary` | — | "Linked: {corr} · Limited data: {paramUnc} · Growth: {trend} · Seasonal: {season}" (omit parts that don't apply) | — |
| `behave.corr` | Inputs move together | options: "Auto (from your data)" / "Independent" / "Linked" | Linked inputs rise and fall together, which widens the range. Auto measures this from your history. |
| `behave.corr.strength` | How strongly | `Moderately` / "moderately linked, 0.5" (Slightly ≤ 0.3 · Moderately ≤ 0.6 · Strongly > 0.6) | Stronger links mean good and bad outcomes bunch together. |
| `behave.corr.auto.readout` | — | "Auto — {strengthWord} ({a} and {b})" | — |
| `behave.group` | Group that moves together | select of category columns · "None" | {rowNoun}s in the same group tend to win or lose together, like deals in one industry. |
| `behave.paramUnc` | Account for limited data | toggle on/off | With only {n} values, even the average is uncertain. On widens the range to reflect that. Recommended under 30 values. |
| `behave.trend` | Growth over time | options as `prep.trend.*`, plus readout "about {rate} per {period}" | Same setting as in Data preparation. |
| `behave.season` | Seasonal pattern | options as `prep.season.*` | Same setting as in Data preparation. |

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
