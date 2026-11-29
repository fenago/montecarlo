---
name: vitest-testing
description: Write fast unit and statistical tests with Vitest for engine, data and proposer code. Use for any new pure function.
---

# Vitest
- Files `*.test.ts` beside the code; `npm test` runs `vitest run`.
- Statistical assertions: fixed seed, 50k draws, `expect(Math.abs(mean - μ)).toBeLessThan(tol)` with tol ≈ 4·σ/√n.
- Proposer tests: each sample dataset + its question → expected template and target.
- Parser tests: currency, parentheses negatives, percents, duplicate headers, empty rows.
