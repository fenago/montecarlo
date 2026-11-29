---
name: react-glass-components
description: Reusable React components implementing the glass design system (GlassPanel, Button, Pill, Stepper, MetricTile, Field). Use when building UI.
---

# Glass components (`src/ui/components.tsx`)
- `GlassPanel({elevation: 1|2|3})` → `<section class="glass glass--e{n}">`.
- `Button({variant: "primary"|"secondary"|"dark"|"ghost"})` — real `<button>`, 44px min height, pill radius.
- `Pill`, `Stepper({steps, current})` (nav with `aria-current="step"`), `MetricTile({label, value, tone})`, `Field({label, hint, children})`.
- All styling via classes in `src/styles/app.css` using tokens; no inline magic numbers.
- Components are presentational; state lives in `App.tsx` (useReducer) or step containers.
