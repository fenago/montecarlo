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
| `health.issues.one` | 1 thing to check below. The default already handles it. |
| `health.fixAll` | Fix all with recommended settings |
| `health.fixed` | {n} fixes applied to a working copy. Your file is unchanged. |
| `health.fixed.one` | 1 fix applied to a working copy. Your file is unchanged. |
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
| `toast.fixesApplied.one` | Applied 1 recommended fix. Your file is unchanged. |

**Plural rule (all sections):** every string with a `{n}` count has a `.one` variant when the sentence changes in the singular (noun, verb, "it/them", "that value/those values"). Where no `.one` key is listed, the frontend still writes "1 row", never "1 rows". Engine messages use the same rule (`plural()` in `critic.ts`).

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

#### 3.3a "We'll use this" lines for every hint kind

Built in `src/engine/hints.ts` (`chipHint`, `interpretNotes`). Same placeholders as above. `{fromPart}` = " from {period}" or empty; `{period}` dates use `formatPeriod` ("Sep 2024"). "Source" points at the code that writes the string today; **reworded** means the code must change to match.

| id | String | Source |
|---|---|---|
| `context.understood.period.noTime` | Each row is one {period}. | hints.ts:358, 446 |
| `context.understood.currency.column` | {column} is in {currencyName} ({symbol}). | hints.ts:651 (kind `unit`) |
| `context.understood.unit` | Values are in {unit}. | hints.ts:655 (kind `unit`; {unit} = days · units) |
| `context.understood.unit.column` | {column} is in {unit}. | hints.ts:655 |
| `context.understood.spike.column` | Look for one-off spikes in {column} and suggest leaving them out. | hints.ts:486 |
| `context.understood.adjust` | Take {amount} off {column} in {period}: it was a one-off. | hints.ts:474 |
| `context.understood.exclude` | Leave out {period}: it was a one-off. | hints.ts:480 |
| `context.understood.exclude.column` | Leave out {period} from {column}: it was a one-off. | hints.ts:480 |
| `context.understood.exclude.plain` | Leave out {period}. | hints.ts:492 |
| `context.understood.level.pctUp` | Raise {column} by {pct}%{fromPart}. | hints.ts:509 |
| `context.understood.level.pctDown` | Lower {column} by {pct}%{fromPart}. | hints.ts:509 |
| `context.understood.level.amountUp` | Raise {column} by {amount} a {period}{fromPart}. | hints.ts:519 |
| `context.understood.level.amountDown` | Lower {column} by {amount} a {period}{fromPart}. | hints.ts:519 |
| `context.understood.drift.grow` | Grow {column} by {rate} a year{fromPart}. | hints.ts:541 ({column} falls back to "your values" — **reworded** from "the values") |
| `context.understood.drift.shrink` | Shrink {column} by {rate} a year{fromPart}. | hints.ts:541 |
| `context.understood.noGrowth` | Don't expect growth over time. | hints.ts:545 |
| `context.understood.decline` | Check for a decline over time. | hints.ts:549 |
| `context.understood.notSeasonal` | Don't look for a seasonal pattern. | hints.ts:457 |
| `context.understood.together.default` | Keep these values linked so they move together. | hints.ts:383, 573 |
| `context.understood.independent` | Treat {things} as independent of each other. | hints.ts:556 (**reworded**: adds "of each other"; {things} falls back to "these values") |
| `context.understood.nonNegative.column` | {column} never goes below zero. | hints.ts:582 |
| `context.understood.bound.min` | {column} is never under {value}. | hints.ts:592 |
| `context.understood.bound.max` | {column} is never over {value}. | hints.ts:592 |
| `context.understood.biasPct.optimistic` | Your estimates run about {pct}% optimistic, so we'll allow for that (you can change this). | hints.ts:606 |
| `context.understood.biasPct.cautious` | Your estimates run about {pct}% cautious, so we'll allow for that (you can change this). | hints.ts:607 |
| `context.understood.cautious` | Start from slightly less cautious estimates (you can change this). | hints.ts:613 |
| `context.understood.window` | Count only {rowNoun}s dated up to {end}. | hints.ts:624 |
| `context.understood.window.range` | Count only {rowNoun}s dated {start} to {end}. | hints.ts:624 |
| `context.understood.asOf` | Treat {date} as today when reading dates like "this quarter". | hints.ts:438 — **reworded** from "Dates are counted from {date}." |
| `context.understood.meaning.absolute` | Treat low and high as hard limits. | hints.ts:630 |
| `context.understood.meaning.p10` | Read low and high as: about 1 in 10 lands below the low, and 1 in 10 above the high. | hints.ts:632 — **reworded** from "Read low and high as 'only 1 in 10 beats these'." |
| `context.understood.meaning.p5` | Read low and high as: about 1 in 20 lands below the low, and 1 in 20 above the high. | hints.ts:634 — **reworded** (same pattern) |
| `context.understood.meaning.blankZero` | Treat blanks as zero. | hints.ts:639 |
| `context.understood.meaning.blankZero.column` | Treat blanks in {column} as zero. | hints.ts:639 |
| `context.understood.meaning.stock` | {column} is a running balance, like cash or stock on hand: use the value at the end, not a total. | hints.ts:642 — **reworded** from "{column} is a level: use the value at the end, not a total." |
| `context.understood.notApplied` | Not used: {note} | shown under any line with `applied: false`, muted, the remove button stays |

`{currencyName}`: $ dollars · € euros · £ pounds · ¥ yen. `{unit}`: "days" or "units".

#### 3.3b Why a hint wasn't used (`HintEntry.note`, from `resolveHints`)

Shown as `context.understood.notApplied`. Each says what we couldn't do; the user can fix the note text or remove the line.

