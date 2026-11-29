---
name: model-spec-contract
description: The ModelSpec JSON contract shared by the heuristic proposer, Claude and the simulation engine. Use whenever producing, validating or changing a model specification.
---

# ModelSpec contract (source of truth: `src/engine/types.ts`)
Two model kinds:
- **rows** — each row is an uncertain item; per trial, sample every row and aggregate (`sum`).
  Row value = `amount` × Bernoulli(`probability`) and/or Triangular/PERT(`low`,`mode`,`high`) and/or Normal(value, ±cv).
- **variables** — each input is a random variable fitted from a column; per trial run `horizon` periods, evaluate `expression` each period, aggregate (`sum` | `mean` | `last` | `compound`).

Every spec has: `title`, `explanation` (≤80 words, plain English), `assumptions[]`, `output {label, unit}`, `target? {value, direction: "above"|"below"}`, `trials`, `seed`, `parameters[]` (the knobs: id, label, kind slider|number|select|toggle, min/max/step, default, help).
Rules: column names must exist in the profile; expression uses only declared variable ids, numbers, `+ - * / ( )`, `min`, `max`, `abs`; validate with `validateSpec()` before use. Contract changes go through the architect and bump `SPEC_VERSION`.
