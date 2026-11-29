# Data context and robust modelling — UX spec

Owner: ux-designer · Last updated: 2026-11-29 · Flow: [`journeys.md`](journeys.md) · Strings: [`copy.md`](copy.md) §3.1–3.4, §5.1–5.4, §6.4 · Accessibility: [`accessibility.md`](accessibility.md) §11 · Skill: `.claude/skills/data-context-capture/SKILL.md`

> Request (Dr. Lee): "When I put in data I need to be able to have a free-form field so I can add some context (you should also have a few buttons and knobs there for some things)."
> Aim: better models from what the user already knows, **without** making the happy path longer or the screen feel like a statistics package.

Statistical behaviour (fitting, trend and seasonality detection, correlation, validation, the model critic, outlier rules) is owned by monte-carlo-statistician in `docs/research/robust-modeling.md`. Where this spec names a threshold, it is a UX default for the statistician to confirm or replace; the copy keys stay the same.

---

## 1. Design principles for this feature

1. **Optional, never a gate.** Every new control has a working default. Sample → "Propose a model" → "Looks right" → "Run simulation" is unchanged. No new required click, no new modal.
2. **Show what we understood.** Notes and chips are echoed back as a short "We'll use this" list in plain words. The user can remove any line we got wrong. Hidden inference is not allowed.
3. **The data wins arguments politely.** If a note says "values grow" and the data shows no growth, we don't silently pick one side. We raise a Check with both options as buttons.
4. **Nothing destructive.** Fixes (fill blanks, cap values, drop duplicates) are settings applied on top of the original file. Every fix has Undo, and "Show original values" is always available.
5. **One decision per area.** Data step: "Is this read correctly, and is there anything we should know?" Model step: "Can I trust this?" Controls: "Do I disagree with any assumption?"
6. **Words first, then numbers, then knobs.** Quality grade and reasons before fit details; fit details before parameters.

## 2. Where everything lives

```
Step 1 · Data (after a file or sample loads)
  ├─ File card ......................... name · rows · columns · Replace          (exists)
  ├─ Data health line .................. "Looks clean" | "3 things to check"       NEW
  ├─ Your columns (list) ............... role · unit · include · flags · fixes    NEW (replaces header type labels)
  ├─ Tell us about this data (optional)  free text + quick-pick chips + echo     NEW
  ├─ Data preparation (collapsed) ...... blanks · unusual values · time · growth · seasonal   NEW
  └─ Preview rows ...................... 6 rows, "Show all"                       (exists)

Step 2 · Question                         unchanged, plus Claude disclosure now mentions notes

Step 3 · Proposed model
  ├─ Proposal card (title, explanation, facts, assumptions)                      (exists)
  ├─ Model quality card ................ grade A/B/C + top 3 reasons + validation line   NEW
  ├─ Checks ............................ critic findings with fix buttons       NEW
  └─ How we fit each input (collapsed)   shape + why + sparkline per input      NEW

Step 4 · Simulate › Controls
  └─ new group "How inputs behave" (collapsed, summary line):
       move together · account for limited data · growth over time · seasonal pattern   NEW
```

## 3. Step 1 additions

### 3.1 Data health line

One sentence directly under the file card, before the column list. It is the summary of every inline flag, so the user knows whether to look further.

| State | Copy | Visual |
|---|---|---|
| No flags | `health.clean` "Looks clean — no blanks, unusual values or duplicates." | check icon, secondary text |
| Flags | `health.issues` "{n} things to check below. Defaults already handle them." + link "Fix all with recommended settings" (`health.fixAll`) | info icon (not amber — nothing is wrong yet) |
| After fixes | `health.fixed` "{n} fixes applied to a working copy. Your file is unchanged." + "Show original values" toggle | check icon |

"Fix all" applies the recommended fix per flag in one action and shows one Undo toast (`toast.fixesApplied`).

### 3.2 Your columns

Replaces the type label in the preview header (which stays, smaller). One row per column; on < 640 px each row becomes a stacked card.