| id | String | Source |
|---|---|---|
| `context.note.noColumn` | We couldn't find a column called "{column}". | hints.ts:718 |
| `context.note.notNumbers` | {column} isn't a column of numbers. | hints.ts:732 |
| `context.note.noGroupColumn` | We couldn't find a column called "{group}" to group the rows by. | hints.ts:744 — **reworded** from "No column groups the rows by {group}." |
| `context.note.notGroups` | {column} can't group the rows: it's the same in every row, or different in every row. | hints.ts:747 — **reworded** from "{column} doesn't split the rows into groups." |
| `context.note.noDateFor` | There's no date column, so we can't find {period}. | hints.ts:751 — **reworded** from "There's no date column to match {period}." |
| `context.note.noRowsMatch` | No rows in {column} fall in {period}. | hints.ts:755 — **reworded** from "No rows in {column} match {period}." |
| `context.note.noTime` | There's no date column, so we can't look at change over time. | hints.ts:761 |
| `context.note.noTimeWindow` | There's no date column, so we can't count only some dates. | hints.ts:763 — **reworded** from "There's no date column to count rows by." |
| `context.note.badDate` | We couldn't read "{value}" as a date. | hints.ts:764, 765 |
| `context.note.noThreePoint` | This needs low and high estimate columns, and we didn't find any. | hints.ts:768 — **reworded** from "There are no low and high estimate columns for this to apply to." |
| `context.note.recency` | We can't give recent data more weight yet, so every row counts the same. | hints.ts:770 — **reworded** from "Weighting recent data more isn't available yet; we've noted it." |
| `context.note.biasPositive` | The adjustment must be above zero. | hints.ts:771 — **reworded** from "…a positive number." |
| `context.note.duplicate` | Already covered by "{text}". | hints.ts:785 — **reworded** from "Same as "{text}"." |
| `context.note.priority` | We're using "{text}" instead. | hints.ts:793 — **reworded** from ""{text}" takes priority." |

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

`{rowLimit}` = **20** (`MAX_PROMPT_ROWS` in `netlify/functions/propose-model.mts`; the prompt test asserts `sample_rows count="20"`). **Resolved:** `QuestionPanel.tsx` now says "up to 20 rows" in both strings, which matches what Claude sees. Note for the record: the browser may send up to 500 rows (`MAX_ROWS`) to our own server function for summary numbers and fits; only 20 reach Claude, and nothing is stored. The wording "sends … up to 20 rows to Claude" is accurate. If `MAX_PROMPT_ROWS` ever changes, these two strings must change with it.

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
| `quality.grade.C` | Rough guide — read the checks before you rely on it |
| `quality.grade.pending` | Checking… |
| `quality.grade.a11y` | Model quality {grade}: {label} |
| `quality.grade.changed` | Model quality is now {grade}: {label} *(polite live region, QualityCard.tsx:24)* |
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
| `quality.reason.check` | {first sentence of the check message} *(C/B caps from Checks; validate.ts:421)* |
| `quality.reason.outsideAll` | When we tested on your last {n} {period}s, the real total landed outside almost every simulated future. |
| `quality.reason.farTooNarrow` | Tested on your last {n} {period}s, the likely range (8 in 10) caught only {hits}. The real range is much wider. |
| `quality.reason.tooNarrow` | Tested on your last {n} {period}s, the likely range (8 in 10) caught {hits}. The real range may be wider. |
| `quality.reason.noBetterThanLast` | On your last {n} {period}s it was no more accurate than guessing "same as last {period}". |
| `quality.reason.noTest` | We had no history to test the model against. |
| `quality.reason.noTestWhy` | We had no history to test the model against: {why} |
| `quality.reason.poorFitFewValues` | The shape for {input} fits poorly and rests on only {n} values. |
| `quality.reason.drivesFewValues` | {input} drives the result but rests on only {n} values. |
| `quality.reason.drivesFewValues.one` | {input} drives the result but rests on a single value. |
| `quality.reason.drivesSomeValues` | {input} drives the result and rests on {n} values, so its range is uncertain. |
| `quality.reason.fairFit` | The shape for {input} is only a fair match to your data. |
| `quality.reason.passed` | Tested on your last {n} {period}s: the likely range caught {hits}, and it beat "same as last {period}". |
| `quality.reason.calibrated` | Your recorded chances matched past outcomes well. |
| `quality.reason.notCalibrated` | Your recorded chances were no better than a coin flip at predicting what actually happened. *(Brier ≥ 0.25, validate.ts:452; keep "no better than a coin flip" — validate.test.ts:221 matches it)* |
| `quality.reason.shapesFit` | The shapes match your data well ({inputs}). |
| `quality.reason.unconfirmed` | Nothing in your history could confirm the model yet. |

