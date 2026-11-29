# Accessibility — Monte Carlo Studio

Owner: ux-designer · Last updated: 2026-11-29 · Target: **WCAG 2.2 AA** · Strings: [`copy.md`](copy.md)

Requirements specific to this app. Each line is testable; IDs (A1…) are referenced in QA.

## 1. Glass, colour and contrast

| ID | Requirement | WCAG |
|---|---|---|
| A1 | Body text on glass ≥ **4.5:1**, large text (≥ 24 px, or ≥ 19 px bold) and the headline ≥ 3:1 — measured against the **worst-case** pixel behind the panel: test with the lightest and darkest backdrop blobs in both light and dark mode. If a surface fails, raise its opacity (body-text panels: surface alpha ≥ 0.72) or add a tint scrim; never thin the text colour. | 1.4.3 |
| A2 | Non-text UI ≥ **3:1** against its surroundings: slider tracks and thumbs, input borders, toggle states, segmented-control selection, focus ring, histogram bars, target line, tornado bars, progress bar. | 1.4.11 |
| A3 | Colour never carries meaning alone: confidence badge has text ("Strong fit"); target line has a text label; shading for "meets target" is paired with the headline number; driver direction uses text ("higher → lower result"), not just red/green; invalid fields show an icon + message, not just a red border. | 1.4.1 |
| A4 | Placeholder text ≥ 4.5:1, or treat it as decoration only (the real hint lives in `question.hint`, always visible). | 1.4.3 |
| A5 | `prefers-reduced-transparency: reduce` → all glass surfaces become solid tokens (no `backdrop-filter`, alpha 1). Also offer this in forced-colors mode. | — (best practice) |
| A6 | `forced-colors: active` → borders on every card, button and input use `CanvasText`/`ButtonText`; chart bars use `CanvasText`; focus ring uses `Highlight`. No information lost. | 1.4.11 |
| A7 | Dark mode (`prefers-color-scheme: dark`) has its own tokens that meet A1–A2; never auto-invert charts. | 1.4.3 |

## 2. Motion

| ID | Requirement | WCAG |
|---|---|---|
| A8 | `prefers-reduced-motion: reduce` → no animated step transitions, card slide-ins, histogram bar growth, number count-ups, backdrop blob drift or shimmer skeletons. State changes are instant; the progress bar may still fill (it conveys status) but without easing or stripes. | 2.3.3 (AAA, adopted) |
| A9 | Without the preference, no animation exceeds 400 ms and nothing flashes more than 3 times per second. Backdrop blobs move slower than 1 cycle / 10 s. | 2.3.1 |
| A10 | Any auto-moving decoration lasting > 5 s has a pause control or stops after 5 s. | 2.2.2 |

## 3. Semantics and labels

