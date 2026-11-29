# Journeys — Monte Carlo Studio

Owner: ux-designer · Last updated: 2026-11-29 · Strings: [`copy.md`](copy.md) · Accessibility: [`accessibility.md`](accessibility.md)

Most people who use this have a spreadsheet and a question, not a statistics degree. Every step leads with words, then numbers, then knobs. Defaults must produce a sensible answer if the user only clicks the primary button on each step.

## 1. Personas

| | **Dana — Sales director** | **Marcus — Project manager** | **Priya — Small-business owner** |
|---|---|---|---|
| Data | CRM export: deal, stage, amount, win probability | Task list with optimistic / likely / pessimistic days | Monthly revenue and expenses; daily units sold and supplier lead times |
| Question | "What's the chance we close more than $400k this quarter?" | "How likely are we to finish within 120 days?" | "What will profit be over the next 12 months?" / "Will 900 units cover a reorder?" |
| Knows | Her pipeline, her CRM's column names | Estimates are optimistic; schedules slip | Her numbers, not what a "distribution" is |
| Fears | Committing a forecast she can't defend | A single-date estimate that's wrong | Running out of cash or stock |
| Wants to leave with | One sentence for the board, plus which deals matter most | A date with a confidence level, plus the riskiest tasks | A range she can plan around and a CSV for her accountant |
| Design implication | Show the top drivers by name (deal labels) | "Within" phrasing for below-targets; days as units | Zero jargon; every knob has a plain label and help |

**Success metrics:** first answer from a sample in under 60 seconds and 3 clicks; first answer from own file in under 3 minutes; ≥ 70 % of proposals accepted without rephrasing; ≤ 5 % of runs end in an error state; zero support questions of the form "what does P5 mean?". Context feature: the 3-click sample path is unchanged; ≥ 30 % of own-file sessions add notes or a chip; ≥ 50 % of "Worth fixing" checks are resolved (fixed or consciously kept) before Run; projection models' validation "as expected" rate tracked per release.

## 2. Flow overview

Stepper (always visible): **1 · Data → 2 · Question → 3 · Model → 4 · Simulate**. Step 4 holds controls (left) and results (right) on one screen, as in `docs/design/mockups/Simulate.dc.html`. Steps 1–3 share one scrolling screen (`Main.dc.html`), each card unlocking the next.

- A user can go back to any completed step from the stepper; future steps are not clickable until reachable.
- "Start over" (header) clears everything and shows an Undo toast for 10 s. No confirmation dialog: forgiveness through undo, not friction.
- State is held in memory only. A page reload returns to the empty Data step (state this in the privacy note, not as a warning).

## 3. Core journey, step by step

### Step 1 · Data

| | |
|---|---|
| **User goal** | Get my data in, or try a sample to see what this does. |
| **Must understand** | What file types work; that data never leaves the browser. |
| **Primary action** | Choose a file (drop zone + "Choose a file" button). |
| **Secondary** | Pick one of four samples; Replace file; View all rows (expand preview). |
| **Empty** | Drop zone with `upload.title`, `upload.hint`, `upload.privacy`; four sample chips below (`samples.*`). Steps 2–4 cards are shown collapsed and muted with `question.locked`. |
| **Loading** | Drop zone shows file name + spinner + `upload.loading`. Parsing happens off the main thread for files > 1 MB. Show only after 300 ms to avoid flicker. |
| **Error** | Inline under the drop zone, `role="alert"`, file stays named so the user knows which one failed: `errors.unsupportedType`, `errors.parseFailed`, `errors.empty`, `errors.noNumeric`, `errors.tooLarge`. Each error offers "Try a sample" as a way forward. |
| **Warning** | Dataset parsed but `Dataset.warnings` non-empty (skipped rows, mixed types, missing values): amber note list under the file summary, non-blocking (`upload.warnings.*`). |
| **Success** | File card: name, `upload.summary` ("24 rows · 5 columns · 2 numeric, 1 probability, 2 text"); data health line; **Your columns** list (plain-words type, role menu, unit, include switch, inline quality flags with one-click fixes); **Tell us about this data** (optional notes + quick-pick chips + "We'll use this" echo); **Data preparation** (collapsed, summary line); 6-row preview. Focus moves to the notes field for uploads, to the question field for samples (question is pre-filled there). Full spec: [`data-context.md`](data-context.md). |
| **Optional enrichment** | Notes, chips, role/unit edits, fixes and prep knobs all have working defaults and never block. Any change after a proposal exists marks it outdated (`proposal.outdatedData`), never clears it. Fixes apply to a working copy, each with Undo. |
| **Exit** | Question card unlocks automatically. If a sample was chosen, its question is pre-filled (not auto-submitted). |