The `validate.ts` reasons today (lines 432–474) put "MASE 0.92 vs 1.03", "Brier score 0.181" and "80% range" in primary copy. Keep those numbers for "More details" only (`quality.details.mase` "Accuracy score (MASE): {mase}, vs {naive} for 'same as last {period}'" · `quality.details.brier` "Calibration score (Brier): {brier}; 0.25 is a coin flip").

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
| `checks.allPassed.one` | 1 check passed |
| `checks.showMore` | Show {n} more |
| `checks.dismiss` | Dismiss this check |
| `checks.dismissed` | Dismissed checks ({n}) |
| `checks.restore` | Bring back |
| `check.spike` | {column} has {n} one-off spikes ({examples}). They make the range much wider. |
| `check.spike.one` | {column} has a one-off spike ({example}). It makes the range much wider. |
| `check.spike.fix` | Leave them out |
| `check.spike.alt` | Keep them |
| `check.littleData` | Only {n} values for {input}. With this little history, the range shown is probably too narrow. |
| `check.littleData.fix` | Account for limited data |
| `check.linked` | {a} and {b} move together in your history (when one is high, the other usually is too), but they're drawn separately. That makes the range look narrower than it is. |
| `check.linked.fix` | Keep them linked |
| `check.linked.alt` | Treat as independent |
| `check.trendFound` | {column} {grows} by about {rate} per {period}, but the model ignores growth, so the forecast will likely come out too {low}. |
| `check.trendFound.fix` | Include growth |
| `check.trendNotFound` | Your notes say values grow, but we don't see clear growth in {column}. |
| `check.trendNotFound.fix` | Follow the data |
| `check.trendNotFound.alt` | Include growth anyway |
| `check.seasonFound` | {column} has a repeating pattern: {peak} runs about {peakPct} above average. |
| `check.seasonFound.fix` | Use the pattern |
| `check.seasonFound.alt` | Ignore it |
| `check.seasonShort` | Your notes say the business is seasonal, but {n} {period}s isn't enough to measure the pattern reliably (we need {needed}). Turn seasons off unless you're sure. |
| `check.seasonShort.fix` | Use a gentle pattern |
| `check.seasonShort.alt` | Turn seasons off |
| `check.roughFit` | No standard shape fits {input} well — it has {feature}. Replaying your history follows the data more closely. |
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

#### 5.3a Check catalogue (every `critique` message, C-01 … C-32)

Built in `src/engine/critic.ts`. Each message names the user's columns and units and ends with what to do. Placeholders: `{rows}` = row references from `rowsRef` ("row 3 (Acme), row 7 and 2 more"); `{value}` formatted in the column's unit; `{period}` = the model's period word. `.one` = singular variant. Fix labels are buttons: verbs, ≤ 5 words, recommended first. **reworded** = code text must change to match; everything else already matches the code.

