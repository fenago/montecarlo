# Design

Monte Carlo Studio uses Apple-HIG-inspired glass (clarity, deference, depth) in Dr. Lee's **DrLee.ai** brand, with a light theme by default. The ground is cool white `#F6F8FB` with cyan, lavender and human-pink aurora glows behind white glass. Ink is void `#0D1117`, the primary CTA is cyan `#61D8FE` with deep `#04121B` text, accent text is indigo `#544AE9`, and the font is Mona Sans. The top bar carries the DrLee.ai signature. Dark mode is the brand's native void, night and cyan look. No proprietary UI is copied, and behmn's wordmark is never used.

| What | Where |
|---|---|
| Approved mockups (Claude Design canvas) | https://claude.ai/artifact/9WMXgaCqRx7tpR3bmtiRXT |
| Brand source (DrLee.ai design system) | https://claude.ai/artifact/8rCw8VdKaUT6kbkzLPR6Gm (installed on the canvas as `project/ds/drlee-ai/`) |
| Mockup sources (repo copy) | [`mockups/`](./mockups/): `Main`, `Simulate`, `Matchup`, `DataContext`, `ModelQuality`, `HowInputsBehave`, `DataContextPhone` (`.dc.html`) |
| Design system (tokens, classes, accessibility, contrast) | [`design-system.md`](./design-system.md) |
| Tokens | [`../../src/styles/tokens.css`](../../src/styles/tokens.css) |
| Component classes | [`../../src/styles/app.css`](../../src/styles/app.css) |
| Brand assets | `public/brand/drleeai-signature-void.svg`, `public/fonts/mona-sans-latin(-ext)-standard-normal.woff2` |

The mockup sources reference the logo and the fonts as canvas uploads (`/_blob/…`). In the app, use `/brand/…` and `/fonts/…` instead.

## Artboards

The desktop frames are 1440 wide and the phone frame is 390×844, all on the light aurora ground. Row 1 is at y=0, row 2 at y=1144 and row 3 (robust model) at y=2288. The screens link to each other, so the flow can be clicked through on the canvas.

### Row 1–2: core flow

#### Main: "Upload, ask, review model" (1440×1024)
- **Top bar**: the DrLee.ai signature, a divider and "Monte Carlo Studio", then the stepper (1 · Data and 2 · Question done in void, 3 · Model current in indigo, 4 · Simulate upcoming), with a "Start over" button.
- **Left panel, "Your data"**: a loaded-file card (`sales_pipeline.csv`), the "Or try a sample" chips (radius 10, Sales pipeline active) and a preview table with type sub-labels.
- **Right column**: the "What do you want to know?" question panel with the cyan "Propose a model" CTA. Below it, the proposal card (most elevated): eyebrow, fit badge, title, explanation, three fact tiles, assumptions, and "Rephrase question" / "Looks right — build controls" (void, links to Simulate).

#### Simulate: "Tune and run simulation" (1440×1024)
- A 400px "Assumptions" sidebar with control cards (sliders in cyan-strong `#0B87B5`) and the cyan "Run simulation" CTA.
- Results: four metric tiles (the answer in indigo), a histogram (hit bars cyan with a `#0B87B5` outline, others `#D3D9E2`, target in void), indigo driver bars, and "In plain English".

#### Matchup: "College football matchup" (1440×1024)
- Live-source variant: team pickers, a venue segmented control, team stats and the cyan "Load games & propose model" CTA. The preview shows the win chance in indigo, a win/lose bar and a margin histogram.

### Row 3: robust model (data context, model quality, how inputs behave)

Spec: [`../ux/data-context.md`](../ux/data-context.md). Copy is verbatim from [`../ux/copy.md`](../ux/copy.md) §3.1–3.4, 5.1–5.4 and 6.1a. Acceptance criteria are 26–44 in [`../ux/journeys.md`](../ux/journeys.md) §5.