| Part | Content | Control | Default |
|---|---|---|---|
| Name | Column name as in the file, `<code>` style | — | — |
| What it looks like | Plain-words type + 3 sample values, e.g. **Amount (money)** · $42,000, $18,500, $96,000 | — | from `ColumnProfile.type` |
| Use as | Role menu (native `<select>`), see 3.2.1 | `columns.role.*` | first `ColumnProfile.roles` entry, else by type |
| Unit | Unit menu: Currency ($ € £ ¥ + "Other…"), Percent, Days, Units, Plain number | `columns.unit.*` | from type; `$` unless symbol detected or notes mention a currency |
| Include | Switch, label "Use" | on/off | on, except `id` and `text` columns (off) |
| Flags | Inline badges: blanks, unusual values, mixed text — each with a one-click fix | button | see 3.2.2 |

Behaviour
- Changing a role or unit updates the health line and the "We'll use this" echo immediately (< 100 ms). It does **not** re-propose; if a proposal exists it is marked outdated (`proposal.outdatedData`), exactly like editing the question (E9).
- Choosing "Don't use" in the role menu turns Include off and vice versa; the row dims to 60 % but stays editable.
- Two columns with the same single-use role (amount, probability, low, likely, high, date) → inline note on the newer one `columns.roleClash` with "Swap" and "Use both" (only valid for amount/quantity). Never blocks.
- More than 8 columns: show the 8 most useful (numeric and date first, then label/category), then "Show all {n} columns" (`columns.showAll`).
- Header: `columns.heading` "Your columns" + `columns.intro` "We guessed how to use each one. Change anything that's wrong."

#### 3.2.1 Role menu (`columns.role.*`)

| Value | Menu label | Shown when collapsed | Maps to |
|---|---|---|---|
| amount | Amount (money or value) | Amount (money) | `RoleHint.amount` |
| probability | Chance it happens (0–1 or %) | Chance (0–1) | `probability` |
| low | Low estimate | Low estimate | `low` |
| mode | Likely estimate | Likely estimate | `mode` |
| high | High estimate | High estimate | `high` |
| date | Date or period | Date | `period` |
| quantity | Count or quantity | Quantity | `quantity` |
| duration | Time it takes | Duration | `duration` |
| label | Name of each row | Label | `label` |
| group | Group (rows in a group move together) | Group | NEW `group` — feeds correlation |
| ignore | Don't use this column | Not used | include = false |

Only roles valid for the column's type are enabled (e.g. "Chance" disabled for text, with the reason as the option's description: `columns.role.invalid`).

#### 3.2.2 Data-quality flags and one-click fixes

| Flag | Badge copy | Fix button (recommended first) | Default if untouched |
|---|---|---|---|
| Blanks | `flag.missing` "{n} blank ({pct})" | "Fill with typical value" · "Remove those rows" | skip blank cells only in calculations that use the column |
| Unusual values | `flag.outliers` "{n} unusual values" (popover lists them with row labels) | "Cap them" · "Leave them out" · "Keep" | keep |
| Mixed numbers and text | `flag.mixed` "{n} values aren't numbers" | "Show them" (popover) | use the numeric ones |
| Duplicate rows (dataset-level, on the health line) | `flag.duplicates` "{n} rows appear twice" | "Remove duplicates" · "Keep" | keep |
| Percent scale (0–100) | `flag.percentScale` "Read as percent" | "They're plain numbers" | read as percent |
| Constant column | `flag.constant` "Same value in every row" | "Don't use" | include, treated as fixed |

Flags are text + icon (never colour alone). Each fix shows its result in place ("Filled 3 blanks with 18,400 · Undo"). Unusual-value detection rule, blank-filling statistic and cap level: statistician (UX default: median fill; cap at the 1st/99th percentile; "unusual" = far outside the middle half of the data).

### 3.3 Tell us about this data (optional)

Placed after the column list so users have just seen what we read; sits before the question card so it is in the natural reading order.

**Anatomy**
1. Label `context.label` "Tell us about this data" + tag `context.optional` "Optional".
2. Helper (always visible) `context.hint` "Anything a colleague would need to know: what a row is, units, what's unusual, what moves together."
3. `<textarea>` 3 rows, grows to 8; 1,000-character limit, counter appears from 800 (`context.counter`).
4. Placeholder per sample (`context.placeholder.*`); for own files `context.placeholder.default`.
5. Quick-pick chips (`context.chips.label` "Quick add:") — five always visible, "More" reveals four more. See 3.3.1.
6. Echo: `context.understood.heading` "We'll use this:" — a bulleted list of interpreted hints, each with a remove (×) button. Empty state: nothing rendered (no "We understood nothing").
7. Privacy line `context.privacy` (or `context.privacyNoClaude` when the Claude switch is not rendered).

