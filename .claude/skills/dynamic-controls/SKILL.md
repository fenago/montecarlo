---
name: dynamic-controls
description: Generate sliders, number inputs, selects and toggles automatically from ModelSpec.parameters with sensible defaults. Use when building the controls step.
---

# Dynamic controls
- Map `ParameterDef.kind`: slider → `<input type=range>` + editable number; number → `<input type=number>`; select → segmented control (≤4 options) or `<select>`; toggle → switch (`role="switch"`).
- Show formatted value (`format: currency|percent|number|days`) and `aria-valuetext`.
- Group parameters by `group` (e.g. per input variable) inside cards; "Reset to defaults" button.
- Values live in `Record<paramId, number|string|boolean>`; `applyParameters(spec, values)` returns the runnable spec (pure, in engine).
- Debounce nothing that the user commits by pressing Run; Run is always the primary action.
