---
name: game-outcome-simulation
description: Turn team ratings into a game-outcome distribution — margin and total as (bivariate) normals, win probability, spread and over/under cover and push probabilities, with a seeded Monte Carlo cross-check. Use when predicting a single game or simulating a season/bracket from ratings.
---

# Game outcome simulation

Inputs: ratings from `team-strength-ratings` (r, or o/d), HFA, out-of-sample σ, and optionally Cov(r).

## 1. Margin (team A's points minus team B's)
```
site_A = +1 (A at home), −1 (A away), 0 (neutral)
μ_M   = a·(r_A − r_B + HFA·site_A)      # a = 1 unless margins were capped/log-scaled
σ_M²  = σ_ε² + a²·Var(r_A − r_B)        # residual + rating uncertainty
M ~ Normal(μ_M, σ_M)
```
- Estimate σ_ε from **out-of-sample** (walk-forward) residuals. In-sample residuals are too small: if you must use them, inflate by √(N/(N − p_eff)). CFB typically lands at **σ ≈ 13–17 pts**. A value outside 11–19 points to a bug.
- Var(r_A − r_B) comes from σ²A⁻¹. It matters most in weeks 1–4.

## 2. Win probability
P(A wins) = Φ(μ_M / σ_M).
College football has overtime, so ties are impossible. With a continuous normal, P(M = 0) = 0. If you discretise the margin to integers, give M = 0 half to each side as a coin flip (it stands in for OT):
P(win) = P(M ≥ 0.5) + ½·P(−0.5 < M < 0.5), which is still ≈ Φ(μ/σ).

## 3. Spread (cover / push)
Sportsbook convention: A −L means A is favoured by L and covers iff M > L. A +L covers iff M > −L.
- Half-point line: P(cover) = 1 − Φ((L − μ)/σ), and there is no push.
- Integer line with continuity correction:
  P(cover) = 1 − Φ((L + 0.5 − μ)/σ), P(push) = Φ((L + 0.5 − μ)/σ) − Φ((L − 0.5 − μ)/σ), P(lose) = Φ((L − 0.5 − μ)/σ).
- Keep the sign convention in one helper and test it both ways: favourite −7 and underdog +7 must sum with push to 1.

## 4. Total (over/under)
From the offense/defense model: μ_T = 2μ + o_A − d_B + o_B − d_A (+0 for HFA, since it shifts margin, not total).
T ~ Normal(μ_T, σ_T), with σ_T estimated from out-of-sample total residuals. It is usually somewhat larger than σ_M. Measure it, don't assume it.
P(over L) = 1 − Φ((L + 0.5·[L integer] − μ_T)/σ_T), with push handled as in §3.

**Correlation.** If the two team scores have residual SDs σ_a, σ_b and correlation c:
Var(M) = σ_a² + σ_b² − 2cσ_aσ_b, Var(T) = σ_a² + σ_b² + 2cσ_aσ_b, Cov(M, T) = σ_a² − σ_b².
Estimate ρ = corr(M − μ_M, T − μ_T) empirically from residuals. It is usually small, but it matters for joint events ("A wins and the over hits"). Simulate the joint distribution with:
```
z1, z2 ~ N(0,1);  M = μ_M + σ_M z1;  T = μ_T + σ_T (ρ z1 + √(1−ρ²) z2)
score_A = (T + M)/2,  score_B = (T − M)/2      # clip at 0 and report how often clipping happened
```

## 5. Discreteness and key numbers (known limit)
Real margins are integers and pile up on 3 and 7 (and 10, 14, 17, 21). That effect is weaker in CFB than the NFL, but real. A normal misprices cover probability when a line sits on or next to a key number. Options, from cheapest up:
1. Accept the error and disclose it.
2. Use the empirical distribution of out-of-sample standardised residuals ((M − μ)/σ, bootstrapped) instead of Φ.
3. Discretise the normal to integers, then reweight mass at the key numbers using historical frequencies.
Never use option 3 without backtesting cover calibration.

## 6. Monte Carlo vs closed form
The closed form is exact for a single game, and Monte Carlo is the cross-check. Use the project's seeded RNG (`src/engine/rng.ts`, mulberry32) and normal sampler, and never `Math.random`.
- Test: with N = 100,000, |p̂ − Φ(μ/σ)| < 3·√(p(1−p)/N) for several (μ, σ), including μ = 0 → 0.5.
- Monte Carlo is *required* for season, conference or playoff simulations and for rating-uncertainty propagation. **Draw the rating vector once per trial** from MVN(r̂, σ²A⁻¹) and use it for every game in that trial. Drawing ratings independently per game understates how correlated a team's results are.

## 7. Output for the UI
`{ muMargin, sigmaMargin, pWinA, pWinB, spread?: {line, pCover, pPush}, total?: {line, muTotal, sigmaTotal, pOver, pPush}, interval80: [lo, hi], assumptions: string[] }`. Include an 80% margin interval μ ± 1.2816σ and plain-English sentences (wording reviewed by ux-designer).
Assumptions must always list: injuries, quarterback changes, weather and motivation are not modelled, and ratings come only from this season's scores (plus a prior, if used).
