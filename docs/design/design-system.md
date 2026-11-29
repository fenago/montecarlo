# Monte Carlo Studio design system

Glass UI that takes its principles from Apple's Human Interface Guidelines: **clarity** (content and numbers first), **deference** (the glass gets out of the way of the data) and **depth** (elevation tells you what matters most). It does not copy any proprietary Apple UI, icon or asset.

**Brand: DrLee.ai, light theme by default** (2026-11-29, Dr. Lee). Colours come from the DrLee.ai design system (https://claude.ai/artifact/8rCw8VdKaUT6kbkzLPR6Gm), which borrows them from behmn on purpose: void ink, **cyan for building/AI, numbers and CTAs**, **human pink for the learner**, and indigo as the accent *text* on light grounds. The font is Mona Sans only. The logo is the DrLee.ai signature (`/brand/drleeai-signature-void.svg` on light). It is never redrawn or retyped, and the name is always written "DrLee.ai". behmn's own wordmark is never used. Dark mode is the brand's native look: a void ground, night glass and cyan accents.

- Tokens: [`src/styles/tokens.css`](../../src/styles/tokens.css). Every value lives here as a CSS custom property.
- Components: [`src/styles/app.css`](../../src/styles/app.css). Plain CSS, BEM-style class names, no preprocessor.
- Mockups: [`docs/design/mockups/`](./mockups/) and the Claude Design canvas linked from [`README.md`](./README.md).

Import order: `import "./styles/tokens.css"; import "./styles/app.css";`. You build screens from class names alone. Don't use inline colors, sizes or shadows. The only inline styles are the data-driven custom properties listed under each component (`--fill`, `--value`, `--w`, `--h`).

---

## 1. Tokens

### Color (light / dark)

| Token | Light (default) | Dark (brand native) | Use |
|---|---|---|---|
| `--color-backdrop` | `#F6F8FB` | void `#0D1117` | page field behind the aurora |
| `--blob-1/2/3` | cyan `#61D8FE` .35 / lavender `#7360A8` .22 / human `#FF5CAD` .14 | cyan .12 / lavender .28 / magenta `#E8458B` .15 | aurora glows, blur 140px |
| `--color-ink` | void `#0D1117` | text `#E6EDF3` | primary text |
| `--color-ink-2` | `#2B323C` | text-2 `#C3CBD4` | long-form body on glass |
| `--color-secondary` | `#4A5260` | text-2 `#C3CBD4` | captions, hints, labels |
| `--color-tertiary` | `#59616E` | text-3 `#9FA8B3` | table type sub-labels |
| `--color-accent` | cyan-strong `#0B87B5` | cyan `#61D8FE` | **non-text only**: slider fill, progress, dropzone border |
| `--color-accent-strong` (+ `-hover`) | cyan `#61D8FE` (`#3FC6F5`) | cyan (`#A5E9FF`) | **primary CTA fill**, always with `--color-on-accent` |
| `--color-on-accent` | deep `#04121B` | deep `#04121B` | text on cyan (11.5:1) |
| `--color-accent-text` | indigo `#544AE9` | cyan `#61D8FE` | links, values, metric highlight. Cyan is never text on light. |
| `--color-accent-text-strong` | `#4339D0` | cyan-2 `#A5E9FF` | accent text on accent tints (chip, stepper, info badge) |
| `--color-accent-tint` / `-border` | `rgba(84,74,233,.10)` / `.35` | `rgba(97,216,254,.14)` / `.40` | active chip, current step |
| `--color-indigo` / `--color-indigo-text` | `#544AE9` / `#544AE9` | indigo-2 `#7D75F2` / cyan-2 `#A5E9FF` | tornado bars / eyebrow (indigo is never text on dark) |
| `--color-human` / `--color-human-text` | `#E0388F` / `#B81F66` | `#FF5CAD` / `#FF74BC` | learner highlights, sparkle, negative tornado bars |
| `--color-success-text` + `--color-success-tint` | `#1A6B2E` on `rgba(48,209,88,.16)` | `#5FD37A` | badge, file-card icon |
| `--color-warning-text` + `-tint` | `#8A5100` on `rgba(255,159,10,.16)` | `#FFB648` | warning badge, note |
| `--color-danger-text` + `-tint` | `#B3241A` on `rgba(255,69,58,.10)` | `#FF7A70` | errors |
| `--color-inverse-bg` / `-fg` | void `#0D1117` / `#FFF` | `#E6EDF3` / `#0D1117` | dark buttons, done steps, active segment |
| `--color-focus` | `#544AE9` | `#61D8FE` | focus ring |
| `--color-switch-on` / `-off` | `#0B87B5` / `#7C7C82` | `#61D8FE` / `#7C7C85` | switch track |
| `--color-chart-neutral` / `-hit` / `-hit-stroke` | `#D3D9E2` / `#61D8FE` / `#0B87B5` | `#3A4352` / `#61D8FE` / `#A5E9FF` | histogram bars (hit bars get a 1.5px stroke) |
| `--color-chart-target` | void `#0D1117` | `#E6EDF3` | target line |
| `--color-tornado-pos` / `-neg` | indigo `#544AE9` / human `#E0388F` (striped) | `#7D75F2` / `#FF5CAD` | sensitivity bars |
| `--color-chart-series-3` | mint `#A3E7E6` | mint | third data series only |
| `--color-divider` | `rgba(13,17,23,.14)` | `rgba(240,246,252,.20)` | logo, divider, "Monte Carlo Studio" |

**Light-theme translation of the brand** (the brand ships dark-only, so these were derived and checked here):

| Brand token | Light use | Why |
|---|---|---|
| text-2 `#C3CBD4` / text-3 `#9FA8B3` | replaced by `#2B323C` / `#4A5260` / `#59616E` (cool greys from void) | the brand greys are dark-ground values (about 1.6:1 on white) |
| cyan `#61D8FE` | CTA fill, chart hit fill, logo and glow only, never text | 1.4:1 on the light ground |
| cyan-strong `#0B87B5` (new) | slider, progress, switch, hit-bar stroke, fitted-curve line | 3.38:1 vs e1, which meets the 3:1 rule for non-text |
| indigo `#544AE9` | accent text, eyebrows, focus | 4.92:1 worst case |
| indigo `#4339D0` (new) | text on indigo tints | `#544AE9` drops to 4.30:1 on its own tint |
| human `#FF5CAD` | aurora glow, sparkle. Marks use `#E0388F`, text uses `#B81F66` | `#FF5CAD` is 2.66:1 vs a card |
| magenta `#E8458B` | aurora glow only (≤ 8% light, 15% dark) | brand rule: never text |

### Glass and elevation

Higher elevation means a more opaque surface and a larger shadow. The proposal card is the most elevated surface on the Main screen.

| Level | Background | Border | Shadow | Used by |
|---|---|---|---|---|
| e1 | `--glass-bg-e1` `rgba(255,255,255,.55)` | `rgba(255,255,255,.70)` | `--shadow-e1` `0 12px 40px rgba(13,17,23,.10)` | `.panel`, `.controls`, `.glass` |
| raised | `--glass-bg-raised` `.58` | `.70` | topbar: `0 8px 32px rgba(13,17,23,.08)` | `.topbar`, `.chart` |
| e2 | `--glass-bg-e2` `.62` | `.80` | `--shadow-e2` `0 16px 48px rgba(13,17,23,.14)` | `.proposal`, `.metric`, `.card--glass` (no shadow) |
| e3 | `--glass-bg-e3` `.82` | `.90` | `--shadow-e3` `0 24px 64px rgba(13,17,23,.18)` | `.note--toast`, popovers |
| inset | `--surface-inset` `.78` / `--surface-inset-strong` `.80` | hairline `rgba(13,17,23,.06)` | none | `.card`, `.control`, `.file-card`, `.fact`, `.table-wrap` |

Filter: `--glass-filter: blur(30px) saturate(180%)`. Small surfaces (topbar, metric tiles) use `--glass-filter-sm`, which is 24px. Dark glass is night `rgba(22,27,34,.55)` (e1) and night-2 `rgba(28,35,48,.62)` (e2), with brand hairlines `rgba(240,246,252,.08–.14)`.

**Fallbacks.** With `@media (prefers-reduced-transparency: reduce)`, or when `backdrop-filter` is unsupported (`@supports not (...)`), the glass tokens switch to solid surfaces: light `rgba(255,255,255,.92)` to `#FFF`, dark night `#161B22` to night-2 `#1C2330` and `#232B3A`. `--glass-filter` becomes `none`. Under reduced transparency the aurora also drops to 35% opacity. Components need no changes because they read only the tokens.

### Radius

| Token | px | Use |
|---|---|---|
Brand radii are 10 chips, 14 cards, 18 media and 28 panels.

| Token | px | Use |
|---|---|---|
| `--radius-xs` | 6 | chart bars, skeleton text |
| `--radius-sm` | 10 | chips, segmented options |
| `--radius-input` | 10 | inputs, selects, icon wells |
| `--radius-md` | 14 | textarea, fact tiles, notes, `.btn--lg` |
| `--radius-lg` | 18 | topbar, control cards, table |
| `--radius-card` | 14 | cards, file card, dropzone |
| `--radius-tile` | 18 | metric tiles, result cards |
| `--radius-panel` | 28 | panels, proposal, chart |
| `--radius-pill` | 999 | buttons, badges, stepper |

### Type scale

Font: **Mona Sans** (variable 200–900), self-hosted from `/fonts/mona-sans-latin-standard-normal.woff2` and `/fonts/mona-sans-latin-ext-standard-normal.woff2` via `@font-face` in `tokens.css`. The stack is `"Mona Sans", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif`, so the system font shows while Mona Sans loads (`font-display: swap`). Display text uses weights 640–700 with tight tracking (−0.045em at 28px). Every number in metrics, tables, control values, axes and progress uses `font-variant-numeric: tabular-nums`.

| Token | Size / weight / tracking | Use |
|---|---|---|
| `--text-metric` | 40 / 690 / -0.04em, line-height 1.1 | metric values |
| `--text-display` | 28 / 680 / -0.045em | panel titles, question label |
| `--text-title-lg` | 24 / 680 / -0.035em | proposal title |
| `--text-title-md` | 22 / 680 / -0.035em | controls title |
| `--text-title` | 20 / 680 / -0.03em | chart titles |
| `--text-headline` | 17 / 600 | brand, textarea, Run button |
| `--text-body` | 15 / 400-500, line-height 1.55 | body, buttons |
| `--text-callout` | 14 / 600 for labels | control labels, lists, notes |
| `--text-caption` | 13 / 500 | captions, chips, table |
| `--text-footnote` | 12 | eyebrow, badges, axis ticks, hints |
| `--text-micro` | 11 / 500 | table type sub-labels |

### Spacing

`--space-1` 4 · `--space-2` 8 · `--space-3` 12 · `--space-4` 16 · `--space-5` 20 · `--space-6` 24 · `--space-7` 28 · `--space-8` 40.

The mockup used a few values that are off this scale. They are snapped to the nearest step: 6 to 8, 10 to 12, 14 to 12 or 16, 18 to 16 or 20. The topbar's 18px radius and the stepper pill's 6×14 padding are kept as they are.

### Motion

`--ease-out: cubic-bezier(.2,.8,.2,1)`. Durations are `--duration-fast` 200ms, `--duration` 250ms and `--duration-slow` 300ms. Pressing a button scales it to `--press-scale` (.98). Under `prefers-reduced-motion: reduce` the durations become 0ms, the press scale becomes 1, the skeleton shimmer and indeterminate progress stop, and toasts appear without animating.

### Sizing

`--touch-min` 44 · `--control-h` 44 · `--control-h-sm` 36 · `--control-h-xs` 32 · `--control-h-lg` 52 · `--sidebar-w` 400 · `--content-max` 1440. The layout drops to one column below **960px**.

---

## 2. Components

### App shell + backdrop

```html
<div class="backdrop" aria-hidden="true">
  <div class="backdrop__blob"></div><div class="backdrop__blob"></div><div class="backdrop__blob"></div>
</div>
<div class="app"> … topbar, layout … </div>
```
Blobs are positioned by `:nth-child`. The `--blue`, `--lavender` and `--mint` modifiers do the same job if you need them explicitly. The backdrop is `position: fixed` behind everything.

### Top bar + stepper

```html
<header class="topbar">
  <a class="topbar__brand" href="/">
    <img class="topbar__logo" src="/brand/drleeai-signature-void.svg" alt="DrLee.ai" width="103" height="32">
    <span class="topbar__divider" aria-hidden="true"></span>
    <span class="topbar__title">Monte Carlo Studio</span></a>
  <nav class="topbar__nav" aria-label="Progress">
    <ol class="stepper">
      <li class="stepper__item stepper__item--done"><span class="stepper__num">1</span> · Data</li>
      <li class="stepper__item stepper__item--done">2 · Question</li>
      <li class="stepper__item" aria-current="step">3 · Model</li>
      <li class="stepper__item">4 · Simulate</li>
    </ol>
  </nav>
  <div class="topbar__actions"><button class="btn btn--secondary btn--sm">Start over</button></div>
</header>
```
- Logo: the DrLee.ai signature file only (770×240, shown 32px tall), never redrawn, retyped or recoloured by hand. Clear space is the badge height. In dark mode, use `<picture><source media="(prefers-color-scheme: dark)" srcset="/brand/drleeai-signature-cyan.svg">…</picture>` with `data-variant="dark"` on the img once the cyan file is in `public/brand/`. Until then, CSS inverts the void file.
- Step states: done uses `--done` or `data-state="done"`, current uses `aria-current="step"`, and upcoming needs no class.
- Navigable steps: wrap the label in `<button class="stepper__link">` or `<a class="stepper__link">`. The pill becomes a 44px hit target.
- Below 960px the stepper moves onto its own row and scrolls horizontally.

### Layout

```html
<main class="layout">                <!-- Main: 2 equal columns -->
  <section class="panel">…</section>
  <div class="layout__col"> <section class="panel">…</section> <article class="proposal">…</article> </div>
</main>
<main class="layout layout--sidebar"> <!-- Simulate: 400px + fluid -->
  <aside class="controls">…</aside>
  <section class="results">…</section>
</main>
```
`.layout--stretch` makes the columns equal height. Between 960px and 1200px the sidebar narrows to 320–360px.

### Glass, panel, card

```html
<div class="glass glass--e2">…</div>              <!-- generic surface -->
<section class="panel" aria-labelledby="data-h">
  <div class="panel__head"><h2 class="panel__title" id="data-h">Your data</h2>
    <p class="panel__subtitle">CSV, Excel or JSON. Everything stays in your browser.</p></div>
  …
  <div class="panel__footer">…</div>
</section>
<div class="card"><h3 class="card__title">In plain English</h3><p class="card__text">…</p></div>
<div class="card card--glass">…</div>             <!-- floating e2 glass card (result cards) -->
```
`.panel`, `.controls`, `.proposal`, `.chart`, `.metric` and `.topbar` are glass on their own. Adding `.glass--e1`, `.glass--e2` or `.glass--e3` changes the elevation.

### Buttons

```html
<button class="btn btn--primary">Propose a model</button>
<button class="btn btn--secondary">Rephrase question</button>
<button class="btn btn--dark">Looks right — build controls</button>
<button class="btn btn--ghost">Cancel</button>
<button class="btn btn--quiet btn--sm">Replace</button>
<button class="btn btn--primary btn--lg btn--block">Run simulation</button>
<button class="btn btn--ghost btn--icon" aria-label="Close"><svg aria-hidden="true">…</svg></button>
```
Sizes: default 44px. `--sm` is 36px to look at, but its hit area is extended to 44px, and it is a full 44px on coarse pointers. `--lg` is 52px. Disabled state: use `disabled` or `aria-disabled="true"`. Icons are inline stroke SVGs sized to 1.1em. No emoji.

### Chips (sample datasets)

```html
<div class="chips" role="group" aria-label="Sample datasets">
  <span class="chips__label">Or try a sample:</span>
  <button class="chip" aria-pressed="true">Sales pipeline</button>
  <button class="chip" aria-pressed="false">Project estimates</button>
</div>
```
The active state comes from `.chip--active`, `aria-pressed="true"` or `aria-checked="true"`.

### Badges

```html
<span class="badge badge--success">High fit</span>
<span class="badge badge--warning">Medium fit</span>
<span class="badge badge--neutral">Low fit</span>
```
`badge--danger` and `badge--info` are also available.

### Fields: input, select, textarea

```html
<div class="field">
  <label class="field__label field__label--display" for="q">What do you want to know?</label>
  <textarea class="textarea" id="q" rows="2" aria-describedby="q-hint"></textarea>
  <div class="panel__footer"><span class="field__hint" id="q-hint">Mention a column, a time horizon, or a target number.</span>
    <button class="btn btn--primary">Propose a model</button></div>
</div>
<div class="field"><label class="field__label" for="t">Target to beat</label>
  <input class="input" id="t" inputmode="decimal" value="$400,000"></div>
<select class="input" aria-label="Column">…</select>
<p class="field__error" id="t-err">Enter a number</p>  <!-- pair with aria-invalid="true" -->
```

### Range slider

```html
<input class="range" type="range" id="amt" min="0" max="50" value="10"
       style="--fill: 20%" aria-valuetext="plus or minus 10 percent">
```
Set `--fill` to `(value − min) / (max − min) × 100%` on every input event. WebKit and Blink paint the fill from it, and Firefox uses `::-moz-range-progress`. The element is 44px tall, with a 6px track and a 22px thumb. The focus ring is drawn on the thumb.

### Segmented control

```html
<div class="segmented" role="radiogroup" aria-label="Distribution">
  <button class="segmented__option" role="radio" aria-checked="true">Normal</button>
  <button class="segmented__option" role="radio" aria-checked="false">Triangular</button>
  <button class="segmented__option" role="radio" aria-checked="false">Lognormal</button>
</div>
```
The selected state comes from `aria-checked`, `aria-pressed`, `aria-selected` or `.is-active`. The radio-input variant also works: `<label class="segmented__option"><input type="radio" class="visually-hidden" name="d"> Normal</label>`. With the button variant, script arrow-key roving between options.

### Switch

```html
<button class="switch" role="switch" aria-checked="false">
  <span class="switch__track" aria-hidden="true"><span class="switch__thumb"></span></span>
  <span class="switch__label">Use Claude</span>
</button>
```
The track is 40×24 and the button is at least 44px tall. When on, the track is `--color-accent-strong`.

### Dropzone, file card, table

```html
<label class="dropzone" data-active="false">   <!-- add .dropzone--active while dragging -->
  <span class="dropzone__icon"><svg aria-hidden="true">…</svg></span>
  <span class="dropzone__title">Drop a file or browse</span>
  <span class="dropzone__hint">CSV, XLSX or JSON, up to 10 MB</span>
  <input class="visually-hidden" type="file" accept=".csv,.xlsx,.json">
</label>

<div class="file-card">
  <span class="file-card__icon"><svg aria-hidden="true">…check…</svg></span>
  <div class="file-card__body"><span class="file-card__name">sales_pipeline.csv</span>
    <span class="file-card__meta">24 rows · 5 columns · 2 numeric, 1 probability, 2 text</span></div>
  <button class="btn btn--quiet btn--sm">Replace</button>
</div>

<div class="table-wrap" role="region" aria-label="Data preview" tabindex="0" style="--table-max-h: 360px">
  <table class="table">
    <thead><tr><th scope="col">deal <span class="table__type">text</span></th>
      <th scope="col" class="table__num">amount <span class="table__type">currency</span></th></tr></thead>
    <tbody><tr><td>Northwind renewal</td><td class="table__num">$84,000</td></tr></tbody>
  </table>
</div>
```
The table scrolls horizontally and never squeezes columns, because it has `min-width: max-content`. The header row is sticky. `tabindex="0"` on the wrapper lets keyboard users scroll it.

### Proposal card

```html
<article class="proposal" aria-labelledby="p-title">
  <div class="proposal__head"><span class="eyebrow">Proposed model</span><span class="badge badge--success">High fit</span></div>
  <h3 class="proposal__title" id="p-title">Weighted pipeline — each deal closes or it doesn’t</h3>
  <p class="proposal__text">In every trial, each of your 24 deals wins with its own <b>win_probability</b>…</p>
  <dl class="facts">
    <div class="fact"><dt class="fact__label">Output</dt><dd class="fact__value">Total closed $</dd></div>
    <div class="fact"><dt class="fact__label">Uncertain inputs</dt><dd class="fact__value">2 per deal</dd></div>
    <div class="fact"><dt class="fact__label">Answers</dt><dd class="fact__value">P(total &gt; $400k)</dd></div>
  </dl>
  <div class="assumptions"><h4 class="assumptions__title">Assumptions you can change next</h4>
    <ul class="assumptions__list"><li>Deals are independent of each other</li></ul></div>
  <div class="proposal__actions"><button class="btn btn--secondary">Rephrase question</button>
    <button class="btn btn--dark">Looks right — build controls</button></div>
</article>
```

### Controls sidebar

```html
<aside class="controls" aria-labelledby="c-h">
  <h2 class="controls__title" id="c-h">Assumptions</h2>
  <div class="control">
    <div class="control__head"><label class="control__label" for="amt">Deal size variability</label>
      <output class="control__value" for="amt">±10%</output></div>
    <input class="range" type="range" id="amt" …>
    <div class="segmented" role="radiogroup" aria-label="Distribution">…</div>
    <span class="control__hint">Scale every deal’s chance up or down.</span>
  </div>
  <details class="disclosure">
    <summary class="disclosure__summary">More options</summary>
    <div class="disclosure__body"> …more .control… </div>
  </details>
  <div class="run-bar">
    <button class="btn btn--primary btn--lg btn--block">Run simulation</button>
    <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="42" aria-label="Simulation progress">
      <span class="progress__bar" style="--value: 42%"></span></div>
    <div class="progress__meta" aria-live="polite"><span>4,200 of 10,000 trials</span><span>42%</span></div>
  </div>
</aside>
```
`.control` also works as a `<fieldset>`. In that case use a `<legend class="control__label">`. `.progress--indeterminate` animates the bar until a value is known.

### Results: metrics, histogram, tornado, plain English

```html
<section class="results" aria-label="Results">
  <dl class="metrics" aria-live="polite">
    <div class="metric metric--accent"><dt class="metric__label">Chance of beating $400k</dt><dd class="metric__value">38%</dd></div>
    <div class="metric"><dt class="metric__label">Most likely (median)</dt><dd class="metric__value">$372k</dd></div>
    <div class="metric"><dt class="metric__label">Downside (P5)</dt><dd class="metric__value">$241k</dd></div>
    <div class="metric"><dt class="metric__label">Upside (P95)</dt><dd class="metric__value">$508k</dd></div>
  </dl>

  <section class="chart" aria-labelledby="h-title">
    <div class="chart__head"><h2 class="chart__title" id="h-title">Distribution of total closed</h2>
      <span class="chart__meta">10,000 trials · seed 42</span></div>
    <div class="chart__body">
      <svg class="histogram" viewBox="0 0 800 280" preserveAspectRatio="none" role="img"
           aria-label="Histogram: outcomes cluster around $372k; 38% of trials beat the $400k target">
        <path class="hist-bar" d="…rounded-top path…"/>
        <path class="hist-bar hist-bar--hit" d="…"/>
        <line class="target-line" x1="520" x2="520" y1="0" y2="250"/>
        <text class="target-label" x="526" y="12">$400k target</text>
        <g class="axis"><line x1="0" x2="800" y1="250" y2="250"/><text class="axis__tick" x="0" y="270">$180k</text></g>
      </svg>
    </div>
  </section>

  <div class="results__row">
    <div class="card card--glass"><h3 class="card__title">What drives the result</h3>
      <ul class="tornado">
        <li class="tornado__row"><span class="tornado__label">Litware platform</span>
          <span class="tornado__track"><span class="tornado__bar tornado__bar--pos" style="--value: .62"></span></span>
          <span class="tornado__value">+0.62</span></li>
        <li class="tornado__row"><span class="tornado__label">Discount rate</span>
          <span class="tornado__track"><span class="tornado__bar tornado__bar--neg" style="--value: .21"></span></span>
          <span class="tornado__value">−0.21</span></li>
      </ul></div>
    <div class="card card--glass"><h3 class="card__title">In plain English</h3>
      <p class="card__text">You have roughly a 2-in-5 chance…</p>
      <button class="btn btn--secondary btn--sm">Download results CSV</button></div>
  </div>
</section>
```
- `.results` is a size container. Below 640px of container width the metrics go 2×2, and below 300px they go to one column. `.results__row` stacks below 640px.
- Histogram: render the SVG in real pixel coordinates (measure the container width and set `viewBox` to match). Do not use `preserveAspectRatio="none"`, because it stretches the tick labels. Use 40 bins. Draw rounded-top bars as `<path>`, since CSS cannot round only the top of a `<rect>`. Use a 6px top radius and a 2px base. Bars at or beyond the target get `.hist-bar--hit`. Use 4–5 x-axis ticks with compact currency. Always give the chart `role="img"` and an `aria-label` that states the shape and the answer.
- Tornado: show the top 6 inputs by |ρ|, sorted, with `--value` set to |ρ| (0–1) and the signed value printed. A negative bar has a different hue and lightness, plus a stripe pattern, so color is never the only cue.

### Note / toast

```html
<div class="note note--warning" role="status">
  <svg class="note__icon" aria-hidden="true">…</svg>
  <div class="note__body"><strong class="note__title">3 rows skipped</strong>
    <span class="note__text">They had no amount. You can fix the file and re-upload.</span></div>
  <button class="btn btn--ghost btn--icon btn--sm note__close" aria-label="Dismiss">…</button>
</div>
<div class="toast-region" aria-live="polite"><div class="note note--info note--toast">…</div></div>
```
Variants are `--info`, `--warning` and `--error`. Use `role="alert"` for errors that block the user.

### Skeleton

```html
<div class="stack stack--sm" aria-busy="true" aria-label="Loading proposal">
  <span class="skeleton skeleton--title" aria-hidden="true"></span>
  <span class="skeleton skeleton--text" aria-hidden="true"></span>
  <span class="skeleton skeleton--text" style="--w: 70%" aria-hidden="true"></span>
  <span class="skeleton skeleton--block" style="--h: 96px" aria-hidden="true"></span>
</div>
```
Other variants are `--metric` and `--circle`. The shimmer is turned off under reduced motion.

### Empty state

```html
<div class="empty-state">
  <span class="empty-state__icon"><svg aria-hidden="true">…</svg></span>
  <h3 class="empty-state__title">No results yet</h3>
  <p class="empty-state__text">Adjust the assumptions and press Run simulation.</p>
  <button class="btn btn--primary">Run simulation</button>
</div>
```

### Disclosure ("More options")

```html
<details class="disclosure"><summary class="disclosure__summary">More options</summary>
  <div class="disclosure__body">…</div></details>
```

### Utilities

`.stack` is a column with a 16px gap. Change the gap with `--xs` 4, `--sm` 8, `--md` 12, `--lg` 24 or `--xl` 40, or set `--stack-gap` yourself. `.row` is a centered row with a 12px gap. It has `--sm`, `--lg`, `--wrap`, `--between`, `--end`, `--baseline` and `--start` modifiers. `.spacer` is `flex: 1`. Text helpers are `.tabular`, `.text-secondary`, `.text-accent` and `.truncate`. `.sr-only` and `.visually-hidden` are identical: the element is hidden on screen and still read by assistive tech. `.eyebrow` is the small uppercase indigo label.

---

## 3. Accessibility rules

1. **Text contrast is at least 4.5:1 on glass. Large text (24px bold or more) needs 3:1.** Every text color is checked against the *worst case* behind the glass, which is the darkest blob at full strength. Each ratio uses the glass opacity composited over that blob. The table below lists all of them.
2. **Touch targets are at least 44px.** Default buttons, inputs, sliders, switches and disclosure summaries are 44px tall. Compact controls (`.btn--sm` 36px, `.chip` and `.segmented__option` 32px) extend their hit area to 44px with an invisible `::after`, and become a full 44px under `@media (pointer: coarse)`.
3. **The focus ring is always visible.** It is 2px `--color-focus` with a 2px offset on every interactive element. With indigo `#544AE9` that is 4.92:1 against e1 glass over the lavender glow, and 9.7:1 with cyan in dark mode. Inputs draw the ring flush, sliders draw it on the thumb, switches draw it on the track, and the dropzone draws it on the whole zone.
4. **Semantics.** Use real `<button>` and `<label for>` elements. Sliders carry an `aria-valuetext` with the formatted value. The stepper is an `<ol>` with `aria-current="step"`. The switch is `role="switch"` with `aria-checked`. Charts are `role="img"` with an `aria-label` summary. Run progress and the result headline sit in `aria-live="polite"` regions.
5. **User preferences.** `prefers-color-scheme` switches to the dark tokens. `prefers-reduced-transparency` and missing `backdrop-filter` switch to solid surfaces. `prefers-reduced-motion` removes transitions, the shimmer and the press scale. `forced-colors` adds borders and system colors.
6. **Never use color alone.** Hit bars carry a 1.5px cyan-strong outline (cyan and the neutral grey are close in lightness, at 1.16:1) and are labelled by the target line. Negative tornado bars are striped and signed. Badges carry words.

### Computed contrast ratios (WCAG 2.x relative luminance)

The ratios come from compositing. Each aurora glow is mixed onto the ground at its opacity. The glass white is then mixed on top at the surface's alpha. That gives the effective background, which is tested against the text color. The backdrop under the glass is blurred, so the glow's peak colour is the extreme case. Light ground `#F6F8FB` (L .937). Glow peaks are cyan .35 → `#C2EDFC` (L .790), human .14 → about `#F8DCED`, and lavender at .25 → `#D5D2E6` (L .659). Lavender is the darkest, so it is the **worst case for dark text**. It is computed at .25, above the shipped .22, as a margin.

**Light mode**: worst case is glass white .50 over the lavender peak (L .819). The shipped e1 is .55, so real values are slightly higher.

| Text token | e1 over lavender (worst) | e2 (.62) over lavender | inset (.78) |
|---|---|---|---|
| ink (void) `#0D1117` | 15.66 | 16.40 | 17.50 |
| ink-2 `#2B323C` | 10.70 | 11.20 | 11.95 |
| secondary `#4A5260` | 6.51 | 6.82 | 7.27 |
| tertiary `#59616E` | 5.17 | 5.42 | 5.77 |
| accent-text (indigo) `#544AE9` | 4.92 | 5.16 | 5.50 |
| accent-text-strong `#4339D0` | 6.36 | 6.66 | 7.10 |
| human-text `#B81F66` | 5.08 | 5.32 | 5.67 |
| success `#1A6B2E` | 5.46 | 5.71 | 6.09 |
| warning `#8A5100` | 5.33 | 5.58 | 5.95 |
| danger `#B3241A` | 5.46 | 5.71 | 6.09 |

**Light mode**: tinted components (worst case)

| Pair | Ratio |
|---|---|
| deep `#04121B` on cyan CTA `#61D8FE` | 11.5 (hover `#3FC6F5`: about 9.6) |
| white on void button / done step / active segment `#0D1117` | 18.9 |
| chip active / stepper current `#4339D0` on indigo tint .10 over e1 | 5.55 |
| `#544AE9` on its own tint (why the `-strong` token exists) | 4.30, which fails |
| badge info `#4339D0` on tint over e2 | about 5.8 |
| badge success `#1A6B2E` on tint over e2 | 5.15 |
| badge warning `#8A5100` on tint over e2 | 5.05 |
| badge neutral `#2B323C` on fill over e2 | about 10.5 |
| note error title `#B3241A` on danger tint over e1 | 4.86 |
| segmented idle ink on quiet fill | over 14 |

**Dark mode** (brand native): night glass `rgba(22,27,34,.55)` over the *lightest* dark glow (lavender .28 on void, about `#2A273F`), giving L about .016. The inset adds white .05 on top (L about .022).

| Text token | on glass | on inset |
|---|---|---|
| text `#E6EDF3` | 13.5 | 12.3 |
| text-2 `#C3CBD4` (ink-2, secondary) | 9.76 | 8.9 |
| text-3 `#9FA8B3` (tertiary) | 6.64 | 6.06 |
| cyan `#61D8FE` (accent-text) | 9.71 | 8.86 |
| cyan-2 `#A5E9FF` (accent-text-strong, eyebrow) | 11.9 | 10.9 |
| human `#FF5CAD` / human-text `#FF74BC` | 5.62 / 6.45 | 5.13 / 5.88 |
| success / warning / danger | about 8.2 / 9.3 / 6.2 | about 7.5 / 8.5 / 5.6 |
| deep on cyan CTA | 11.5 | — |
| void on inverse `#E6EDF3` | 15.9 | — |

**Non-text (WCAG 1.4.11, 3:1)**

| Mark | Ratio |
|---|---|
| focus ring indigo `#544AE9` vs e1 worst | 4.92 (dark cyan: 9.7) |
| slider fill / progress cyan-strong `#0B87B5` vs e1 / control card | 3.38 / 3.77 (dark cyan: 9.7) |
| switch on `#0B87B5` / off `#7C7C82` vs control card | 3.77 / 3.83 (off vs e1: 3.43) |
| tornado pos indigo `#544AE9` / neg human `#E0388F` vs card | 5.50 / 3.82 (dark `#7D75F2` / `#FF5CAD`: 3.96 / 5.1) |
| histogram hit outline `#0B87B5` vs chart glass | 3.46. The cyan fill alone is about 1.4, so the outline carries the edge. |
| histogram neutral `#D3D9E2` | about 1.3. This is deliberate: neutral bars are context, and the shape and answer are carried by the hit bars, the target line and the `aria-label`. |
| cyan CTA edge vs glass | about 1.4. The button is identified by its label, and it carries a `rgba(4,18,27,.10)` hairline plus a shadow. |

To re-check a color, composite with `mix(fg, alpha, bg) = fg·α + bg·(1−α)` per channel, then compute the WCAG ratio `(L1 + .05) / (L2 + .05)`.
