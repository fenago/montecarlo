---
name: question-to-model
description: Turn a natural-language question plus column profiles into a ModelSpec deterministically (no LLM). Use for the offline/heuristic proposer and as the Claude fallback.
---

# Question → model (heuristic, `src/engine/propose.ts`)
1. Parse the question: target number (`$400,000`, `400k`, `1.2m`, `120 days`), direction ("more than/exceed/above/at least" → above; "less than/within/under/below/stockout/run out" → below), horizon ("next 12 months", "6 weeks"), mentioned columns (fuzzy token match against names).
2. Pick a template (see `model-templates`) by role hints, in this order: probability+amount → pipeline; low/mode/high triple → three-point; demand+lead time → stockout; period column + numeric → period projection (expression from intent words: profit/margin → revenue − cost; else the mentioned column); single amount column → uncertain roll-up; fallback single metric.
3. Fill parameters with defaults from `distribution-fitting`; set target/direction/horizon from step 1.
4. Write the explanation (≤ 80 words) naming columns, and 2–4 assumptions.
5. Return `{ spec, confidence: "high"|"medium"|"low", alternatives: string[] }`.