**Chip behaviour**
- A chip is a toggle (`aria-pressed`). Pressing it (a) records the structured hint and (b) appends its sentence to the text box at the end, on a new line, so the user sees and can edit it.
- Pressing it again removes the hint and removes its sentence if the user hasn't edited it; if they have, the text stays and only the hint is removed (we never delete user-typed words).
- Some chips open a tiny inline choice instead of inserting a fixed sentence — "Each row is an item/project/deal" asks which noun (Deal · Task · Project · Item · Other…); "Each row is a period" asks the period (Day · Week · Month · Quarter · Year) if no date column was found.
- Chips that contradict the data still apply but generate a Check at Step 3 (principle 3).

#### 3.3.1 Chip vocabulary (full mapping in the skill)

| id | Chip label | Inserts | Effect (default the hint sets) |
|---|---|---|---|
| `rowIsPeriod` | Each row is a period | "Each row is one {month}." | variables model with horizon; time column + granularity |
| `rowIsItem` | Each row is a deal / task / item | "Each row is one {deal}." | rows model; `{rowNoun}` |
| `oneOffSpike` | Contains a one-off spike | "There's a one-off spike that won't repeat." | unusual values: recommend "Leave them out" for flagged points (Check, not silent) |
| `growsOverTime` | Values grow over time | "Values tend to grow over time." | trend: auto → test linear vs percent, prefer percent for money |
| `seasonal` | Seasonal business | "The business is seasonal." | seasonality: on (period from granularity) |
| `cantBeNegative` (More) | Can't go below zero | "These values can't be negative." | `truncateAtZero`, prefer lognormal / empirical |
| `moveTogether` (More) | Things move together | "Some of these tend to move together." | correlation: auto → estimate; ask for a group column if rows model |
| `optimistic` (More) | Estimates run optimistic | "Our estimates tend to be optimistic." | probability multiplier default 0.9 / three-point high widened; shown as an assumption |
| `recentMatters` (More) | Recent data matters most | "Recent periods matter more than old ones." | recency weighting in fitting |

#### 3.3.2 Examples per sample (placeholders)

| Sample | `context.placeholder.*` |
|---|---|
| pipeline | e.g. Each row is a deal in our Q3 pipeline. Amounts are in USD. Deals in the same industry tend to close together. |
| projects | e.g. Each row is a task. Days are working days. Our estimates usually run about 20% optimistic. |
| financials | e.g. Each row is a month. Amounts are in USD. December is always our busiest month, and revenue has grown steadily. |
| inventory | e.g. Each row is a day. Demand spikes on public holidays. Lead times got longer after we changed supplier in March. |
| matchup | e.g. Each row is one game. Early-season games matter less. The starting quarterback was injured for weeks 4–6. |
| own file | e.g. Each row is a month of sales in euros. March 2023 had a one-off bulk order. |

#### 3.3.3 How notes are used (said to the user in `context.howUsed`, behind a "How is this used?" disclosure)

> Your notes help us pick the right kind of model and the right defaults — for example, what a row means, whether values grow, and what moves together. We show what we picked up under "We'll use this", and you can remove anything we got wrong. The built-in model builder reads your notes for key phrases in your browser. If you turn on Claude, your notes are sent along with your question.

Free text is interpreted twice: (1) in-browser keyword rules (always) produce echo items; (2) Claude (only when the switch is on) receives the raw notes plus structured hints and may add assumptions; anything Claude derived from notes is listed in "Why this model?" as "From your notes: …".

### 3.4 Data preparation (collapsed disclosure)

Closed by default. The disclosure button shows a summary of current settings so most users never need to open it:
`prep.summary` "Blanks: skipped · Unusual values: kept · Time: monthly (from Month) · Growth: auto · Seasonal: auto"