| id | Check | String | Source |
|---|---|---|---|
| `check.c01.tooFew` | C-01, n < 3 | {input} has only {n} values, which is too few to learn a range from. Enter a low, likely and high value for it instead. | critic.ts:605 |
| `check.c01.tooFew.one` | C-01, n = 1 | {input} has only 1 value, which is too few to learn a range from. Enter a low, likely and high value for it instead. | critic.ts:605 |
| `check.littleData` | C-01, n < 30 | *(existing key above)* | critic.ts:607, 609 |
| `check.littleData.knobOn` | C-01, limited-data already on | Only {n} values for {input}. With this little history, the range shown is probably too narrow. We already allow for limited data; more history would help most. | critic.ts:607 |
| `check.c02.noTrend` | C-02 | With only {n} {period}s of history we can't detect growth reliably, so the model assumes none. Add more history if you have it. | critic.ts:616 |
| `check.c03.mostlyBlank` | C-03 critical | {k} of {total} rows ({pct}) have no {column}, so its shape is mostly guesswork. Fill the blanks in your file if you can. | critic.ts:630 |
| `check.c03.rowsLeftOut` | C-03 rows model | {n} rows are missing {column} ({rows}); we left them out{worthPart}. Fill them with the typical value to keep them in. | critic.ts:633 |
| `check.c03.rowsLeftOut.one` | | 1 row is missing {column} ({rows}); we left it out{worthPart}. Fill it with the typical value to keep it in. | critic.ts:633 |
| `check.c03.worthPart` | | " (worth about {impact} to the result, on average)" | critic.ts:632 — **reworded** from " (worth {impact} in expected value)" |
| `check.c03.someBlank` | C-03 > 5% blank | {k} of {total} values of {column} are blank ({pct}). {whatWeDid} Check that blanks don't mean something, like zero. | critic.ts:635 |
| `check.c03.someBlank.filled` | | We filled them with the typical value. | critic.ts:635 |
| `check.c03.someBlank.skipped` | | We left them out of its shape. | critic.ts:635 |
| `check.c03.fix` | | Fill with typical value | critic.ts:628 (= `fix.fillMedian`) |
| `check.c04.outliers` | C-04 | {column} has {n} unusual values ({examples}) that move the result by about {pct}. Keep them if they could happen again; otherwise leave them out. | critic.ts:669 |
| `check.c04.outliers.one` | | {column} has an unusual value ({example}) that moves the result by about {pct}. Keep it if it could happen again; otherwise leave it out. | critic.ts:669 |
| `check.c04.fix` | | Leave them out · *one:* Leave it out | critic.ts:641, 670 — **reworded**: singular label when there is one value |
| `check.c04.alt` | | Cap them · *one:* Cap it | critic.ts:670 — **reworded**: singular label |
| `check.c05.typo` | C-05 | {value} in {column} ({row}) is over 10 times the typical value. Is there an extra zero, or a different unit? Fix it in your file, or leave it out. | critic.ts:650 — **reworded** from "…over 10× the typical value: an extra zero, or a different unit?…" |
| `check.c05.fix` | | Leave it out | critic.ts:652 |
| `check.c06.mixedScale` | C-06 | Some {column} values look like percentages ({rows}), so we read {from} as {fromAsPct}. Check that value in your file. | critic.ts:730 — **reworded**: shows "70 as 70%" instead of "read them as 0.7" |
| `check.c06.mixedScale.many` | | …Check those values in your file. | critic.ts:730 |
| `check.c07.order` | C-07 | {Rows}: the most likely value isn't between the low and high, so we put them in order. Check those rows in your file. | critic.ts:746 |
| `check.c07.order.one` | | {Row}: the most likely value isn't between the low and high, so we put them in order. Check that row in your file. | critic.ts:746 |
| `check.c08.negative` | C-08 | {column} has negative values ({rows}). Is that right? If not, fix them in your file or leave them out. | critic.ts:767 |
| `check.c08.negative.notes` | C-08 with a "can't go below zero" hint | {column} has negative values ({rows}), which your notes say can't happen. Is that right? If not, fix them in your file or leave them out. | critic.ts:767 |
| `check.c08.fix` | | Leave them out · *one:* Leave it out | critic.ts:769 — **reworded**: singular label |
| `check.c09.dropped` | C-09 info | {n} rows were exact duplicates ({rows}); we counted each {rowNoun} once. | critic.ts:779 |
| `check.c09.dropped.one` | | 1 row was an exact duplicate ({rows}); we counted each {rowNoun} once. | critic.ts:779 |
| `check.duplicates` | C-09 rows model | *(existing key above: "{n} rows appear twice…")* | critic.ts:783 |
| `check.duplicates.one` | | 1 row appears twice ({rows}). If it's the same {rowNoun}, it's counted twice. | critic.ts:783 — **reworded**: code says "1 row appear twice … If they're" |
| `check.c09.keptReal` | C-09 variables model | {n} rows repeat an earlier row exactly ({rows}). We kept them, since identical values can be real. | critic.ts:784 |
| `check.c09.keptReal.one` | | 1 row repeats an earlier row exactly ({rows}). We kept it, since identical values can be real. | critic.ts:784 — **reworded**: singular |
| `check.c09.sameName` | C-09 key duplicates | There are two different rows for {name}{morePart}. Check which one is right. | critic.ts:791 |
| `check.c09.sameRow` | | {Row} has the same name as {otherRow} but different values{morePart}. Check which one is right. | critic.ts:791 |
| `check.c09.morePart` | | ", and {n} more pairs like it" · *one:* ", and 1 more pair like it" | critic.ts:791 |
| `check.c10.sum` | C-10 | The scenario chances ({inputs}) add up to {pct}, not 100%. Adjust them so they add up, or the result will count too much or too little. | critic.ts:812 — **reworded** from "…or the result is over- or under-counted." |
| `check.roughFit` | C-11 | No standard shape fits {input} well — it has {feature}. Replaying your history follows the data more closely. | critic.ts:826 (update the existing key: adds the second sentence) |
| `check.roughFit.feature.long` | | a long tail of large values · a long tail of small values · an unusual shape, perhaps two peaks · an unusual shape | critic.ts:822 |
| `check.c12.target` | C-12 target beyond history | Your target {target} is outside every {column} in your history, and replaying history never goes beyond {edge}. We can let it reach a little past your history. | critic.ts:842 — **reworded** from "Smoothing the history lets it go a little further." |
| `check.c12.range` | C-12 multi-period | Replaying history never gives a {column} above {max} or below {min} in any {period}. If bigger swings could happen, allow for them. | critic.ts:843 — **reworded** from "…produces a…" / "…smooth the history." |
| `check.c12.fix` | | Allow slightly bigger swings | critic.ts:840 — **reworded** from "Smooth the history" |
| `check.c13.uneven` | C-13 | The dates in {column} are unevenly spaced, so the pattern over time is unreliable. Add up your rows into one per {period} (with blanks for missing {period}s) and load the file again. | critic.ts:856 |
| `check.c13.uneven.noGrain` | | The dates in {column} are unevenly spaced, so the pattern over time is unreliable. Add up your rows into one per period and load the file again. | critic.ts:856 |
| `check.c14.far` | C-14 | You're projecting {h} {period}s from {n} {period}s of history; treat the far end as a rough guide. | critic.ts:866 |
| `check.c14.fix` | | Project {k} {period}s instead · *one:* Project 1 {period} instead | critic.ts:867 |
| `check.seasonShort` | C-15 from notes | Your notes say the business is seasonal, but {n} {period}s isn't enough to measure the pattern reliably (we need {needed}). Turn seasons off unless you're sure. | critic.ts:879 — **reworded**: adds what to do (the existing key and the code both stopped at the problem) |
| `check.c15.knobOn` | C-15 seasonal pattern set to On | We need two full {cycle}s ({needed} {period}s) to learn a repeating pattern; you have {n}. Turn seasons off unless you're sure. | critic.ts:880 |
| `check.seasonShort.alt` | | Turn seasons off *(existing key; here it's the only fix, so it's shown as the recommended one)* | critic.ts:881 |
| `check.c17.serial` | C-17 | We add the tasks one after another. Your file has {column}, so if different people work in parallel, the total will be shorter. | critic.ts:888 |
| `check.c18.fragile` | C-18 | {output} is a {kind} of two closely linked numbers ({a} and {b}), so small errors in either swing it a lot. If your file has {output} as its own column, modelling that directly may be steadier. | critic.ts:936 — **reworded** from "Modelling it directly from a column of its own may be steadier." ({kind} = "small difference" · "ratio") |
| `check.linked` | C-20 variables | {a} and {b} move together in your history (when one is high, the other usually is too), but they're drawn separately. That makes the range look narrower than it is. | critic.ts:944, 947 — **reworded**: drops "ρ = 0.62" from primary copy and "This understates the spread" |
| `check.c20.rows` | C-20 rows | Every {rowNoun} is treated as fully independent, so good and bad luck cancel out and the range looks narrower than it is. {RowNoun}s in the same market or team usually move together a little. | critic.ts:957 |
| `check.c20.rows.fix` | | Link them a little | critic.ts:959 — **reworded** from "Link them a little ({ρ})"; the strength shows in the knob readout, not the button |
| `check.c20.rows.alt` | | Keep them independent | critic.ts:960 |
| `check.c19.balance` | C-19 | {column} is a running balance, like cash or stock on hand, so adding it up over {n} {period}s counts the same amount again and again. Use the value at the end instead? | critic.ts:975 — **reworded** from "{column} is a level, not a flow: adding it up…" |
| `check.c19.fix` | | Use the value at the end | critic.ts:977 |
| `check.c21.repaired` | C-21 | Some of the links between inputs can't all be true at once, so we adjusted them as little as possible. Check them under "How inputs behave". | critic.ts:989 — **reworded**: drops the A/B/C example and "the biggest change was 0.12" (move to More details) |
| `check.c22.block` | C-22 | Lead times (up to {max} days) are long compared with your {n} days of demand history, so the same stretches of history repeat. Add more history, or let us learn a day-to-day pattern from it. | critic.ts:1000 — **reworded** from "…or use a fitted day-to-day pattern." |
| `check.c22.fix` | | Learn a day-to-day pattern | critic.ts:1001 — **reworded** from "Use a fitted day-to-day pattern" |
| `check.c23.repeated` | C-23 | {column} looks like one value per order, repeated on every day until the next order. That counts long orders more often; one row per order would be more accurate. | critic.ts:1008 |
| `check.c24.window` | C-24 | You asked about {phrase}, but the model counts every {rowNoun}, whatever its {dateColumn}. Count only {rowNoun}s dated up to {end}? | critic.ts:1019 |
| `check.c24.fix` | | Count only {phrase} *(e.g. "Count only this quarter")* | critic.ts:1021 |
| `check.c24.noDate` | | You asked about {phrase}, but there's no date column, so we counted every {rowNoun}. Add a date column to your file to count only that window. | critic.ts:1023 — **reworded** from "Add a close date…" (not every file is a pipeline) |
| `check.c24.all` | C-24 info | We're counting every {rowNoun} regardless of {dateColumn}. Ask about a window, like "this quarter", to count only those. | critic.ts:1025 |
| `check.c25.assumed` | C-25 | The ±{cv} swing on each {amount} is our assumption, not learned from your data, so the range is a rough guide. Add a column of actual values, or set "{Amount} variability" to what you've seen. | critic.ts:1031 — **reworded**: names the control (`param.amountCv`) |
| `check.c27.formula` | C-27 formula | {a} is in {unitA} but {b} is in {unitB}, so they can't be added or compared. Convert one of them, or change the formula. | critic.ts:1042 — **reworded**; also `dimText` (critic.ts:250) must write "money × units" not "money·units" |
| `check.c27.target` | C-27 target | Your target ({target}) is in {targetUnit}, but the model's result is in {outputUnit}. Check the question or the result's unit. | critic.ts:1048 |
| `check.c28.grain` | C-28 | Your data is {grainAdj}, so we can't answer {asked} by {asked}. We used {n} {grain}s instead; load {askedAdj} data for a finer answer. | critic.ts:1055 — **reworded**: adds what to do |
| `check.trendFound` | C-29 | {column} {grows} by about {rate} per {period}, but the model ignores growth, so the forecast will likely come out too {low}. | critic.ts:1075 — **reworded** from "That will understate the future." ({grows} = grows · falls; {low} = low · high) |
| `check.statedAssumption` | C-31 template | We said "{assumption}", but {finding}. {consequence} | critic.ts:946, 1074, 1093 |
| `check.c31.independent` | C-31 independence | We said "{assumption}", but {a} and {b} move together in your history. Treating them as separate makes the range look narrower than it is. | critic.ts:946 — **reworded** (drops ρ; same consequence wording as `check.linked`) |
| `check.c31.noTrend` | C-31 no-trend | We said "{assumption}", but your data shows {column} {growing} by about {rate} per {period}. Ignoring that will make the forecast too {low}. | critic.ts:1074 — **reworded** from "…will understate/overstate the future." |
| `check.c31.bell` | C-31 bell curve | We said "{assumption}", but the model replays your history instead of using a bell curve. Update the assumption, or choose the shape you meant. | critic.ts:1093 |
| `check.trendNotFound` | C-31 growth hint | *(existing key above)* | critic.ts:1084 |
| `check.c32.capped` | C-32 | With the ×{multiplier} win-chance adjustment, {n} {rowNoun}s ({rows}) would go above 100%, so we count them as certain. A smaller adjustment keeps the differences between {rowNoun}s. | critic.ts:1106 — **reworded**: "win-chance adjustment" matches `param.probabilityMultiplier` (was "probability adjustment") |
| `check.c32.capped.one` | | …1 {rowNoun} ({rows}) would go above 100%, so we count it as certain… | critic.ts:1106 |
| `check.c16.clipped` | C-16 (after run) | {pct} of simulated {input} values hit zero, so the chosen shape may not suit it. Replaying your history, or a shape that can't go below zero, may fit better. | critic.ts:1126 — **reworded**: "shape" not "curve" (§1 vocabulary) |
| `check.c16.clipped.limit` | | {pct} of simulated {input} values hit a limit, so the chosen shape may not suit it. Replaying your history, or a shape that stays inside the limit, may fit better. | critic.ts:1126 — **reworded** (same) |
| `check.c26.outside` | C-26 (after run) | Your target {target} is {aboveBelow} almost every simulated future (all but 1 in 500 fall between {lo} and {hi}), so the chance is near {near} and rests on rare extremes. Check the target, or read the answer as "{verdict}" rather than an exact figure. | critic.ts:1143 — **reworded**: "{verdict}" = "very unlikely" when near 0%, "almost certain" when near 100% (code always says "very unlikely"); "simulated future" not "outcome" |
| `check.c30.precision` | C-30 (after run) | The chance of your target could still shift by about ±{half} with {trials} simulated futures. Run {needed} for ±1 point. | critic.ts:1158 — **reworded**: "trials" is banned in primary copy (§1) |
| `check.c30.precision.max` | | The chance of your target could still shift by about ±{half}, even with {trials} simulated futures. That's the most we run, so read it as a close estimate. | critic.ts:1157 — **reworded** (same) |
| `check.c30.fix` | | Run {needed} futures | critic.ts:1159 — **reworded** from "Run {needed} trials" |
| `check.c29.fix` / `check.trendFound.fix` | | Include growth | critic.ts:577, 582 |