### Step 2 · Question

| | |
|---|---|
| **User goal** | Ask what I actually want to know, in my words. |
| **Must understand** | That mentioning a column, a horizon or a target number helps. |
| **Primary action** | "Propose a model" (disabled until ≥ 3 non-space characters; tooltip `question.disabledHint`). Enter submits; Shift+Enter adds a new line. |
| **Secondary** | Sample-question chips relevant to the loaded data (`question.suggestions`); "Use Claude for smarter proposals" toggle — **only rendered** when `GET /api/propose-model` returns `{ enabled: true }`; default off. |
| **Empty** | Placeholder `question.placeholder`, helper `question.hint`. |
| **Loading** | Button shows spinner + `proposal.loading` (heuristic) or `proposal.loadingClaude`. Claude call has an 8 s client timeout, then falls back. Field stays editable; editing cancels the in-flight proposal. |
| **Error** | Heuristic proposer cannot fail silently: if it throws, show `errors.proposeFailed` with "Try a sample question". Claude failure is never an error (see edge case E6). |
| **Success** | Proposal card appears below and receives focus on its heading. |
| **Exit** | Step 3. |

### Step 3 · Proposed model

| | |
|---|---|
| **User goal** | Check the app understood me before I touch any numbers. |
| **Must understand** | What will be simulated, from which columns, what the output is, and what's assumed. |
| **Primary action** | "Looks right — build controls". |
| **Secondary** | "Rephrase question" (returns focus to the question field, text selected); low-confidence alternatives ("Try this"); "Why this model?" disclosure listing `Proposal.notes`. |
| **Content** (from `Proposal`) | Confidence badge (`proposal.confidence.*`); title (`spec.title`); explanation paragraph with column names styled as code chips; facts row: Output (`spec.output.label` + unit), Uncertain inputs (count), Answers (target phrase or `proposal.answers.range`); Assumptions list (`spec.assumptions`) with `proposal.assumptionsHint`; "From your notes" line when notes or chips shaped the model; source line (`proposal.source.*`). |
| **Trust** (new) | **Model quality** card: grade A/B/C with plain label, ≤ 3 reasons, and for projections a validation line ("Tested on your last 6 months: the likely range caught 5 of 6 actual values"). **Checks** from the model critic, each with a recommended fix button and Undo. **How we fit each input** (collapsed): shape, fit word, one-sentence why, sparkline, alternatives. None of these disable Accept. See [`data-context.md`](data-context.md) §4. |
| **Loading** | Skeleton of the card (title bar + 3 lines) — never an empty box. |
| **Error** | `validateSpec` fails on a Claude spec → handled as fallback (E6). Heuristic spec invalid → `errors.proposeFailed`. |
| **Success** | Accept → Step 4 screen; focus on the Step 4 heading. |
| **Exit** | Step 4. |

### Step 4a · Controls

