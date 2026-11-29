# QA report: final acceptance pass

Date: 2026-11-29. Build under test: `dist/` via `vite preview`, Chromium (preinstalled Playwright). Acceptance gate: `docs/architecture/build-plan-v2.md` item 2, plus the release checklist.

## 1. Gate commands

| Command | Result |
|---|---|
| `npm ci` | PASS (npm audit notice only) |
| `npm run typecheck` | PASS, no output |
| `npm test` | PASS, 35 files, 644 tests |
| `npm run build` | PASS (main chunk 662 kB, size warning only; architect already noted code-splitting) |
| `npm run e2e` | PASS: four samples, notes echo, check fix and undo, column off/on (new), matchup, totals |
| `npm run qa:a11y` | PASS 48/48 (keyboard, phone 390x844, dark, reduced motion, axe on 13 screens, errors, console) |
| `grep -r "sk-ant" dist` | PASS, empty. `ANTHROPIC_API_KEY`, `service_role`, `api.anthropic.com` also absent |
| `netlify.toml` CSP | PASS: `default-src 'self'`; `img-src 'self' data: blob: https://a.espncdn.com`; `connect-src 'self'`; `script-src 'self'`; `worker-src 'self' blob:` |
| Function without key | PASS by code read: GET returns `{enabled:false}`, POST returns 503, so the app uses the built-in proposer (`netlify/functions/propose-model.mts:57-62`) |
| Lighthouse a11y >= 95 | NOT RUN (Lighthouse not installed). axe-core shows zero violations on all screens, which is stricter on rules but not the same score |
| CHANGELOG | FAIL: no CHANGELOG file exists (docs/README.md index is present) |

## 2. Journeys acceptance criteria 1-44 (built app, Playwright)

Evidence is from the scripted walk of the built app. Network and DOM facts are quoted. Screenshots: `docs/qa/screenshots/acceptance-*.png`.

| # | Result | Evidence |
|---|---|---|
| 1 | PASS | CSV, TSV, XLSX, XLS and JSON all load: name, "N rows · 3 columns · types", preview. Drag-and-drop of a File also loads |
| 2 | PASS | Each of the 4 sample chips is one click and fills its own question |
| 3 | PASS | No-numeric CSV: alert "We couldn't find any numbers in this file. Check the header row, or try a sample."; Propose disabled; sample chips visible |
| 4 | PASS | "Everything stays in your browser" on the empty state; footer "Nothing is uploaded or saved" |
| 5 | PASS | Propose to proposal in 426-644 ms (built-in) |
| 6 | PASS | Badge, title, explanation, Output, Uncertain inputs, Assumptions all shown before any controls |
| 7 | PASS | Rephrase: focus on `#question-input`, whole text selected (0-50 of 50) |
| 8 | PASS | Upload with two numeric columns and "what will happen": "Rough fit", one "Try this"; it appends to the question; Looks right stays enabled |
| 9 | PASS | Claude switch absent when `GET /api/propose-model` is 404; present and off by default when enabled; copy states what is sent |
| 10 | PASS | POST returns 500: proposal still shown, no alert region, "Proposed by the built-in proposer" |
| 11 | PASS | Replacing the file clears the proposal, keeps the question and notes; toast Undo restores proposal and 5 rows |
| 12 | PASS | Defaults-only run gives a headline |
| 13 | PASS | Slider arrows change value and valuetext (0.1 "plus or minus 10 percent" to 0.12 "plus or minus 12 percent"); typed target 350000 is kept |
| 14 | PASS | Inventory: input distribution picker lists Normal, Lognormal, Gamma and more; labels change on switching |
| 15 | PASS | Futures set to 5: `aria-invalid`, "Choose between 100 and 200,000 simulated futures.", Run disabled |
| 16 | PASS | Reset to defaults enabled after an edit, disabled after the click |
| 17 | PASS | 200,000 futures: Cancel appears with a progressbar; cancel gives "Stopped. Nothing changed. your earlier results are still shown." |
| 18 | PASS | Headline first: "Less than 1% chance of more than $400k" |
| 19 | PASS | Most likely, Downside (1 in 20), Upside (1 in 20); no P5, P50 or "trials" in primary text |
| 20 | PASS | Drivers named by the user's labels ("Globex expansion", "Market conditions (shared)") |
| 21 | PASS | Plain-English paragraph; Copy summary puts it on the clipboard and shows "Summary copied." |
| 22 | PASS | CSV download with 10,008 lines |
| 23 | PASS | Nudging a slider after a run: `.results--stale` and "Run again to update" |
| 24 | PASS | Start over clears, toast Undo restores results; stepper "3 · Model" returns to the proposal |
| 25 | PASS | `qa:a11y` keyboard section: whole flow with Tab, Space, Enter and arrows; focus moves (A36); ring visible at 59 stops |
| 26 | PASS | Placeholder example for the sample; counter "1100 of 1000 ... 100 characters over the limit" |
| 27 | PASS | "Seasonal business" chip adds "The business is seasonal." (aria-pressed true); second click removes it |
| 28 | PASS | "We'll use this: Take $50k off revenue in Sep 2024: it was a one-off."; Remove button deletes the line |
| 29 | PASS | "Your notes stay in this browser." (no Claude); with Claude available: "...unless you turn on Claude in the next step." |
| 30 | PASS | Columns table: "Amount (money)", "Date", "Number" with three examples (206300, 180000, 199100) |
| 31 | PASS after fix | See bug 1 below: a column switched off used to vanish, so it could not be switched back on |
| 32 | PASS | One flagged column: fix, per-column "Undo fix for revenue" restores the flag. Fix all: "4 fixes applied to a working copy. Your file is unchanged."; toast Undo restores "3 things to check" |
| 33 | PASS | Summary line "Blanks: skipped, Unusual values: kept, Time: monthly (from month), Growth: auto, Seasonal: auto"; opens to all settings |
| 34 | PASS | Notes edited after proposing: "You've changed your data settings since this was proposed."; proposal stays; Looks right disabled until Propose again |
| 35 | PASS | Sample chip, Propose, Looks right, Run simulation: 4 clicks, headline in 1.5-2 s |
| 36 | PASS | Grade A "Solid" with 2 reasons (max 3), shown before Looks right |
| 37 | PASS | "Tested on your last 9 months: the likely range caught 8 of 9, and it beat 'same as last month'." Item data says why it could not be tested ("each row is a separate item") |
| 38 | PASS (grade-update part not exercised) | Check names the user's column ("revenue has an unusual value ($400 on row 9) ..."); "Leave it out" removes it; toast Undo brings it back. The grade stayed C in this file, so a grade change after a fix was not observed |
| 39 | PASS | Dismiss, listed under "Dismissed checks (1)", Bring back restores |
| 40 | PASS | "How we fit each input": shape, fit word, why; "Use this shape for units: ... (Gamma)" switches it |
| 41 | PASS | Two tiny datasets graded C; Looks right enabled; accepted and reached controls. Also enabled with an open "Worth fixing" check |
| 42 | PASS | "From your notes: Check for growth over time." |
| 43 | PASS | Summary "How inputs behave: Linked: auto"; open shows Auto/Independent/Linked, Group that moves together, limited-data switch (on projections), growth, seasonal; choosing Linked shows "How strongly" |
| 44 | PASS | Prep "By a steady amount" shows in Controls summary; Controls "Steady percentage" shows in the Prep summary |

