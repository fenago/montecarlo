---
name: monte-carlo-simulation
description: Implement and run the Monte Carlo engine — seeded RNG, samplers, trial loop, summary statistics. Use when writing or debugging simulation code.
---

# Monte Carlo engine
- RNG: mulberry32(seed); normals via Box–Muller (cache the spare); gamma/beta for PERT via Marsaglia–Tsang.
- PERT(a,m,b,λ=4): α = 1 + λ(m−a)/(b−a), β = 1 + λ(b−m)/(b−a); x = a + Beta(α,β)(b−a).
- Triangular via inverse CDF. Lognormal = exp(N(μ,σ)). Bernoulli(p) = u < p.
- Trial loop writes into a `Float64Array(trials)`; record each input's per-trial draw (or row contribution) in parallel arrays for sensitivity (cap stored inputs at 12).
- Summary: mean, sd, min, max, percentiles (sort a copy), P(target), SE = sd/√n, histogram (40 bins between p0.5 and p99.5, overflow clamped).
- Default 10,000 trials (≈ ±1% on probabilities); allow 1,000–100,000. Post progress every 5%.
