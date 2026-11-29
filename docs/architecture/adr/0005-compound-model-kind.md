# 0005. A "compound" model kind for lead-time demand
Date: 2026-11-29   Status: Accepted

## Context
v1 models lead-time demand as the variables expression `demand * lead_time`: one daily draw multiplied by L. That makes daily noise fully correlated across the lead time. On the sample it overstates the sd 394 vs 163, P(> 1,200) 16.9% vs 9.2%, and the 95% safety stock by about 350–410 units (audit LT-1, Critical). The correct quantity is the random sum X = Σ_{d=1}^{L} D_d, where D_d is iid, a block of consecutive days, or AR(1) (§6). The expression language evaluates one formula per period with a fixed horizon. It cannot express "sum a random number of draws", and it cannot carry service-level outputs.

## Decision
Add `CompoundModel` (`kind: "compound"`) to the contract and use it for template `lead-time-demand`. Its fields:
- `demand: VariableInput` and `leadTime: VariableInput`. These reuse the existing distribution editors and fit reports.
- `timeColumn`, `dailyMethod: "iid" | "block" | "ar1"`, `reviewPeriod`, `orderQuantity`, `serviceTarget` (default 0.95), `paramUncertainty`, and an optional `dependence`.

The stock is `target.value`. The result gains `serviceMetrics`: cycle service level, expected units short, fill rate, reorder point with a CI, safety stock, and the textbook z·σ comparison. `migrateSpec` converts a v1 `a * b` lead-time spec into this kind with `dailyMethod: "iid"` and `leadTime.round: true`. Until the wave-2 contract flip, the kind lives in `ModelDefV2`.

## Consequences
- Good: the right variance by construction (KAT-6a–d). The UI answers "how much should I hold?" as well as "will this cover it?". There is no special case inside the expression evaluator.
- Bad: `simulate`, `validateSpec`, `defaultParameters`, the critic and the UI each need a third branch where they used to assume "not rows ⇒ variables". The contract flip is coordinated to add those branches in one step.

## Alternatives
- **Expression extension** (`sum(demand, lead_time)`). Rejected: it makes the expression language stateful, and every other template would pay for that generality.
- **A variables model with horizon = max L and masking.** Rejected: it wastes draws, the trial horizon would be random, and it is hard to explain.
- **Keep the product and widen the docs.** Rejected: the product is wrong, not merely conservative.