### Must-hold items

- **Happy path (35):** 4 clicks, nothing else needed. PASS.
- **C grade never disables "Looks right" (41):** PASS.
- **Every fix has a working undo (32, 38):** PASS (column fixes, Fix all, check fixes, replacing data, Start over).
- **Notes leave the browser only with the Claude switch on (request interception, marker string in the notes):**

| Scenario | Requests | Carrying the notes |
|---|---|---|
| Server says Claude is not enabled (switch hidden), notes typed, propose, run | 10, all GET (page, assets, samples, `GET /api/propose-model`) | 0 |
| Claude available, switch OFF, notes typed, propose, run | 10, only `GET /api/propose-model` besides assets, no non-GET | 0 |
| Switch ON (positive control) | exactly 1 `POST /api/propose-model` with keys question, profiles, sampleRows, context | 1 (as intended) |

PASS. No request URL carried the notes in any scenario.

## 3. Audit regressions on the bundled samples

| Check | Result | Evidence |
|---|---|---|
| Pipeline "this quarter" is under 1% | PASS | "Less than 1% chance of more than $400k"; "roughly a 1-in-100 chance ... near $174k" |
| Inventory shows stock levels card | PASS | "Planning your stock": Stockout risk 35%, Units short 67, Reorder point (95%) 1.3k, Safety stock 379 |
| Monthly projection shows trend and a grade | PASS | "revenue: up about 3,174 a month in your history, and we carry that forward"; grade A |
| Stray "70" in a probability column keeps the pipeline and shows the C-06 check | **FAIL** | Pipeline is kept ("Weighted pipeline"). But no C-06 check appears and the 70 is not rescaled when the row is in this quarter's window. Details in open issue 1 |

## 4. College football (mocked /api/cfb, as e2e does)