| Knob | Control | Options (label → value) | Default | Help (`prep.*.help`) |
|---|---|---|---|---|
| Blank cells | radio | Skip just the blank cells → `omit` · Fill with the typical value → `median` · Remove the whole row → `dropRows` | `omit` | "Skipping uses every value you have. Removing whole rows keeps rows consistent across columns." |
| Unusual values | radio | Keep them → `keep` · Cap them at a sensible limit → `cap` · Leave them out → `exclude` | `keep` (or the recommendation from `oneOffSpike`) | "Capping keeps the row but pulls extreme values in. Leave them out only if they really won't happen again." |
| Time column | select | each date-typed column · "None — rows aren't in time order" | auto-detected | "Tells us the order of your rows, so we can spot growth and seasons." |
| Each row covers | select | Auto (Monthly) · Day · Week · Month · Quarter · Year | auto | "Detected from the gaps between dates." |
| Values grow over time | radio | Auto → `auto` · No growth → `none` · By a steady amount → `linear` · By a steady percentage → `percent` | `auto` | "Auto checks your history and only adds growth if it's clearly there." When detected: `prep.trend.detected` "We see growth of about {rate} per {period}." |
| Seasonal pattern | radio | Auto → `auto` · Off → `off` · On → `on` | `auto` | "Repeats every {cycle}. Needs at least two full cycles of history to detect." |

- Time / growth / seasonal rows render only when a time column exists or `rowIsPeriod` is on; otherwise the summary omits them.
- "Reset preparation" (`prep.reset`) restores defaults, with Undo.
- Changes mark an existing proposal outdated (same as 3.2).

### 3.5 States for the new Data-step areas

| Area | Empty | Loading | Error | Success |
|---|---|---|---|---|
| Columns list | not rendered before a file | skeleton rows (≥ 300 ms only) | n/a (parse errors stay as today) | rows with defaults |
| Flags | none → health line `clean` | flags appear with the profile, no separate spinner | — | badges + fixes |
| Context | placeholder + chips | — | over limit: `context.tooLong` inline, text kept, extra characters highlighted, nothing blocked except saving beyond 1,000 | echo list |
| Prep | collapsed summary | — | time column can't be parsed as dates: `prep.time.unreadable` and fall back to row order | summary updates |

## 4. Step 3 additions

### 4.1 Model quality card

Sits directly under the proposal card, same width. Primary content is one letter and one sentence; reasons follow.

```
 Model quality   B  Usable — check the notes below
 ✓ 36 months of history for each input
 ✓ Shapes fit your data well
 ! Revenue and expenses move together — kept linked
 Tested on your last 6 months: the likely range (8 in 10) caught 5 of 6 actual values. That's about what we'd expect.
```

| Grade | Label (`quality.grade.*`) | Meaning for the user |
|---|---|---|
| A | Solid | Enough data, shapes fit, no warnings. |
| B | Usable — check the notes below | One or two things worth knowing; fine to run. |
| C | Shaky — read the checks before relying on it | Little data, poor fit, or a failed test. Still runs. |

- Letter is in a badge with its label as text (colour is secondary; A3).
- Top reasons: at most 3, ordered worst first, each a ✓ (good) or ! (attention) icon with text. Reasons come from the critic; copy patterns in `quality.reason.*`.
- Validation line (projection templates with ≥ the minimum history only): `validation.result.*`. When not possible: `validation.notEnough`. While computing: `validation.running` with a small spinner; the grade shows "…" and the card does not block Accept.
- Help `?` → `quality.help`: how the grade is decided in three bullets.
- Grade rules are owned by the statistician; UX default: A = no attention reasons and validation within expectation; C = any "worth fixing" check of type data-size (< 12 values for a fitted input), poor fit, or validation coverage far below the level.

### 4.2 Checks

A list under the quality card, titled `checks.heading` "Checks". Rendered only if at least one check needs attention; otherwise the card shows `checks.allPassed` "{n} checks passed" as a disclosure listing them.

Each check row:
- Severity text + icon: **Worth fixing** (`checks.severity.fix`) or **Good to know** (`checks.severity.info`).
- One-sentence finding in their words and units.
- Up to two buttons: recommended fix first (secondary style), alternative quiet. Applying a fix updates the spec in place (no re-proposal round trip), re-runs the critic, updates the grade, and shows `toast.fixApplied` with Undo.
- "Dismiss" (×) moves it to the passed/dismissed disclosure — nothing disappears for good.

Max 5 visible, then "Show {n} more". Catalogue of check copy: `copy.md` §5.3. Accept ("Looks right — build controls") is **never** disabled by checks.

### 4.3 How we fit each input (collapsed disclosure)

Button: `fits.heading` "How we fit each input" + summary "{n} inputs · all fit well" / "{k} of {n} fit only roughly".

