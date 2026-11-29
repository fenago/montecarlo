# 0006. A period-index time axis is "irregular + regular + calendar: false", not a new granularity
Date: 2026-11-29   Status: Accepted

## Context
A time column that holds a plain period index (1, 2, 3 …) is evenly spaced but has no calendar unit. Wave 1's `detectGranularity` returns `granularity: "irregular", regular: true` for it, and critic C-13 ("irregular time axis", critical) reads `granularity === "irregular"` as "uneven spacing" and misfires, grading a clean model C. The statistician asked for either a new `"period"` granularity or a `calendar: false` flag.

`Granularity` is switched on exhaustively (`Record<Granularity, …>` in timeseries.ts, `Exclude<Granularity, "irregular">` in `TimeSeriesSettings`, `VariableInput.timeUnit`, the `rowMeaning` hint, hints.ts, critic.ts and PrepPanel). A new member would ripple through five owners' files at the start of wave 2, and every one of those sites would have to decide what a "period" year, season or horizon word means. The answer is the same everywhere: the unit is unknown, so ask for it or assume it and say so. That is exactly what `"irregular"` already triggers.

## Decision
- `granularity` means "the calendar grain we detected"; `"irregular"` means "no calendar grain". It says nothing about spacing.
- `regular` is the only spacing verdict (even steps, no gaps).
- New optional `calendar?: boolean` on `ColumnProfile` and `PrepReport` (and on `detectGranularity`'s return): `false` = the column is a numeric period index, not dates.
- A period index is `{ granularity: "irregular", regular: true, calendar: false }`. `TimeSeriesSettings.granularity` stays calendar-only: the proposer uses `TimePrefs.granularity` if the user set it, otherwise assumes `"month"` and writes the assumption ("We treated each row of `period` as one month").
- **C-13 fires only on `regular === false`** (from the profile or the PrepReport) when the model uses the time column. `"irregular"` with `regular: true` never raises C-13. The unknown unit is surfaced by the assumption line, and by C-28 / C-15 when the question or seasonality needs a calendar the data cannot supply.

## Consequences
- Additive: no switch site breaks, no enum ripple. Owners: statistician adds `calendar` to `detectGranularity`; data-engineer fills `ColumnProfile.calendar` and `PrepReport.regular/calendar`; ai-model-proposer fixes C-13 and the assumed-grain assumption.
- The word "irregular" is now slightly misleading in the type. Wave 4 may rename it (`"unknown"`) when the other `v2-shim`s are folded; that rename is deliberately not done mid-wave.

## Alternatives
- **`"period"` granularity member.** More self-describing, but it touches every exhaustive site and still needs the "assume a unit" path. Rejected for churn at no behavioural gain.
- **Leave the contract alone; fix only C-13.** Works for C-13, but the UI and proposer then cannot tell "numbers 1…n" from "dates we couldn't classify", which word the assumption and the grain question differently.