| | |
|---|---|
| **User goal** | Adjust assumptions I disagree with; otherwise just run. |
| **Must understand** | Each knob in plain words; that defaults already work. |
| **Primary action** | "Run simulation" (always visible; sticky at the bottom of the controls panel on small screens). |
| **Secondary** | "Back to model"; "Reset to defaults"; "More options" disclosure (trials, repeatable run number, sampling, aggregate); per-input distribution editor (variables models only). |
| **Layout** | Group 1 **Your target** (target value + direction, if the spec has a target; otherwise an "Add a target" link). Group 2 **Assumptions** (template knobs from `spec.parameters`, grouped by `group`). Group 3 **Uncertain inputs** (one collapsible card per `VariableInput`: label, source column, distribution type picker, parameter sliders, mini shape preview). Group 4 **How inputs behave** (collapsed with summary line: move together + strength, group column, account for limited data, growth, seasonal — only the relevant ones; growth/seasonal mirror Data preparation). Group 5 **More options** (collapsed). |
| **Defaults** | Everything pre-set from the spec. Trials default 10,000. |
| **Validation** | Inline, on change, never on focus-out only: min ≤ most likely ≤ max, spread ≥ 0, trials 1,000–200,000, target is a number. Invalid field gets `aria-invalid` + message (`errors.param.*`); Run becomes disabled with `run.blockedHint` listing the count. |
| **Exit** | Run. |

### Step 4b · Run

| | |
|---|---|
| **States** | **Idle** — button "Run simulation". **Running** — button turns into "Cancel"; progress bar + `run.progress` ("Simulating futures… 4,200 of 10,000"); controls stay editable but changes mark results stale. Progress UI appears only if the run exceeds 300 ms. **Cancelled** — `run.cancelled`; previous results (if any) stay, marked stale. **Error** — `errors.run.*` in an alert under the button; controls untouched. **Success** — results panel populated; button becomes "Run again". |
| **Run again rule** | If nothing changed since the last run, "Run again" draws a new repeatable run number (new seed) and shows `run.newSeedNote`. If controls changed, it keeps the seed so differences come from the user's changes, not chance. |

### Step 4c · Results

Order is fixed — answer first, detail after:

1. **Headline** (largest type, `aria-live="polite"`): `results.headline.above` / `.below` / `.none`, plus natural-frequency subline (`results.subline`).
2. **Tiles:** Most likely · Downside (1 in 20) · Upside (1 in 20). Each has a `?` help (`help.p50`, `help.p5`, `help.p95`).
3. **Histogram** of the output with the target line labelled "Target {target}" and shading on the side that meets the target. Caption: `results.chart.caption`. "Show as table" toggle.
4. **What drives the result** tornado: top ≤ 5 inputs from `sensitivity`, bar length = |rho|, label + influence word (`results.drivers.strength.*`). Caption `results.drivers.help`.
5. **In plain English** paragraph built from `results.summary.*` templates.
6. **Actions:** "Download results (CSV)", "Run again", "Copy summary".
7. **More details** disclosure: mean, P10/P25/P75/P90, standard error, precision note (`results.precision`), run time, run number.

| State | Behaviour |
|---|---|
| Empty (before first run) | Panel shows `results.empty` with a faint illustration of a histogram outline — never a blank chart or zeros. |
| Stale | After any control change: results dim to 60 % opacity, banner `results.stale` with an inline "Run again" link. |
| Degenerate | All samples identical (sd = 0): headline uses `.none`, hide histogram, show `results.degenerate`. |
| Exit | Download, Run again, Back to model, Start over. |

## 4. Edge cases