Per input (variables models; for rows models one row per role, e.g. "Deal amounts", "Win chances"):

| Element | Content |
|---|---|
| Label | input label + source column `<code>` |
| Shape | picker label from `dist.*`, e.g. "Skewed, never negative (Lognormal)" |
| Fit word | Good fit / Fair fit / Rough fit (`fits.quality.*`), text not colour |
| Why | `fits.why.*`, one sentence, e.g. "Best of 5 shapes for your 36 months: mostly modest values with a few large ones." |
| Sparkline | 120×32 px: bars = their data histogram, line = fitted shape. `aria-hidden`; meaning carried by the fit word and why sentence. |
| Also considered | quiet disclosure listing the next 2 shapes with fit words, each with "Use this shape" (switches the input's `dist`, Undo) |

For inputs not fitted from data (expert estimates, constants) the why reads `fits.why.fromEstimates` or `fits.why.fixed`.

## 5. Step 4 additions — "How inputs behave" group

New Controls group between "Uncertain inputs" and "More options", collapsed by default, with a summary line (`behave.summary`) e.g. "Linked: auto (moderate) · Limited data: accounted for · Growth: +1.8%/month · Seasonal: on". Knobs render only when relevant.

| Knob | Control | Options / range | Default | Shown when | Help |
|---|---|---|---|---|---|
| Inputs move together | segmented + slider | Auto (from your data) · Independent · Linked — slider "How strongly": Slightly / Moderately / Strongly (0.2 / 0.5 / 0.8, continuous 0–0.95) | auto | ≥ 2 inputs, or rows model with a group column | `behave.corr.help` |
| Group that moves together | select | category columns · "None" | column with role `group` | rows model and `corr ≠ independent` | `behave.group.help` |
| Account for limited data | switch | on/off | on when any fitted input has < 30 values (statistician to confirm), else off | any fitted input | `behave.paramUnc.help` |
| Growth over time | radio | Auto · None · Steady amount · Steady percentage, with rate readout | from prep | time series | `behave.trend.help` |
| Seasonal pattern | radio | Auto · Off · On | from prep | time series | `behave.season.help` |

- These are the same settings as Data preparation where they overlap (growth, seasonal) — one source of truth; changing either place updates the other and the Step 3 checks.
- `aria-valuetext` for the strength slider: "moderately linked, 0.5".
- Changes mark results stale, like any control.

## 6. Happy path guarantee (click count)

| Path | Clicks | Notes |
|---|---|---|
| Sample | 1 sample chip → 2 "Propose a model" → 3 "Looks right" → Run | Unchanged. No new control needs touching; prep collapsed; context optional; quality card and checks are read-only by default. |
| Own file | Choose file → Propose (after typing) → Looks right → Run | Unchanged. Focus after parse moves to the context field (Tab reaches the question next) — no click added. |
| Rich path | + chips / notes / column edits / fixes / knobs | Each is reversible and marks downstream work outdated, never cleared. |

## 7. Usability review of this design (usability-heuristics)

| Sev | Screen | Issue | Fix (in this spec) |
|---|---|---|---|
| 3 | Data | Adding columns list + context + prep makes the Data card long, especially on mobile; risk of burying the question. | Prep collapsed with summary; columns capped at 8; preview rows collapsed on < 640 px; health line tells users whether they need to look at all. |
| 3 | Data | Free text could be silently misread, eroding trust. | "We'll use this" echo with remove buttons; Step 3 "From your notes" list. |
| 3 | Model | A "C" grade might scare users away from a model that is still the best available. | Label says "read the checks", not "bad"; Accept never disabled; each C reason has a fix button. |
| 2 | Data | Role vocabulary (low/likely/high) unfamiliar to Dana/Priya. | Menu labels in plain words; only valid roles enabled; descriptions on disabled options. |
| 2 | Data/Controls | Growth and seasonal appear in two places. | Single source of truth, same labels, summary lines show the current value in both. |
| 2 | Model | Sparklines are tiny and colour-coded. | Decorative only; fit word + why carry meaning. |
| 2 | All | Privacy of notes unclear with Claude. | Privacy line under the box + updated `claude.toggleHelp` naming notes explicitly. |
| 1 | Data | Chip inserts text users didn't type. | Inserted text is visible, editable, and removed on untoggle only if unedited. |
| 1 | Existing | `QuestionPanel.tsx` says "up to 500 rows" but `copy.md` says 20. | Use `{rowLimit}` from the server config in both places; flag to frontend-engineer/architect to reconcile. |

## 8. Data the UI needs (for the architect)

Proposed shapes — names are suggestions; the architect owns `src/engine/types.ts`.

```ts
type ContextHintId = "rowIsPeriod" | "rowIsItem" | "oneOffSpike" | "growsOverTime" | "seasonal"
  | "cantBeNegative" | "moveTogether" | "optimistic" | "recentMatters";

interface DataContext {
  notes: string;                         // ≤ 1,000 chars, free text
  hints: { id: ContextHintId; value?: string }[]; // value: rowNoun ("deal") or period ("month")
  understood: { id: string; text: string; source: "chip" | "notes" | "data"; dismissed?: boolean }[];
  columns: ColumnSetting[];
  prep: PrepOptions;
}
interface ColumnSetting {
  name: string;
  role: RoleHint | "group" | "date" | "ignore"; // adds "group"; "date" = existing "period"
  unit?: Unit; currencySymbol?: string;
  include: boolean;
  fixes: { missing?: "median" | "dropRows"; outliers?: "cap" | "exclude" | "keep" };
}
interface PrepOptions {
  missing: "omit" | "median" | "dropRows";
  outliers: "keep" | "cap" | "exclude";
  dropDuplicates: boolean;
  timeColumn?: string | null;
  granularity: "auto" | "day" | "week" | "month" | "quarter" | "year";
  trend: "auto" | "none" | "linear" | "percent";
  seasonality: "auto" | "off" | "on";
}
interface ColumnQuality { missing: number; outliers: { row: number; value: number }[]; nonNumeric: number; constant: boolean; }
interface DatasetQuality { duplicates: number; columns: Record<string, ColumnQuality>; }

// Proposal additions
interface ModelQuality { grade: "A" | "B" | "C"; reasons: { ok: boolean; text: string }[]; }
interface ModelCheck {
  id: string; severity: "fix" | "info"; text: string;
  actions: { label: string; patch: unknown /* JSON patch to spec or prep */ }[];
}
interface InputFit {
  inputId: string; dist: Distribution; quality: "good" | "fair" | "rough"; why: string; n: number;
  histogram: { edges: number[]; counts: number[] };
  alternatives: { dist: Distribution; quality: "good" | "fair" | "rough" }[];
}
interface Validation { holdout: number; periodLabel: string; level: number /* 0.8 */; hits: number; verdict: "asExpected" | "tooNarrow" | "tooWide" | "notEnough"; }
// Proposal: quality?, checks?, fits?, validation?, notesUsed?: string[]
// ModelSpec additions (Controls group 5):
//   correlation?: { mode: "auto" | "independent" | "linked"; strength?: number; groupColumn?: string }
//   parameterUncertainty?: boolean; trend?: PrepOptions["trend"]; seasonality?: PrepOptions["seasonality"]
```

Claude request payload gains `context: { notes, hints, columns (role/unit/include) }` when the switch is on. Nothing else about notes leaves the browser.

## 9. Copy review: inline engine strings (wave 3, 2026-11-29)

The proposer, critic and sports model wrote about 40 user-facing strings inline. All of them now have keys in `copy.md` (§3.3a echo lines, §3.3b hint notes, §5.1 grade reasons, §5.3a check catalogue, §8–8.3 results, stock planning, stress band, college football). Strings that already read well kept their wording. The ones below were **reworded**: owners, please update the code to the `copy.md` text. Line numbers are as of this review.

**Why the rewording:** jargon in primary copy (ρ, "trials", "standard deviation", "Brier", "MASE", "level/flow", "fitted", "continuous"). Also: checks that didn't end with what to do, wrong singular forms, ISO dates, and one wrong verdict (C-26).

### 9.1 ai-model-proposer — `src/engine/critic.ts`

| Line | Key | Change |
|---|---|---|
| 250 | (`dimText`, feeds `check.c27.formula`) | "money·units" → "money × units" |
| 632 | `check.c03.worthPart` | "worth {x} in expected value" → "worth about {x} to the result, on average" |
| 641, 670, 769 | `check.c04.fix` / `.alt`, `check.c08.fix` | singular labels "Leave it out" / "Cap it" when there is one value |
| 650 | `check.c05.typo` | "over 10× the typical value: an extra zero…?" → "over 10 times the typical value. Is there an extra zero…?" |
| 730 | `check.c06.mixedScale` | "so we read them as 0.7" → "so we read 70 as 70%" |
| 783 | `check.duplicates.one` | "1 row appear twice … If they're" → "1 row appears twice … If it's" |
| 784 | `check.c09.keptReal.one` | singular "We kept it" |
| 812 | `check.c10.sum` | "over- or under-counted" → "will count too much or too little" |
| 826 | `check.roughFit` | existing key gains the code's second sentence (copy-only change) |
| 840, 842, 843 | `check.c12.*` | "Smooth the history" → "Allow slightly bigger swings"; message ends "allow for them" / "We can let it reach a little past your history." |
| 879 | `check.seasonShort` | adds "Turn seasons off unless you're sure." (no next step before) |
| 936 | `check.c18.fragile` | "from a column of its own" → "If your file has {output} as its own column, modelling that directly…" |
| 944, 947 | `check.linked` | drops "; ρ = 0.62"; "This understates the spread" → "That makes the range look narrower than it is." |
| 946 | `check.c31.independent` | same two changes inside the stated-assumption template |
| 959 | `check.c20.rows.fix` | "Link them a little (0.15)" → "Link them a little" |
| 975 | `check.c19.balance` | "is a level, not a flow" → "is a running balance, like cash or stock on hand" |
| 989 | `check.c21.repaired` | drops the A/B/C example and the "biggest change" number; points to "How inputs behave" |
| 1000, 1001 | `check.c22.block` / `.fix` | "use a fitted day-to-day pattern" → "let us learn a day-to-day pattern"; button "Learn a day-to-day pattern" |
| 1023 | `check.c24.noDate` | "Add a close date" → "Add a date column" |
| 1031 | `check.c25.assumed` | names the control: "set "{Amount} variability" to what you've seen" |
| 1042 | `check.c27.formula` | "{a} ({ua}) and {b} ({ub}) can't be added…" → "{a} is in {ua} but {b} is in {ub}, so they can't be added or compared." |
| 1055 | `check.c28.grain` | adds next step: "load {weekly} data for a finer answer" |
| 1074 | `check.c31.noTrend` | "understate/overstate the future" → "make the forecast too low/high" |
| 1075 | `check.trendFound` | same: "so the forecast will likely come out too low/high" |
| 1106 | `check.c32.capped` | "probability adjustment" → "win-chance adjustment" (matches the knob) |
| 1126 | `check.c16.clipped` | "curve" → "shape" (both places) |
| 1143 | `check.c26.outside` | **bug:** always says "very unlikely". Should say "almost certain" when the chance is near 100%. Also "outcome" → "simulated future" |
| 1157, 1158, 1159 | `check.c30.*` | "trials" → "simulated futures"; button "Run {n} futures" |

### 9.2 ai-model-proposer — `src/engine/hints.ts`

| Line | Key | Change |
|---|---|---|
| 438 | `context.understood.asOf` | "Dates are counted from {date}." → "Treat {date} as today when reading dates like "this quarter"." |
| 541 | `context.understood.drift.*` | fallback "the values" → "your values" |
| 556 | `context.understood.independent` | adds "of each other" |
| 632, 634 | `context.understood.meaning.p10` / `.p5` | "'only 1 in 10 beats these'" → "about 1 in 10 lands below the low, and 1 in 10 above the high" |
| 642 | `context.understood.meaning.stock` | "is a level" → "is a running balance, like cash or stock on hand" |
| 744 | `context.note.noGroupColumn` | → "We couldn't find a column called "{group}" to group the rows by." |
| 747 | `context.note.notGroups` | → "{column} can't group the rows: it's the same in every row, or different in every row." |
| 751 | `context.note.noDateFor` | → "There's no date column, so we can't find {period}." |
| 755 | `context.note.noRowsMatch` | "match" → "fall in" |
| 763 | `context.note.noTimeWindow` | → "There's no date column, so we can't count only some dates." |
| 768 | `context.note.noThreePoint` | → "This needs low and high estimate columns, and we didn't find any." |
| 770 | `context.note.recency` | → "We can't give recent data more weight yet, so every row counts the same." |
| 771 | `context.note.biasPositive` | "a positive number" → "above zero" |
| 785 | `context.note.duplicate` | "Same as "{x}"." → "Already covered by "{x}"." |
| 793 | `context.note.priority` | ""{x}" takes priority." → "We're using "{x}" instead." |

### 9.3 sports-analytics-modeler — `src/engine/sports/specs.ts`, `predict.ts`

| Line | Key | Change |
|---|---|---|
| specs.ts:148 | `cfb.assume.backtest` | Brier numbers move to More details (`cfb.details.backtest`); primary text says "It beat our old points-average model…" |
| specs.ts:152 | `cfb.assume.source` | ISO date → "Nov 29, 2025" |
| specs.ts:188 | `cfb.explanation.total` | "game-day swing" → "game-day luck (about {sd} points either way)"; "remaining rating uncertainty" → "the uncertainty left in the ratings"; "defence" → "defense" |
| specs.ts:203 | `cfb.explanation.margin` | same terms; "(62% by the formula)" → "the ratings alone give {a} a 62% chance" |
| specs.ts:206 | `cfb.assume.push` | → "A margin of exactly {n} (a push) isn't counted separately." |
| specs.ts:219 | `cfb.target.winByFewer` | "Win by less than" → "Win by fewer than" |
| predict.ts:76–79 | `cfb.assume.injuries` / `.context` / `.season` / `.fcs` | "modelled" → "included"; shorter; "pooled" and "pulled towards average" dropped |
| predict.ts:94 | `cfb.predict.margin` | drops "(one standard deviation)" → "give or take about {sd} in a typical game" |
| predict.ts:96 | `cfb.predict.total` | whole points ("about 54"), not "54.3" |
| predict.ts:104 | `cfb.predict.range.tie` | "a tie-break in overtime" → "a game decided in overtime" |

Do **not** reword the input labels `Rating edge: …` / `Expected total: …`: `cfbSpecInfo` (specs.ts:314, 318) parses them.

### 9.4 frontend-engineer — UI files that inline the same strings

| Line | Key | Change |
|---|---|---|
| QualityCard.tsx:7 | `quality.grade.C` | "Shaky — read the checks before relying on it" → "Rough guide — read the checks before you rely on it". This matches the "rough guide" wording in C-14 and C-25. It also scares people less away from a model that still runs (§7, sev 3). |
| Controls.tsx:206 | `cfb.spreadHint` | one sign-flip example; "Betting spreads" → "Sportsbook lines" |
| Results.tsx:104 | `results.subline.stockout` | "exceeds" → "is more than" |
| Results.tsx:109–111, 114 | `cfb.headline.total`, `cfb.subline.total.under`, `cfb.answer.total`, `cfb.headline.spread` | add "points"; "at most {n}" → "{n} or fewer"; "Chance of over {n}" → "Chance the total goes over {n}" |
| Results.tsx:203 | `cfb.winbar.a11y` | "Win probability bar: …" → "Win chances: …" |
| CfbContext.tsx:24, 31 | `cfb.source.text`, `cfb.team.context` | formatted date; "+14.2 points vs an average team (±3.1)" → "14.2 points better than an average team (give or take 3.1)" |
| src/data/sources/collegeFootball.ts:195 | `cfb.source.fallback` | formatted date, drops "data" |
| simulate.ts:760, 1073 (statistician) | `results.drivers.shared` | `dependenceNote` has "correlation 0.42" in primary copy. Show `results.drivers.shared` instead and keep the number in More details |

New copy with no UI yet (frontend wave 3): `results.probability.ci*`, `results.details.percentileCI`, §8.1 `service.*`, §8.2 `stress.*`, the singular `.one` keys, and `quality.reason.*`. `validate.ts:432–474` grade reasons put MASE and Brier in primary copy; they map to `quality.reason.*` and `quality.details.*`.

### 9.5 Not reworded on purpose

- "stockout" and "lead time" stay: they are the inventory user's own words (sample question, `lead_time_days` column).
- `spec.ts` knob labels "Only 1 in 10 beats them" (line 1030) and "Fitted day-to-day pattern" (line 1073) are outside this wave's files. They should follow the §9.2 and §9.1 wording ("1 in 10 lands outside each", "Learned day-to-day pattern") so the check buttons and the knobs agree. Flagged to ai-model-proposer.
