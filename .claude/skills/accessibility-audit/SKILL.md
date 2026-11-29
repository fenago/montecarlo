---
name: accessibility-audit
description: Audit UI for WCAG 2.2 AA including glass-specific risks (contrast over blur, reduced transparency/motion). Use before release and on every new component.
---

# Accessibility audit
- Contrast: text ≥ 4.5:1 (large ≥ 3:1) against the *worst case* behind the glass; test with the lightest and darkest backdrop blobs.
- Keyboard: all actions reachable with Tab/Shift+Tab/Enter/Space/arrow keys on sliders; visible focus ring (2px accent + offset).
- Semantics: real `<button>`, `<label for>`, `<input type=range>` with `aria-valuetext` showing formatted value; charts have `role="img"` + text summary.
- Preferences: `prefers-reduced-transparency` → solid surfaces; `prefers-reduced-motion` → no animated transitions; `prefers-color-scheme` dark tokens.
- Live regions: run progress and result headline in `aria-live="polite"`.