| # | Situation | Behaviour and copy |
|---|---|---|
| E1 | **File with no numbers** | Parse succeeds but no column profiles as number/currency/percent/probability. Block at Step 1 with `errors.noNumeric`; keep preview visible so they can see their header row; offer samples. |
| E2 | **Huge file** | > 10 MB or > 50,000 rows: proceed, show `upload.warnings.large`; preview stays at 6 rows; run with default trials. > 100 MB: refuse with `errors.tooLarge` before reading. Excel with several sheets: use the first sheet with data and say so (`upload.warnings.firstSheet`). |
| E3 | **Question names no column** | Proposer still proposes. Show `proposal.guessedColumns` above the explanation listing the columns it chose, plus a "Rephrase question" nudge. Confidence is never "high" in this case. |
| E4 | **Low-confidence proposal** | Badge `proposal.confidence.low`; an "Other ways to model this" block lists `Proposal.alternatives` (max 3). Each has "Try this": it appends the alternative to the question text and re-proposes; the previous proposal can be restored with Undo. Accept stays available — low confidence is a caution, not a block. |
| E5 | **No target in question** | Spec without target: headline `.none`, "Answers" fact reads `proposal.answers.range`, Controls show "Add a target" link that reveals the target field. |
| E6 | **Claude unavailable / slow / invalid** | Silent fallback to the heuristic proposer. No error colours. Proposal card shows small muted note `proposal.fallbackNote` (from `Proposal.notes`). Toggle stays on for the next attempt. |
| E7 | **Claude key not configured** | Toggle not rendered at all. No mention of Claude anywhere. |
| E8 | **User changes data after proposing** | Replace file or pick another sample → proposal, controls and results are cleared; question text is kept. Toast `toast.dataChanged` with Undo (restores previous dataset and everything downstream). |
| E9 | **User edits the question after proposing** | Proposal card marked outdated (`proposal.outdated`) with "Propose again"; Accept is disabled until re-proposed or the edit is reverted. |
| E10 | **Probability column in 0–100** | Engine normalises; show `upload.warnings.percentScale` so the user knows we read 45 as 45 %. |
| E11 | **Expression / model error at run time** | `errors.run.model` with the readable message from the engine, plus "Back to model". |
| E12 | **Worker crashes or browser lacks workers** | `errors.run.crashed`; suggest fewer simulated futures. |
| E13 | **Extreme probability** | Never show 0 % or 100 %: show "Less than 1%" / "More than 99%" (`results.probability.*`). |
| E14 | **Target outside simulated range** | Headline as normal (E13 wording) plus `results.targetOutside`. Histogram axis extends to include the target line. |
| E15 | **Many rows in the drivers chart (e.g. 200 deals)** | Show top 5, then "+ {n} more, each with a small effect". |
| E16 | **Offline** | Everything works except Claude (E6). |
| E17 | **Long run (> 5 s)** | Progress shows estimated time left (`run.timeLeft`). Cancel always responds within 100 ms. |
| E18 | **Notes contradict the data** ("values grow", no growth found) | Hint stays in "We'll use this"; Step 3 shows a Check (`check.trendNotFound`) with "Follow the data" (recommended) and "Include growth anyway". Never silently overridden either way. |
| E19 | **Notes we can't interpret** | No echo line for them; nothing breaks. If Claude is on, the raw notes still go to Claude. Never show "we didn't understand". |
| E20 | **Notes over 1,000 characters** | `context.tooLong` inline; text kept; only the first 1,000 characters are used. |
| E21 | **User sets a role that breaks the template** (e.g. no amount column left) | Proposal still runs on what's available; confidence drops; Check explains what's missing. Role menu disables impossible roles with a reason. |
| E22 | **Fix removes most rows** (e.g. "Remove the whole row" on a 60 %-blank column) | Fix result says how many rows remain; if fewer than 10 remain, `check.littleData` appears at Step 3. Undo restores. |
| E23 | **Too little history to validate or detect seasons** | `validation.notEnough` / `prep.season.notEnough`; grade can still be A/B on other grounds. |
| E24 | **Data replaced** (extends E8) | Notes and chips are kept (like the question); column settings, fixes and prep reset to new defaults; Undo restores all. |

## 5. Acceptance criteria

Numbers are stable IDs referenced by QA; new criteria get the next free number and sit under their step, so the list is not in numeric order.

Data
1. A user can drop or choose a CSV, TSV, XLSX/XLS or JSON file and see its name, row/column counts, detected column types and a 6-row preview.
2. A user can load any of the four samples with one click, and the sample's question is pre-filled.
3. A user who uploads a file with no numeric columns sees `errors.noNumeric` and a way forward (samples), and cannot continue.
4. A user can see, before uploading, that their data stays in the browser.