| ID | Requirement | WCAG |
|---|---|---|
| A11 | Landmarks: `header` (app name, stepper, Start over), `main`, `footer` (privacy). One `h1` (app name or current step); each step card is a `section` with an `h2`; groups inside Controls are `h3`. | 1.3.1, 2.4.6 |
| A12 | Stepper is `nav aria-label="Steps"` with an ordered list; current step has `aria-current="step"`; locked steps are `aria-disabled="true"` buttons with `nav.stepLocked` as their description — not removed from the tab order silently. | 1.3.1, 4.1.2 |
| A13 | Upload: the drop zone contains a real `<button>` ("Choose a file") wired to a visually hidden `<input type=file accept=".csv,.tsv,.txt,.json,.xlsx,.xls">`. Drag-and-drop is an enhancement, never the only path. | 2.1.1, 2.5.7 |
| A14 | Sample chips are `<button>`s in a group labelled by `samples.label`. | 4.1.2 |
| A15 | Question is a `<textarea>` with a visible `<label>` (`question.label`, may be visually styled as the card heading via `aria-labelledby`) and `aria-describedby` → `question.hint`. | 3.3.2 |
| A16 | Claude toggle: `<button role="switch" aria-checked>` with visible label `claude.toggle` and `aria-describedby` → `claude.toggleHelp` (help always visible, not tooltip-only, because it's a privacy disclosure). | 4.1.2, 3.3.2 |
| A17 | Column-name chips in the explanation are `<code>` inside the sentence so screen readers read the name inline. | 1.3.1 |
| A18 | Every slider is `<input type="range">` with: accessible name = parameter label (and input label when in a distribution card, e.g. "Revenue — Most likely"); `aria-valuetext` = the formatted value in words (see §4); paired `<input type="number">` named by `distParam.exact`. Help text is linked via `aria-describedby`. | 4.1.2, 1.3.1 |
| A19 | Select-type parameters with ≤ 4 options are a radio group (`role="radiogroup"`, arrow keys move selection); more options use a native `<select>`. Distribution type picker is a native `<select>` or listbox, labelled `controls.typeLabel` + input label. | 4.1.2 |
| A20 | Disclosures ("More options", "Why this model?", "More details", per-input cards) are `<button aria-expanded aria-controls>`. | 4.1.2 |
| A21 | Invalid controls: `aria-invalid="true"`, error text linked by `aria-describedby`, error text visible beside the field. Disabled Run button stays focusable (`aria-disabled="true"`) and is described by `run.blockedHint`. | 3.3.1, 3.3.3 |
| A22 | Help `?` icons are buttons that open a non-modal popover (Escape closes, focus returns); popover content is also reachable on hover **and** focus and is dismissable without moving the pointer. | 1.4.13 |
| A23 | `<html lang="en">`; page `<title>` reflects the step: "Data — Monte Carlo Studio", "Results — Monte Carlo Studio". | 3.1.1, 2.4.2 |

## 4. `aria-valuetext` patterns

Format the value as it reads aloud; include units and meaning, not just the number.

| Parameter | Visible | `aria-valuetext` |
|---|---|---|
| Amount variability | ±10% | "plus or minus 10 percent" |
| Win-chance adjustment | ×1.00 | "times 1.00, as recorded" (×0.80 → "times 0.80, 20 percent less likely") |
| Target | $400k | "400,000 dollars" |
| Simulated futures | 10,000 | "10,000 simulated futures" |
| Periods to simulate | 12 | "12 months" |
| Most likely (days) | 18 | "18 days" |
| Spread | 1,200 | "spread 1,200 dollars" |
| Probability-like | 0.45 | "45 percent" |

The engine's `ParameterDef.format` drives both the visible text and the valuetext via one shared formatter.

## 5. Charts and results

| ID | Requirement | WCAG |
|---|---|---|
| A24 | Histogram: wrapper `role="img"` with `aria-label` from `results.chart.alt` (range, peak, share meeting target). SVG internals `aria-hidden="true"`. "Show as table" toggle reveals a real `<table>` (caption = chart title; columns Range / Futures; target row marked "includes target"). | 1.1.1, 1.3.1 |
| A25 | Tornado ("What drives the result"): rendered as an ordered list (`<ol>`), each item: label, influence word, direction sentence; bars are decorative (`aria-hidden`). | 1.1.1 |
| A26 | Tiles are a `<dl>`: term = tile label, definition = value. Help buttons beside each term. | 1.3.1 |
| A27 | Stale results: banner text `results.stale` is in the DOM (not just reduced opacity) and is announced politely once. | 1.3.3, 4.1.3 |
| A28 | Mini distribution previews in input cards are decorative (`aria-hidden`); their meaning is carried by the parameter values. | 1.1.1 |

## 6. Live regions and announcements

| ID | Event | Region | Text |
|---|---|---|---|
| A29 | File parsed | polite | `upload.summary` |
| A30 | Upload / proposal / run errors | `role="alert"` (assertive), rendered next to the trigger | the error string |
| A31 | Proposal ready | polite | "Proposed model: {spec.title}. {confidence}." (focus also moves, see A36) |
| A32 | Run progress | polite, **throttled**: announce at start, 25 %, 50 %, 75 %; never every tick. Progress bar is `role="progressbar"` with `aria-valuenow` and `aria-valuetext` = `run.progress`. | `run.progress` |
| A33 | Run finished | polite (headline container is `aria-live="polite" aria-atomic="true"`) | `run.done.sr` |
| A34 | Cancelled | polite | `run.cancelled` |
| A35 | Toasts (undo, copied, data changed) | polite; toast stays ≥ 10 s, pauses on hover/focus, Undo is reachable by keyboard (Alt+Z also triggers it while visible). | toast string |

Use one persistent polite region and one alert region mounted at load (regions injected at the moment of change are often missed).

## 7. Focus management and order

| ID | Requirement | WCAG |
|---|---|---|
| A36 | Focus moves only after a user action, and to the start of the new content: file parsed → notes field (own file) or question field (sample), see A59; "Propose a model" → proposal `h2`; "Rephrase question" → question field with text selected; "Looks right" → Step 4 `h2`; "Back to model" → proposal `h2`; Start over → Data `h2`; Undo → the element that was focused before the undone action. | 2.4.3 |
| A37 | Run finished: focus **stays** on the Run/Run again button (don't yank it); the headline is announced (A33). Cancel → focus to "Run simulation". | 2.4.3, 3.2.2 |
| A38 | DOM order = visual order. Step 4 order: heading → Back to model → Your target → Assumptions → Uncertain inputs → More options → Reset → Run → Results (headline, tiles, chart, table toggle, drivers, summary, actions, details). On narrow screens controls stack above results in the same order. | 1.3.2, 2.4.3 |
| A39 | Focus indicator: 2 px accent outline with 2 px offset, ≥ 3:1 against both the glass surface and the adjacent backdrop; never `outline: none` without a replacement. | 2.4.7, 2.4.13 (AAA, adopted) |
| A40 | Focused element is never hidden behind the sticky header, the sticky Run bar on mobile or a toast: use `scroll-padding-top/bottom` equal to their heights. | 2.4.11 |
| A41 | Skip link "Skip to current step" as the first focusable element. | 2.4.1 |
| A42 | No focus traps except modal dialogs (none planned). Popovers close on Escape and return focus. | 2.1.2 |

## 8. Keyboard map

| Context | Key | Action |
|---|---|---|
| Anywhere | Tab / Shift+Tab | Next / previous control |
| Anywhere | Escape | Close popover or tooltip; while running, does **not** cancel (avoid accidental loss) |
| Stepper | Enter / Space | Go to that step (completed steps only) |
| Drop zone button | Enter / Space | Open file picker |
| Question field | Enter | Propose a model |
| Question field | Shift+Enter | New line |
| Slider | ← / ↓, → / ↑ | Decrease / increase by one step |
| Slider | Page Down / Page Up | Decrease / increase by 10 steps |
| Slider | Home / End | Minimum / maximum |
| Radio group (segmented) | Arrow keys | Move and select |
| Switch | Space | Toggle |
| Disclosure | Enter / Space | Expand / collapse |
| Step 4 | Ctrl/Cmd+Enter | Run simulation (or Run again) from anywhere in Step 4 |
| Running | Enter on Cancel button | Cancel run |
| Toast visible | Alt+Z | Undo |

Single-character shortcuts are not used (2.1.4).

## 9. Layout, targets, input

| ID | Requirement | WCAG |
|---|---|---|
| A43 | Pointer targets ≥ 24 × 24 CSS px with spacing (aim 44 × 44 for buttons, chips, slider thumbs, help icons). | 2.5.8 |
| A44 | Sliders have a non-drag alternative (number box + arrow keys); if the histogram target line is ever draggable, the Target field remains the alternative. | 2.5.7 |
| A45 | Reflows to 320 CSS px wide with no horizontal scroll except the data preview table, which scrolls inside its own labelled region (`role="region" aria-label="Data preview" tabindex="0"`). | 1.4.10 |
| A46 | Text resizes to 200 % and survives text-spacing overrides (line height 1.5, letter 0.12 em) without clipping, especially in tiles and badges. | 1.4.4, 1.4.12 |
| A47 | Question text is kept across data changes and rephrasing; users never retype what they've already entered. | 3.3.7 |
| A48 | Help (`?` icons, privacy note) appears in the same place on every step. | 3.2.6 |
| A49 | No time limits; Claude timeout falls back automatically without user action. | 2.2.1 |

## 11. Data context, columns and model trust (see `data-context.md`)

| ID | Requirement | WCAG |
|---|---|---|
| A50 | Notes `<textarea>` has a visible label (`context.label`), "Optional" inside the label text, and `aria-describedby` → hint + privacy line + counter. Counter updates are announced politely only at 800, 950 and 1,000 characters. | 3.3.2, 4.1.3 |
| A51 | Quick-pick chips are `<button aria-pressed>` in a `role="group"` labelled `context.chips.label`. Toggling announces politely "Added: {sentence}" / "Removed". "More" is a disclosure (A20). Inline follow-up choices (row noun, period) are a radio group that receives focus and returns focus to the chip on Escape. | 4.1.2, 4.1.3 |
| A52 | "We'll use this" is a `<ul>`; each remove button's accessible name is `context.understood.remove`. After removal, focus moves to the next item's remove button, or to the list heading if it was the last. | 2.4.3, 4.1.2 |
| A53 | Columns list is a `<table>` on wide screens (caption `columns.heading`, `scope="col"` headers) and a list of cards on narrow screens; each control's accessible name includes the column name (`columns.role.a11y`, `columns.unit.a11y`, `columns.include.a11y`). Include is a `role="switch"`. | 1.3.1, 4.1.2 |
| A54 | Quality flags are text + icon; fix buttons name the column ("Fill blanks in Revenue with typical value" via `aria-label` or visually hidden text). Fix results are announced politely; Undo is reachable by keyboard (A35). | 1.4.1, 2.4.6 |
| A55 | Data preparation and "How inputs behave" are disclosures whose button text includes the summary line, so the current settings are read without expanding. Option sets of ≤ 4 are radio groups (A19). | 4.1.2 |
| A56 | Model quality: grade badge has text (`quality.grade.a11y`), not letter-only; reasons are a `<ul>` with icon `aria-hidden` and the ✓/! meaning in visually hidden text ("Good:", "Attention:"). Grade changes after a fix are announced politely once. | 1.4.1, 4.1.3 |
| A57 | Checks list is a `<ul>`; severity is text. After a fix or dismiss, focus moves to the next check (or the list heading). | 2.4.3 |
| A58 | Fit sparklines are `aria-hidden`; the fit word and "why" sentence carry meaning (A28). Correlation strength slider follows A18 with `aria-valuetext` "moderately linked, 0.5". | 1.1.1, 4.1.2 |
| A59 | Focus after parse (A36 update): own file → notes field; sample → question field. | 2.4.3 |

## 10. Test checklist (before release)

- [ ] Axe / Lighthouse: zero serious or critical issues on every step and state (empty, loading, error, success, stale).
- [ ] Contrast measured over the lightest and darkest blob, light and dark mode, with and without reduced transparency.
- [ ] Complete the pipeline sample end-to-end with keyboard only, then with VoiceOver (Safari) and NVDA (Firefox/Chrome); headline is announced on completion.
- [ ] Every slider reads a meaningful `aria-valuetext`.
- [ ] Reduced motion: no transitions observed. Forced colors (Windows High Contrast): all controls and charts visible.
- [ ] 320 px width and 200 % zoom: no lost content; focused elements not obscured.
