---
name: glass-design-system
description: Apple-inspired glassmorphism design tokens and rules for Monte Carlo Studio. Use when styling anything.
---

# Glass design system (tokens live in `src/styles/tokens.css`)
- **Backdrop**: soft light field `#EEF1F6` with 3 large blurred color fields (blue `#9CC8FF`, lavender `#D9C6FF`, mint `#BFF0E0`), fixed behind content.
- **Glass surface**: `background: rgba(255,255,255,.55)`; `backdrop-filter: blur(30px) saturate(180%)`; `border: 1px solid rgba(255,255,255,.7)`; `box-shadow: 0 12px 40px rgba(31,38,64,.10)`; radius 28 (panels) / 20 (cards) / 12 (inputs) / 999 (pills).
- **Elevation**: higher = more opaque (.5 → .62 → .8) and larger shadow; the proposed-model card is the most elevated.
- **Type**: `-apple-system, "SF Pro Display", "SF Pro Text", Inter, system-ui`; display 28/700 −0.02em, title 20/700, body 15/400 1.55, caption 13/500, metric 40/700 −0.03em tabular-nums.
- **Color**: ink `#1D1D1F`, secondary `#5C5C61`, accent blue `#0A84FF` (text `#0062CC`), indigo `#5E5CE6`, success `#1F7A35` on `rgba(48,209,88,.16)`, warning `#9A5B00`, danger `#C4271B`.
- **Motion**: 200–300ms `cubic-bezier(.2,.8,.2,1)`; spring-like scale .98 on press; none under reduced-motion.
- **Dark mode**: backdrop `#0B0D12`, glass `rgba(28,30,38,.55)`, border `rgba(255,255,255,.08)`, ink `#F5F5F7`.
- Fallback when `backdrop-filter` unsupported or `prefers-reduced-transparency`: solid `rgba(255,255,255,.92)`.