Data context and preparation (spec: [`data-context.md`](data-context.md))
26. A user can type free-form notes about their data (up to 1,000 characters) after loading it, and see an example written for their sample in the placeholder.
27. A user can add common context with one click on a quick-pick chip, see the sentence it adds in the notes, and remove it by clicking the chip again.
28. A user can see, in plain words under "We'll use this", what we picked up from their notes and chips, and remove any line we got wrong.
29. A user can read, next to the notes box, that notes stay in the browser and are sent to Claude only when the Claude switch is on.
30. A user can see every column with its type in plain words ("Amount (money)", "Chance (0–1)", "Date") and three example values.
31. A user can change how a column is used (amount, chance, low / likely / high, date, quantity, duration, label, group, don't use), its unit, and whether it is included, without retyping anything.
32. A user can see blanks, unusual values, mixed text and duplicates flagged inline with counts, and fix each with one click or all at once — and undo any fix, with their original file unchanged.
33. A user can open "Data preparation" to choose how blanks and unusual values are handled, which column is the time column, how long each row covers, growth and seasonality — and read the current settings in one summary line without opening it.
34. A user who changes notes, columns or preparation after proposing sees the proposal marked out of date, not cleared.
35. A user can still go from a sample to results with Propose → Looks right → Run, touching none of the above.

Question and proposal
5. A user can type a question and press Enter or "Propose a model" to get a proposal in under 1 s (built-in) or 8 s (Claude, then fallback).
6. A user can read what the model does — title, one-paragraph explanation naming their columns, output, assumptions and confidence — before seeing any controls.
7. A user can accept the proposal, or rephrase with their question text preserved and selected.
8. A user who gets a low-confidence proposal sees up to three alternatives and can try one without retyping.
9. A user can turn on "Use Claude for smarter proposals" only when the server supports it, and can read exactly what is sent.
10. A user whose Claude request fails still gets a proposal, with a small note and no error.
11. A user who replaces their data sees the old proposal and results cleared, keeps their question and notes, and can undo.

Model trust (spec: [`data-context.md`](data-context.md) §4)
36. A user can see a model quality grade (A / B / C) with a plain label and up to three reasons before accepting the model.
37. A user with time-based data can read how the model did on their own recent history ("caught 5 of 6 actual values"), or why it couldn't be tested.
38. A user can see each check from the model critic in their column names and units, apply the recommended fix with one click, see the grade update, and undo it.
39. A user can dismiss a check and bring it back later.
40. A user can open "How we fit each input" to see the shape chosen for each input, how well it fits, why, and switch to an alternative shape.
41. A user can accept a model with a C grade or open checks — nothing in the trust area disables "Looks right".
42. A user can see which parts of the model came from their notes ("From your notes: …").

Controls and run
12. A user can run the simulation using only defaults, with no knob touched.
13. A user can change any knob by slider, by typing an exact number, or by arrow keys, and sees the formatted value.
14. A user can switch an input's distribution type and sees parameters relabelled in plain words, with valid defaults carried over.
15. A user sees invalid settings explained inline, and Run explains why it is disabled.
16. A user can reset all controls to the proposal's defaults in one click.
17. A user can see progress for runs longer than 300 ms and cancel at any time, keeping earlier results.
43. A user can open "How inputs behave" to choose whether inputs move together (Auto / Independent / Linked, with a strength slider), which column groups rows that move together, whether to account for limited data, and growth and seasonal settings — and read the current values in its summary line without opening it.
44. A user who changes growth or seasonal in Controls sees the same setting changed in Data preparation, and vice versa.

Results
18. A user sees the answer to their own question first (e.g. "38% chance of more than $400k") in their units.
19. A user sees Most likely, Downside (1 in 20) and Upside (1 in 20) without encountering "P5", "P50" or "trials" in primary text.
20. A user can see which inputs drive the result, by their own labels (deal names, task names).
21. A user can read a plain-English summary they could paste into an email, and copy it with one click.
22. A user can download a CSV of every simulated future.
23. A user who changes a setting after running sees results marked out of date, not silently wrong.
24. A user can always go back a step or start over, and undo starting over.
25. A keyboard-only or screen-reader user can complete every step above (see `accessibility.md`).