| Question | Headline | Result |
|---|---|---|
| Win | "74% chance Georgia Bulldogs beats Alabama Crimson Tide" | PASS |
| Spread "by more than 7" | "47% chance of Georgia Bulldogs winning by more than 7.5 points" | PASS (whole-number reading) |
| Spread "by at least 7" | "50% chance of Georgia Bulldogs winning by more than 6.5 points" | PASS (whole-number reading) |
| Totals "over 52.5" | "59% chance the total goes over 52.5 points"; proposal assumptions include "We checked this on late-season and bowl games from 2025. The real total landed inside the give-or-take range 64% of the time, against about 68% expected. For bowl games it was only 54%..." | PASS |
| Total "at least 55" / "more than 55" | "goes over 54.5 points" / "goes over 55.5 points" | PASS (whole-number reading) |

The 6.5, 7.5, 54.5 and 55.5 thresholds are correct for whole-number scores but are never explained on screen (open issue 3).

## 5. Keyboard, phone, dark, reduced motion, axe

All from `npm run qa:a11y` (48/48): keyboard-only flow, skip link first stop, focus on step headings, 59 visible focus stops, sliders with valuetext; phone 390x844 has no horizontal page scroll on all five screens; stepper inside the viewport; dark results, dark+reduced and light+reduced are axe-clean; no infinite animation under reduced motion; axe has zero serious or critical violations on desktop steps 1-5, mobile steps 1-5, dark, reduced and error states. Console: no errors in any of the above or in the acceptance walk.

## Bugs fixed in this pass (small, UI only)

1. **Excluded column vanished (criterion 31).** Switching a column off (or choosing "Don't use this column") removed its row from "Your columns", so it could not be switched back on. `src/App.tsx` passed the filtered profiles to `ColumnsPanel`; it now passes `s.profiles`, and `src/ui/ColumnsPanel.tsx` shows no flags for an excluded column. New e2e step "column off/on".
2. **Duplicate "Random seed" and "Run number" controls with one DOM id** (pipeline and other specs that carry a `seed` parameter). `src/ui/Controls.tsx` now skips the `seed` parameter because "Run number" already covers it.
3. **"1 inputs"** in the "How we fit each input" summary. `src/ui/FitsPanel.tsx` now says "1 input".

## Open issues

| Sev | Issue | Where | Owner |
|---|---|---|---|
| High | **Stray 70 in a probability column is neither rescaled nor flagged when the row is inside the question's window.** Edited `sales_pipeline.csv` with Globex's `win_probability` set to 70 (row in 2026-12): the Data step rescales it (23 of 24 are fractions) but the worker re-prepares the raw file after the window filter, where it is 8 of 9 = 0.89, below the 0.9 threshold, so the value is left as 70 ("ambiguous") and nothing is reported. C-06 depends on `prep.changed` and the critic never reads `ColumnProfile.scaleMix`, so no check appears. The headline moves (2.1% instead of under 1%) with no warning. Reproduced in the engine: `execAssess` returns `prep.changed = []` and `checks = []`. | `src/data/prepare.ts:283-291` (ratio uses in-window rows only); `src/engine/critic.ts:722-731` (C-06 ignores `scaleMix`) | statistician |
| Low | Spread and totals headlines show half-point thresholds ("more than 7.5", "goes over 54.5") that the user did not type, with no explanation. Add one line such as "Scores are whole numbers, so 'more than 7' means 8 or more." | `src/engine/sports/specs.ts:113-174` | sports-analytics-modeler, ux-designer |
| Low | No CHANGELOG exists (release checklist item). | repo root | architect / docs |
| Low | Lighthouse not run (not installed in this environment). | n/a | QA, with a networked machine |
| Low | A5: `prefers-reduced-transparency` cannot be emulated in Chromium here (`matchMedia` stays false), so the solid-glass rules stay untested. Manual check needed in Safari or Chrome with the OS setting on. | `src/styles/tokens.css:296`, `src/styles/app.css:2038` | QA (manual) |
| Low | A12: locked steps are `<span aria-disabled>`, not in the tab order. Spec asks for disabled buttons with a description. | `src/ui/components.tsx:52-73` | ux-designer / frontend |
| Low | Criterion 38 "see the grade update" was not observed: the grade did not change after the fix in the test file. The live-region code exists (`QualityCard.tsx`) but a grade change after a fix was not exercised. Needs a dataset where the fix moves the grade. | n/a | QA follow-up |
| Info | Main chunk 662 kB (Vite warning). `simulate.ts` and `validate.ts` are pulled in by UI helpers. | `src/engine/uiHelpers.ts` imports | architect / statistician |
| Info | Not covered: A22 help popovers, A27 stale banner via screen reader, A35 toast with Alt+Z, A40 sticky Run bar, A45 at 320 px, A46 200% zoom, forced-colors, screen readers. | | QA follow-up |
| Resolved | The earlier "e2e leaks a vite preview process" issue is gone: `scripts/e2e.mjs` now spawns `node_modules/.bin/vite` directly, and back-to-back runs pass. | | |