Unchanged existing keys also used by the critic: `check.littleData.fix` (603), `check.linked.fix` / `.alt` (942, 943), `check.roughFit.fix` (824, 1124), `check.duplicates.fix` (785), `check.trendNotFound.fix` / `.alt` (1081, 1082).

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
| `results.headline.stockout` | {probability} chance of a stockout *(template `lead-time-demand`, direction above; Results.tsx:103)* |
| `results.subline.stockout` | Demand during the lead time is more than your {target} in {chanceWords} simulated futures. *(Results.tsx:104 — **reworded**: "is more than" for "exceeds")* |
| `results.answer.stockout` | Stockout risk *(answer tile label; Results.tsx:105)* |
| `results.answer.above` | Chance of more than {target} *(Results.tsx:117)* |
| `results.answer.below` | Chance of {target} or less *(Results.tsx:117)* |
| `results.probability.ci` | Likely between {lo} and {hi} *(under the headline number, from `probabilityCI`)* |
| `results.probability.ci.a11y` | {probability} chance, likely between {lo} and {hi}. |
| `results.probability.ci.help` | Another run could land anywhere in this range. More simulated futures make it tighter. |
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
| `results.details.percentileCI` | With more simulated futures, "most likely" could move between {lo} and {hi}. *(from `percentileCI.p50`)* |
| `results.drivers.shared` | {things} move together, so they share credit for the result. *(replaces `dependenceNote`, simulate.ts:760, 1073 — **reworded**: drops "correlation 0.42" from primary copy)* |
| `results.drivers.sharedFactor` | Market conditions (shared) *(driver bar label, simulate.ts:58)* |

