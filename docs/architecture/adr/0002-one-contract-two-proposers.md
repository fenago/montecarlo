# 0002. One ModelSpec contract, two proposers
Date: 2026-11-29 · Status: Accepted
## Context
Proposals must work offline and without an API key, but Claude handles messy data and questions better.
## Decision
A heuristic proposer and a Claude proposer both emit `ModelSpec`. Claude returns only judgement calls (template, columns, expression, wording); the function builds the spec with the shared builders and runs `validateSpec`. The client falls back to the heuristic on any failure and says so.
## Consequences
The engine never sees unvalidated LLM output; one test suite covers both paths' builders.
## Alternatives
Letting Claude write the full spec — more flexible, harder to validate; letting Claude write code — unsafe.