## Earlier detail (previous pass, still valid)

### Accessibility results

| Area | Check | Result |
|---|---|---|
| Keyboard (sales_pipeline, no mouse) | Whole flow completes with Tab/Space/Enter/arrows | PASS |
| | Focus ring visible at all 58 tab stops (A39; range thumbs verified by screenshot) | PASS |
| | Focus moves to question field / proposal h3 / step-4 h2 (A36) | PASS |
| | Sliders: arrows change value and `aria-valuetext` ("plus or minus 10 percent" to "12 percent"), End = max, all sliders have valuetext (A18) | PASS |
| | Focus stays on Run again after finish (A37) | PASS |
| | Skip link is first stop (A41), page title per step (A23) | FAIL before fix, PASS after |
| Phone 390x844 (iPhone 13) | No horizontal page scroll on all 5 screens | PASS |
| | Stepper inside viewport and usable | FAIL before fix ("4 · Simulate" clipped, scroll container not keyboard-focusable), PASS after |
| Dark and reduced | Dark results legible (screenshot reviewed, axe contrast clean) | PASS |
| | Reduced motion: no infinite animations (A8) | PASS |
| | Reduced transparency (A5) | NOT VERIFIED: Chromium's `emulateMedia({reducedTransparency})` did not take effect (`matchMedia` stays false) |
| Errors | No-numeric CSV: `errors.noNumeric` text shown in `role=alert`, question box and Propose stay disabled, error clears on loading a sample | PASS |
| | Question with no number still proposes, runs and gives a headline ("Most likely Total won amount: $358k; 90% ... $168k and $661k") | PASS |
| Console | No console or page errors in any flow | PASS |

### axe-core (wcag2a/aa, 2.1, 2.2 AA, best-practice), after fixes

Zero violations on all screens: desktop steps 1-5, mobile steps 1-5, dark results, dark+reduced results, light+reduced results, error state.

Before fixes:
- serious `scrollable-region-focusable` (mobile step 1, stepper nav) was fixed.
- moderate `page-has-heading-one` and `region` (footer outside a landmark) on every screen were fixed.
- serious `color-contrast` on done stepper pills (desktop steps 3-4) was a false positive: axe sampled mid-transition colours. The script now waits 600 ms before running axe. If a stepper pill is measured mid-transition in a real browser it is a transient state only.

### Bugs fixed earlier (small, in `src/App.tsx` and `src/styles/app-extra.css`)

1. No skip link (A41). Added "Skip to current step", which focuses `main#main-content`.
2. No `h1` (A11). The brand title is now an `h1` and its margin is reset.
3. Footer privacy note was outside any landmark. It is now wrapped in `<footer>`.
4. Page title was static (A23). It now follows the step ("Data", "Question", "Model", "Simulate", "Results" plus " — Monte Carlo Studio").
5. Mobile stepper was clipped and scrolled inside a non-focusable nav. It now wraps at 720 px and below.

### Bugs open earlier (superseded by the table above)

| Sev | Issue | Where | Owner |
|---|---|---|---|
| Low | A12: locked steps are plain `<span aria-disabled>` rather than `aria-disabled` buttons with a description, so they are not in the tab order. Spec says they must be. | `src/ui/components.tsx:52-73` | ux-designer / frontend |
| Low | A5: `prefers-reduced-transparency` could not be exercised, so it is untested. `tokens.css:296` has the solid-token rules but `app.css:2038` only dims the blobs. Needs a manual check in Safari or Chrome with the OS setting on. | `src/styles/tokens.css:296` | QA (manual) |
| Low | `npm run e2e` (`scripts/e2e.mjs`) spawns `npx vite preview` and kills only the npx wrapper, leaking the vite child on port 4173. The next run then fails with "Found another Vite preview process". `qa-a11y.mjs` spawns `node_modules/.bin/vite` directly and does not have this problem. | `scripts/e2e.mjs` (spawn line) | qa |
| Info | Not covered: A22 help popovers, A27 stale banner, A35 toast and Alt+Z, A40 sticky Run bar and scroll-padding, A45 at 320 px, A46 200% zoom, forced-colors, screen readers. | | QA follow-up |
| Info | The Variability number box shows "0.1" while the slider shows "±10%" (raw fraction versus percent), which may confuse. | `src/ui/Controls.tsx` | ux-designer |

### Earlier regression run

`npm run typecheck` clean; `npm test` 176/176; `npm run build` OK; `npm run e2e` all four samples plus matchup OK; `npm run qa:a11y` 48/48. `axe-core` added as a devDependency, and `package.json` has the `qa:a11y` script.