| `results.details.percentileCIAll` | Allowing for simulation noise, the key numbers could sit here: most likely {p50lo} to {p50hi}; downside {p5lo} to {p5hi}; upside {p95lo} to {p95hi}. *(Results.tsx:391 — **reworded**: leads with the reason, drops "the likely and the 1-in-20 values")* |
| `results.convergence.extended` | We kept simulating, up to {trials} futures, until the chance was steady. *(prefix, shown when `convergence.extended`; Results.tsx:397)* |
| `results.convergence.steadyChance` | The chance is steady: another run would rarely move it by more than 1 percentage point. *(converged, with a target; Results.tsx:400 — **reworded** from "steady to about ±1 percentage point")* |
| `results.convergence.steadyAverage` | The average is steady to within about {halfWidth}. *(converged, no target; {halfWidth} = 1.96 × seMean in the output's unit; Results.tsx:401 — **reworded**: "within about" for "±")* |
| `results.convergence.needMore` | The chance may still wobble. About {trialsForOnePt} simulated futures would make it steady to within 1 percentage point. *(not converged, with a target; Results.tsx:403 — **reworded**: names the problem first)* |
| `results.convergence.needMoreGeneric` | These numbers may still wobble a little. More simulated futures would make them steadier. *(not converged, no target or no estimate; Results.tsx:404)* |
| `controls.autoTrials.label` | Keep simulating until the chance is steady *(switch; Controls.tsx:282)* |
| `controls.autoTrials.help` | Adds simulated futures, up to {maxTrials}, until the chance of reaching your target is stable to about 1 percentage point. *(Controls.tsx:283)* |

`results.precision` is superseded by `results.probability.ci` when `probabilityCI` is present; keep it only as the fallback.

**Consistency:** the `autoTrials` `ParameterDef` label in `src/engine/spec.ts:1257` reads "Add trials until the answer is steady" — it must use `controls.autoTrials.label` ("trials" is not user vocabulary). The convergence line sits in "More details", so it may use "percentage point"; the headline never does.

### 8.1 Stock planning (lead-time demand, from `serviceMetrics`)

A card under the headline for template `lead-time-demand`. Leads with the action ("reorder at"), then the risk at the user's stock.

| id | String |
|---|---|
| `service.heading` | Planning your stock |
| `service.coverage` | Holding {stock} covers demand during the lead time in {serviceLevel} of simulated futures. |
| `service.reorderPoint.label` | Reorder point |
| `service.reorderPoint.value` | {rop} units |
| `service.reorderPoint.sub` | Reorder when stock falls to {rop} units to cover the lead time {serviceTarget} of the time. Likely between {lo} and {hi}. |
| `service.reorderPoint.help` | The stock level that covers demand while you wait, as often as your service target. Change the target under Assumptions. |
| `service.short.label` | Units short, on average |
| `service.short.value` | {expectedShort} units |
| `service.short.help` | Averaged over every simulated future, including the many with no stockout. When you do run out, the gap is bigger. |
| `service.short.none` | Less than 1 unit |
| `service.fillRate.label` | Demand met from stock |
| `service.fillRate.value` | {fillRate} |
| `service.safetyStock.label` | Safety stock |
| `service.safetyStock.value` | {safetyStock} units above average lead-time demand ({meanDemand}) |
| `service.details.textbook` | The textbook formula (z × spread) suggests {safetyStockNormal} units. Ours comes from your actual demand, so it can differ. *(More details only)* |
| `param.serviceTarget` | Service target · `95%` / "covers demand 95 percent of the time" · How often your stock should cover demand while you wait. We suggest a reorder point for this level. *(spec.ts:1052–1053)* |

### 8.2 How much "moving together" matters (correlation stress band, from `stress`)

Shown for rows models and linked-input models, under the drivers. Two plain lines, no chart required.

| id | String |
|---|---|
| `stress.heading` | If things move together more, or less |
| `stress.intro` | We assumed {things} move together a little. Here's your answer if that's wrong. |
| `stress.independent` | Fully independent: {probability} chance · 9 in 10 futures between {p5} and {p95} |
| `stress.strong` | Strongly linked: {probability} chance · 9 in 10 futures between {p5} and {p95} |
| `stress.independent.noTarget` | Fully independent: 9 in 10 futures between {p5} and {p95} |
| `stress.strong.noTarget` | Strongly linked: 9 in 10 futures between {p5} and {p95} |
| `stress.verdict.small` | Your answer barely changes, so this assumption doesn't matter much. |
| `stress.verdict.large` | Your answer changes a lot, so it's worth setting how much they move together under "How inputs behave". |
| `stress.help` | Each line is a quick extra run with {stressTrials} simulated futures, so it's a little less precise than the main answer. |
| `stress.a11y` | If fully independent, {pIndependent}. If strongly linked, {pStrong}. Your answer: {probability}. |

`{things}`: "{rowNoun}s" for rows models, "your inputs" otherwise. Verdict: large when P(target) differs by ≥ 5 points or the P5–P95 width by ≥ 20% between the two lines (statistician to confirm thresholds).

### 8.3 College football (matchup and total-points results)

Model text from `src/engine/sports/specs.ts` and `predict.ts`; result text in `Results.tsx`, `CfbContext.tsx`, `Controls.tsx`. Input labels `Rating edge: {a} over {b}` and `Expected total: {a} + {b}` are parsed by `cfbSpecInfo` (specs.ts:314, 318) — do **not** reword them without changing that parser.

| id | String | Source |
|---|---|---|
| `cfb.title.margin` | Game simulation — {a} vs {b} | specs.ts:202 |
| `cfb.title.total` | Total points — {a} vs {b} | specs.ts:187 |
| `cfb.explanation.margin` | Ratings from every {season} FBS game, adjusted for opponent and venue, put {a} {edge} points {better} than {b} on a neutral field. Home field is worth about {hfa} points. Each simulated game {site} adds game-day luck and the uncertainty left in the ratings. A positive margin means {a} wins; the ratings alone give {a} a {pWin} chance. | specs.ts:203 — **reworded**: "game-day luck", "uncertainty left in the ratings", drops "by the formula" |
| `cfb.explanation.total` | Each team's scoring and defense are rated from every {season} FBS game, adjusted for who they played. Teams like these combine for about {mu} points. Each simulated game adds game-day luck (about {sd} points either way) and the uncertainty left in the ratings. We play it {trials} times to see how often the total goes {overUnder} {line}. | specs.ts:188 — **reworded** (same terms; "defense" US spelling to match the rest of the app) |
| `cfb.site.home` · `.away` · `.neutral` | at {a} · at {b} · on a neutral field | specs.ts:139 |
| `cfb.assume.source` | Ratings come from all {games} completed {season} games involving FBS teams ({sourceWords} as of {date}), adjusted for opponent and venue. | specs.ts:152 — **reworded**: {date} formatted "Nov 29, 2025", not ISO |
| `cfb.assume.source.live` · `.saved` | live results · saved results | specs.ts:152 |
| `cfb.assume.injuries` | Injuries, quarterback changes and opt-outs aren't included: ratings only see the scores. | predict.ts:76 — **reworded** ("modelled" → "included") |
| `cfb.assume.context` | Weather, motivation and coaching changes aren't included. | predict.ts:77 — **reworded** (shorter; the bracketed examples move to `cfb.assume.context.more`) |
| `cfb.assume.context.more` | For example rivalries, bowl games, or having nothing left to play for. | predict.ts:77 |
| `cfb.assume.season` | Ratings use only this season's scores, starting near average, so roster turnover and transfers aren't captured. | predict.ts:78 — **reworded** from "…pulled towards average at the start of the season; roster turnover and the transfer portal aren't captured." |
| `cfb.assume.fcs` | All non-FBS (FCS) opponents share one rating. | predict.ts:79 — **reworded** ("pooled" dropped) |
| `cfb.assume.early` | Early in the season ratings are uncertain ({n} games played), so the range of outcomes is wider. | specs.ts:157 |
| `cfb.assume.early.one` | Early in the season ratings are uncertain (1 game played), so the range of outcomes is wider. | specs.ts:157 |
| `cfb.assume.backtest` | We tested this on the 2025 season, week by week, using only games already played. It beat our old points-average model, and its 70–80% picks won about 79% of the time. | specs.ts `BACKTEST_NOTE` — **reworded**: "Brier 0.184 vs 0.198" moves to `cfb.details.backtest` |
| `cfb.details.backtest` | Brier score {brier} vs {oldBrier} for the points-average model (lower is better; 0.25 is a coin flip). | specs.ts `BACKTEST_DETAILS` (More details only) |
| `cfb.assume.venueTotal` | Home field changes who wins, not how many points are scored, so venue doesn't move the total. | specs.ts:189 |
| `cfb.assume.totalRange` | We checked this on late-season and bowl games from 2025. The real total landed inside the give-or-take range 64% of the time, against about 68% expected. For bowl games it was only 54%. So real totals can land further from the estimate than shown, especially in bowl games. | predict.ts `TOTAL_RANGE_NOTE` (shipped wording). **Proposed rewording** (UX review, not yet in code): "We checked this on late-season and bowl games from 2025. The real total landed inside the give-or-take range 64% of the time, against about 68% expected. For bowl games it was only 54%. So real totals can land further from the estimate than shown, especially in bowl games." Why: the first shipped sentence is 37 words (rule is ≤ 20); the bowl figure in brackets reads like an aside when it is the main warning; "treat the range as too narrow" asks the user to do mental work, the proposal says what to expect instead. "Give-or-take" ties to `cfb.predict.total` ("give or take {sd}"). Keep percentages, not natural frequencies: 64% and 68% both round to "about 2 in 3" and the point would be lost. Numbers must stay in sync with docs/research/college-football-model.md "Known limits". |
| `cfb.assume.push` | A margin of exactly {n} (a push) isn't counted separately. | specs.ts:206 — **reworded** from "…the simulation treats the margin as continuous, so pushes aren't counted separately." |
| `cfb.target.win` · `.lose` | Win · Lose | specs.ts:217, 221 |
| `cfb.target.winBy` | Win by more than {n} | specs.ts:223 |
| `cfb.target.loseByFewer` | Lose by fewer than {n} (or win) | specs.ts:224 |
| `cfb.target.loseBy` | Lose by more than {n} | specs.ts:218 |
| `cfb.target.winByFewer` | Win by fewer than {n} (or lose) | specs.ts:219 — **reworded** from "Win by less than" (points are counted; matches "fewer than" in the line above) |
| `cfb.target.over` · `.under` | Over {line} · Under {line} | specs.ts:192 |
| `cfb.output.margin` | {a} win margin | specs.ts:208 |
| `cfb.output.total` | Total points ({a} + {b}) | specs.ts:191 |
| `cfb.alt.fromTotal` | Ask "What's the chance {a} beats {b}?" for the winner, or "by more than 7" for a spread. | specs.ts:193 |
| `cfb.alt.fromMargin` | Ask about the total ("over 52.5 total points") for an over/under, or flip the teams to see {b}'s side. | specs.ts:226 |
| `cfb.input.homeEdge` · `.swing` · `.scoringSwing` | Home-field edge for {a} · Game-day swing · Game-day scoring swing | specs.ts:249, 256, 288 |
| `cfb.spreadHint` | Margin = {a}'s points minus {b}'s. +7 means {a} wins by more than 7; −7 means {a} loses by fewer than 7, or wins. Sportsbook lines use the opposite sign: "{a} −7" there is +7 here. | Controls.tsx:206 — **reworded**: one sign-flip example instead of two, "Sportsbook lines" for "Betting spreads" |
| `cfb.headline.win` | {probability} chance {a} beats {b} | Results.tsx:98 |
| `cfb.subline.win` | That's {chanceWords} simulated games. | Results.tsx:99 |
| `cfb.answer.win` | Chance {a} wins | Results.tsx:100 |
| `cfb.headline.total` | {probability} chance the total goes {overUnder} {line} points | Results.tsx:109 — **reworded**: adds "points" |
| `cfb.subline.total.over` | {a} and {b} combine for more than {line} points in {chanceWords} simulated games. | Results.tsx:110 |
| `cfb.subline.total.under` | {a} and {b} combine for {line} points or fewer in {chanceWords} simulated games. | Results.tsx:110 — **reworded** from "at most {line} points" |
| `cfb.answer.total` | Chance the total goes {overUnder} {line} | Results.tsx:111 — **reworded** from "Chance of over {line}" |
| `cfb.headline.spread` | {probability} chance of {a} winning by more than {n} · *below:* winning by {n} or fewer | Results.tsx:114 — **reworded** ("at most" → "{n} or fewer") |
| `cfb.tile.p50` | Most likely margin | Results.tsx:219 |
| `cfb.chart.title` | Margin of victory for {a} | Results.tsx:236 |
| `cfb.chart.even` | Even | Results.tsx:129 |
| `cfb.winbar.a11y` | Win chances: {a} {pA} percent, {b} {pB} percent | Results.tsx:203 — **reworded** from "Win probability bar: …" |
| `cfb.summary.win` | You have roughly {chanceWords} chance that {a} beats {b}. | Results.tsx:146 |
| `cfb.source.heading` | Where these ratings come from | CfbContext.tsx:19 |
| `cfb.source.text` | {sourceWords} as of {date}, {season} season. Ratings use {games} completed games involving FBS teams, adjusted for who each team played and where. | CfbContext.tsx:24 — **reworded**: {date} formatted "Nov 29, 2025" |
| `cfb.source.live` · `.saved` | Live ESPN results · Saved results | CfbContext.tsx:24 |
| `cfb.source.fallback` | Live results weren't available, so we used saved {season} results (as of {date}). | collegeFootball.ts:195 — **reworded**: formatted date, drops "data" |
| `cfb.team.context` | #{rank} of {teams} FBS teams · {points} points {betterWorse} than an average team (give or take {se}) · {games} games | CfbContext.tsx:31 — **reworded** from "{±points} points vs an average team (±{se})" |
| `cfb.team.context.one` | …· 1 game | CfbContext.tsx:31 |
| `cfb.team.betterWorse` | better · worse · *(0.0:)* "about the same as an average team" | CfbContext.tsx:31 |
| `cfb.predict.win` | {a} wins about {pWin} of the time ({siteWords}). | predict.ts:93 |
| `cfb.predict.margin` | Expected margin: {fav} by {points} points, give or take about {sd} in a typical game. | predict.ts:94 — **reworded**: drops "(one standard deviation)" |
| `cfb.predict.range` | 8 games in 10 should land between {from} and {to}. | predict.ts:95 |
| `cfb.predict.range.tie` | a game decided in overtime | predict.ts:104 — **reworded** from "a tie-break in overtime" |
| `cfb.predict.total` | Expected total: about {mu} points, give or take {sd}. | predict.ts:96 — **reworded**: whole points, not "54.3" |
| `cfb.predict.uncertain` | The ratings are still uncertain (few games played), so the range is wide. | predict.ts:98 |
| `cfb.site.words.home` · `.away` · `.neutral` | {a} at home · {b} at home · a neutral site | predict.ts:83 |

CFB assumptions are longer than the 12-word rule in §5.4 because they are caveats, not knobs. They render under "What this doesn't know" (`cfb.assume.heading` "What this doesn't know"), not "Assumptions you can change next".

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
