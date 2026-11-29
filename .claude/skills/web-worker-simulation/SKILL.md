---
name: web-worker-simulation
description: Run simulations in a Web Worker with progress and cancellation, using Vite's worker import. Use when wiring the Run button.
---

# Worker wiring
- `src/engine/worker.ts`: `self.onmessage = ({data: {spec, dataset}}) => { const r = simulate(spec, dataset, p => postMessage({type:'progress', p})); postMessage({type:'done', result: r}) }`.
- Client: `new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' })`; one worker per run; `terminate()` to cancel.
- Transfer large `Float64Array` buffers (`postMessage(msg, [buf])`).
- Fallback to main thread if `Worker` is undefined (tests/SSR).
