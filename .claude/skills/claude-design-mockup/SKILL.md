---
name: claude-design-mockup
description: Create or revise screen mockups on a Claude Design canvas (the Design artifact type) before implementation. Use when a new screen or a visual change needs sign-off.
---

# Claude Design mockups
1. Start with `Artifact` action `quickstart` intent `design`; create the canvas from the Design type URL with a real title (or revise the existing canvas linked in `docs/design/README.md`).
2. Follow the type's instructions exactly: write `project/canvas.json` first, then one `.dc.html` artboard per screen, publishing each.
3. Artboards are 1440×1024 desktop screens (add 390×844 phone frames for responsive checks). Use the `glass-design-system` tokens verbatim so engineering can copy values.
4. Link screens with `<a href="Other.dc.html">` so the flow can be played.
5. Record the canvas link and what each artboard shows in `docs/design/README.md`; copy the artboard sources to `docs/design/mockups/` for the repo.
