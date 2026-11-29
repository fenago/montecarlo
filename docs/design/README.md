# Design

Monte Carlo Studio has an Apple-HIG-inspired glass look: clarity, deference and depth, with no copied proprietary UI.

| What | Where |
|---|---|
| Approved mockups (Claude Design canvas) | https://claude.ai/artifact/9WMXgaCqRx7tpR3bmtiRXT |
| Mockup sources (repo copy) | [`mockups/Main.dc.html`](./mockups/Main.dc.html), [`mockups/Simulate.dc.html`](./mockups/Simulate.dc.html) |
| Design system (tokens, classes, accessibility, contrast) | [`design-system.md`](./design-system.md) |
| Tokens | [`../../src/styles/tokens.css`](../../src/styles/tokens.css) |
| Component classes | [`../../src/styles/app.css`](../../src/styles/app.css) |

## Artboards

Both artboards are 1440×1024 desktop frames on the light backdrop with the three blurred color fields. They are linked to each other, so the flow can be clicked through on the canvas.

### Main: "Upload, ask, review model"
- **Top bar**: logo, the "Monte Carlo Studio" wordmark, and the stepper (1 · Data and 2 · Question done, 3 · Model current, 4 · Simulate upcoming), with a "Start over" button.
- **Left panel, "Your data"**: a loaded-file card (`sales_pipeline.csv`, 24 rows · 5 columns) with a Replace button, the "Or try a sample" chips (Sales pipeline active), and a preview table whose column headers carry type sub-labels (text, category, currency, 0–1).
- **Right column, question panel**: the large "What do you want to know?" label, a textarea, a hint, and the primary "Propose a model" button.
- **Right column, proposal card** (the most elevated surface): "Proposed model" eyebrow, "High fit" badge, title, plain-English explanation, three fact tiles (Output / Uncertain inputs / Answers), the assumptions list, and the actions "Rephrase question" and "Looks right — build controls" (which links to Simulate).

### Simulate: "Tune and run simulation"
- **Top bar**: the stepper is on 4 · Simulate, and the right-hand action is "Back to model".
- **Controls sidebar (400px), "Assumptions"**: four control cards. Deal size variability has a slider and a Normal / Triangular / Lognormal segmented control. Win-probability adjustment has a slider and a hint. Target to beat is a text input. Trials is a slider. The big "Run simulation" button sits at the bottom.
- **Results**:
  - Four metric tiles: chance of beating $400k, median, P5, P95.
  - The "Distribution of total closed" histogram. Bars at or above the target are accent-tinted, and an axis shows the target tick.
  - "What drives the result" tornado bars.
  - The "In plain English" summary with "Download results CSV".

The shipped CSS differs from the mockups in a few places, mainly for contrast and touch targets. Examples: the primary fill is `#0066D6` instead of `#0A84FF`, the eyebrow and status colors are darker, and compact controls get a 44px hit area. The list and the reasons are in [`design-system.md`](./design-system.md#1-tokens).

## How to revise

Use the `claude-design-mockup` skill in `.claude/skills/claude-design-mockup/SKILL.md`. It is owned by the **ui-designer** agent.

1. Open the existing canvas linked above. Read it with the Artifact tool and revise it in place, so the link stays the same. Start a new canvas from the Design type only for a new flow.
2. Follow the Design type's instructions: `project/canvas.json` first, then one `.dc.html` artboard per screen. Artboards are 1440×1024. Add 390×844 phone frames for responsive checks. Link the screens with `<a href="Other.dc.html">`.
3. Use the token values from `src/styles/tokens.css` verbatim, so engineering can map every inline value to a token and a class.
4. Get sign-off, then copy the artboard sources into `docs/design/mockups/` and update the artboard list above.
5. If the change needs new values, update `tokens.css`, `app.css` and `design-system.md` together. That includes re-running the contrast check for any new text color against the worst-case blob.