#### DataContext: "Data step with columns, notes and preparation" (1440×1240, x=0)
Monthly financials sample (`monthly_financials.csv`, 37 rows including one duplicate month).
- **Left panel**: file card, then the **data health line** ("3 things to check below. The defaults already handle them." + "Fix all with recommended settings"). The dataset-level duplicate flag sits on the health line ("1 row appears twice", Remove duplicates / Keep), followed by "1 fix applied to a working copy. Your file is unchanged." with a "Show original values" switch.
- **Your columns** table (Column · What it looks like · Use as · Unit · Use) for `month`, `revenue`, `expenses` and `new_customers`. `revenue` has "1 unusual value" (2024-09: $305,800). Its recommended fix is "Leave them out", because the notes mention a one-off. `expenses` has the same flag with the default order, Cap them first. `new_customers` shows a fixed state: "Filled 2 blanks with 36." with Undo.
- Preview table (6 rows, smaller type sub-labels) with "Show all 37 rows".
- **Tell us about this data** (Optional): hint, textarea with typed and chip-inserted lines, and Quick add chips ("Each row is a period" and "Values grow over time" pressed, plus More). Then the **We'll use this:** echo (4 items, each with a remove ×), the privacy line and "How is this used?".
- **Data preparation**, expanded: summary line; segmented radios for blank cells and unusual values; Time column and Each row covers selects; growth (Auto, with "We see growth of about 1.2% per month."); seasonal (Auto); and Reset preparation.

#### ModelQuality: "Proposed model with quality, checks and fits" (1440×1100, x=1520)
- **Proposal card**: "Profit projection — 12 months of revenue minus expenses", the explanation, a **"From your notes:"** line, facts, assumptions and actions. "Looks right" links to HowInputsBehave.
- **Model quality**: grade **B**, "Usable — check the notes below", and a help button. Three reasons, worst first ("! revenue and expenses move together — kept linked", "✓ 36 months of history…", "✓ Shapes fit your data well"). The validation line: "Tested on your last 6 months: … caught 5 of 6 …".
- **Checks**: one **Worth fixing** (revenue spike, with "Leave them out" recommended and "Keep them"), one **Good to know** (revenue and expenses linked, with "Keep them linked" on and "Treat as independent"), each dismissable, then "6 checks passed".
- **How we fit each input**, expanded ("2 inputs · all fit well"): Revenue is Lognormal, Good fit, with its why sentence. It has a 120×32 sparkline (data bars plus the fitted curve in `#0B87B5`) and "Also considered", expanded with Normal and Historical, both Fair fit, each with "Use this shape". Expenses is Normal, Good fit, around $196,000.

#### HowInputsBehave: "Controls with How inputs behave" (1440×1100, x=3040)
Sales pipeline sample.
- **Sidebar**: "Your target" and "Uncertain inputs" collapsed, then **How inputs behave** expanded (summary "Linked: moderately · Limited data: accounted for"). It contains Inputs move together (Linked selected), the How strongly slider (Moderately, 0.5, Slightly/Moderately/Strongly scale), Group that moves together = `stage`, and Account for limited data on ("With only 24 values…"). Then More options and the cyan Run simulation CTA.
- **Results**: 37% chance of more than $400k, $352k, $118k and $724k. A 40-bin histogram with the target line. Six driver bars (Wayne Enterprises +0.46 down to Blue Sun logistics +0.27). Plain English.
- **Right panel, "Same group · Monthly financials"**: the time-series state of the same group. It shows Auto linking with the readout "Auto — moderately (revenue and expenses)", limited data off (36 values), and the growth (Auto, "about 1.2% per month") and seasonal mirrors, each marked "Same setting as in Data preparation."

#### DataContextPhone: "Data step on a phone" (390×844, x=4560)
- Compact top bar (signature 28px) with the stepper below it, file card, health line with Fix all, then **columns as cards**. Each card has the column name, a Use switch, the plain type with sample values, Use as and Unit selects side by side (44px), and its flag with full-height 44px fix buttons. The revenue card is flagged and the new_customers card is fixed with Undo. The month and expenses cards follow the same pattern below the fold.

## How to revise

Use the `claude-design-mockup` skill in `.claude/skills/claude-design-mockup/SKILL.md`. It is owned by the **ui-designer** agent.

1. Open the existing canvas linked above. Read it with the Artifact tool and revise it in place, so the link stays the same. Start a new canvas from the Design type only for a new flow.
2. Follow the Design type's instructions: `project/canvas.json` first, then one `.dc.html` artboard per screen. Desktop artboards are 1440 wide, with 390×844 phone frames for responsive checks. Link the screens with `<a href="Other.dc.html">`.
3. Use the token values from `src/styles/tokens.css` verbatim, so engineering can map every inline value to a token and a class. Brand rules are in `.claude/skills/glass-design-system/SKILL.md`.
4. Get sign-off, then copy the artboard sources into `docs/design/mockups/` and update the artboard list above.
5. If the change needs new values, update `tokens.css`, `app.css` and `design-system.md` together. That includes re-running the contrast check for any new text colour against the worst case (white .50 over the lavender glow peak).
