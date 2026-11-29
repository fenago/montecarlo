---
name: data-context-capture
description: Elicit and structure what a user knows about their data (free-form notes, quick-pick chips, column roles, preparation settings) and map those hints to modelling choices without blocking the default path. Use when designing or changing the Data step, the notes box, chips, column settings, or how hints feed the proposer and model critic.
---

# Data context capture

Spec: `docs/ux/data-context.md` · Strings: `docs/ux/copy.md` §3.1–3.4 · Statistics owner: monte-carlo-statistician (`docs/research/robust-modeling.md`).

## 1. Elicitation rules
1. **Optional and after the data.** Ask only once a file is loaded, so we can tailor examples. Never a gate; defaults must already run.
2. **Ask like a colleague, not a form.** One open box ("Tell us about this data") with a hint that names four things: what a row is, units, what's unusual, what moves together.
3. **Teach by example.** Placeholder written for the loaded sample; for own files a generic but concrete one. Examples must be things users actually know, not statistics.
4. **Chips for the common 80 %.** A chip records a structured hint *and* inserts a visible, editable sentence. Untoggle removes the sentence only if unedited.
5. **Echo, don't guess silently.** Every interpreted hint appears under "We'll use this" in plain words with a remove button. Unrecognised text produces no echo and no error.
6. **The data wins arguments politely.** When a hint contradicts the data, keep the hint and raise a Check with both choices; recommend following the data.
7. **Privacy stated next to the box.** Notes stay in the browser; sent to Claude only when the Claude switch is on (and the switch help says so).

## 2. Chip vocabulary
Five visible, four behind "More". Ids are stable; labels live in copy.md.

| id | Label | Follow-up | Structured effect | Data check that can contradict it |
|---|---|---|---|---|
| `rowIsPeriod` | Each row is a period | period if no date column | variables model; time column + granularity; enables growth/seasonal | rows not ordered / no date column |
| `rowIsItem` | Each row is a deal / task / item | row noun | rows model; `{rowNoun}` in copy | a date column with regular gaps |
| `oneOffSpike` | Contains a one-off spike | — | outlier handling: recommend "Leave them out" for flagged points (via Check) | no unusual values found |
| `growsOverTime` | Values grow over time | — | trend auto → test linear vs percent; prefer percent for money | no significant trend |
| `seasonal` | Seasonal business | — | seasonality on; cycle from granularity (12 months, 52 weeks, 4 quarters, 7 days) | < 2 full cycles of history |
| `cantBeNegative` | Can't go below zero | — | `truncateAtZero`; prefer lognormal/empirical | negative values in history |
| `moveTogether` | Things move together | — | correlation auto → estimate; rows models: ask for a group column | measured correlation near 0 |
| `optimistic` | Estimates run optimistic | — | probability multiplier 0.9 / widen three-point high; surfaced as an assumption | — |
| `recentMatters` | Recent data matters most | — | recency weighting in fitting | too few rows to weight |

## 3. Free-text interpretation (in-browser, deterministic)
Keyword rules, case-insensitive, each yielding an echo line (`context.understood.*`):
- **Row meaning:** "each row is (a|one) X" → `rowNoun` or period (day/week/month/quarter/year words → `rowIsPeriod`).
- **Currency:** ISO codes or symbols (USD, EUR, GBP, $, €, £, ¥, "dollars", "euros") → unit + symbol for amount columns.
- **Units:** "working days", "hours", "units", "percent" → column unit.
- **Spike:** "one-off", "one off", "spike", "outlier", "unusual", "bulk order", "won't repeat" → `oneOffSpike` (and a month/date mention narrows the flagged rows).
- **Growth:** "grow", "growing", "increase", "up X% a year" → `growsOverTime` (a stated rate becomes the readout default, shown as from notes).
- **Seasonality:** "seasonal", "busiest", "holiday", month names with "always" → `seasonal`.
- **Together:** "together", "same X", "correlated", "move with" → `moveTogether`; if X matches a category column name → group column.
- **Non-negative / optimism / recency:** "can't be negative", "optimistic", "sandbag" (→ pessimistic, multiplier 1.1), "recent", "lately".
Anything else is passed verbatim to Claude when on, and otherwise ignored.

## 4. Precedence
explicit knob or column setting > chip > note keyword > Claude inference > data auto-detection. Contradictions between any of these and the data become Checks; never silently overwrite a user's explicit choice.

## 5. Output structure
Produce a `DataContext` (shape proposed in `data-context.md` §8): `notes`, `hints[]`, `understood[]` (with source and dismissed flag), `columns[]` (role, unit, include, fixes), `prep` (missing, outliers, dropDuplicates, timeColumn, granularity, trend, seasonality). The proposer and critic read only this structure plus `notes` (Claude path). Fixes are settings over the original rows, never edits to them.

## 6. Checklist before shipping a change
- Sample → Propose → Looks right → Run still works with nothing touched.
- Every new hint has: chip or keyword, echo line, structured effect, contradicting-data Check, copy keys.
- Privacy line and `claude.toggleHelp` still accurate.
- Accessibility rows A50–A59 in `docs/ux/accessibility.md` hold.
