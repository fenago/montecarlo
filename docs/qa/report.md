# QA report: accessibility, keyboard, mobile, dark/reduced, errors

Date: 2026-11-29. Build under test: `dist/` via `vite preview`. Re-run with `npm run build && npm run qa:a11y` (script: `scripts/qa-a11y.mjs`, 48 checks, exits 1 on any FAIL). Screenshots in `docs/qa/screenshots/` (`mobile-1-data` to `mobile-5-results`, `dark-results`, `dark-reduced-results`, `light-reduced-results`, `error-no-numeric`, `no-number-results`).

## Results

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

## axe-core (wcag2a/aa, 2.1, 2.2 AA, best-practice), after fixes

Zero violations on all screens: desktop steps 1-5, mobile steps 1-5, dark results, dark+reduced results, light+reduced results, error state.

Before fixes:
- serious `scrollable-region-focusable` (mobile step 1, stepper nav) was fixed.
- moderate `page-has-heading-one` and `region` (footer outside a landmark) on every screen were fixed.
- serious `color-contrast` on done stepper pills (desktop steps 3-4) was a false positive: axe sampled mid-transition colours. The script now waits 600 ms before running axe. If a stepper pill is measured mid-transition in a real browser it is a transient state only.

## Bugs fixed (small, in `src/App.tsx` and `src/styles/app-extra.css`)

1. No skip link (A41). Added "Skip to current step", which focuses `main#main-content`.
2. No `h1` (A11). The brand title is now an `h1` and its margin is reset.
3. Footer privacy note was outside any landmark. It is now wrapped in `<footer>`.
4. Page title was static (A23). It now follows the step ("Data", "Question", "Model", "Simulate", "Results" plus " — Monte Carlo Studio").
5. Mobile stepper was clipped and scrolled inside a non-focusable nav. It now wraps at 720 px and below.

## Bugs open

| Sev | Issue | Where | Owner |
|---|---|---|---|
| Low | A12: locked steps are plain `<span aria-disabled>` rather than `aria-disabled` buttons with a description, so they are not in the tab order. Spec says they must be. | `src/ui/components.tsx:52-73` | ux-designer / frontend |
| Low | A5: `prefers-reduced-transparency` could not be exercised, so it is untested. `tokens.css:296` has the solid-token rules but `app.css:2038` only dims the blobs. Needs a manual check in Safari or Chrome with the OS setting on. | `src/styles/tokens.css:296` | QA (manual) |
| Low | `npm run e2e` (`scripts/e2e.mjs`) spawns `npx vite preview` and kills only the npx wrapper, leaking the vite child on port 4173. The next run then fails with "Found another Vite preview process". `qa-a11y.mjs` spawns `node_modules/.bin/vite` directly and does not have this problem. | `scripts/e2e.mjs` (spawn line) | qa |
| Info | Not covered: A22 help popovers, A27 stale banner, A35 toast and Alt+Z, A40 sticky Run bar and scroll-padding, A45 at 320 px, A46 200% zoom, forced-colors, screen readers. | | QA follow-up |
| Info | The Variability number box shows "0.1" while the slider shows "±10%" (raw fraction versus percent), which may confuse. | `src/ui/Controls.tsx` | ux-designer |

## Regression run after fixes

`npm run typecheck` clean; `npm test` 176/176; `npm run build` OK; `npm run e2e` all four samples plus matchup OK; `npm run qa:a11y` 48/48. `axe-core` added as a devDependency, and `package.json` has the `qa:a11y` script.
