---
name: team-strength-ratings
description: Fit opponent-adjusted team strength ratings from game results via ridge-regularised least squares on margins (plus an offense/defense variant on points), with home-field advantage, blowout capping, recency weighting, FCS pooling and a preseason prior. Use whenever a sports model needs team ratings instead of raw points averages.
---

# Team strength ratings (opponent-adjusted)

Raw points-for/against averages credit a team for its schedule. A rating model credits it for its *margin relative to who it played and where*.

## 1. Margin model (default)
For game g with home team h, away team a, site indicator s_g (1 = true home, 0 = neutral):

```
y_g = f(margin_g) = f(homeScore − awayScore)
y_g = HFA·s_g + r_h − r_a + ε_g,   ε_g ~ N(0, σ²)
```
Parameters β = (r_1 … r_n, HFA). Solve the weighted ridge problem

```
min_β  Σ_g w_g (y_g − HFA·s_g − r_h + r_a)²  +  λ Σ_i (r_i − p_i)²  +  λ_H (HFA − H0)²
```
- p_i is the preseason prior (§6). Use p_i = 0 when there is no prior.
- λ is measured in **games-equivalent**: it acts like λ phantom games against an average opponent that ended in a result matching the prior. Tune it by backtest. A typical range is 1–10, so start at 3.
- HFA is lightly penalised toward H0 ≈ 2.5 pts with λ_H ≈ 5–20, or left unpenalised. A fitted CFB HFA usually lands around 2–3.5 pts. Neutral-site games carry no HFA (s_g = 0), and their home/away labels are arbitrary.
- Without the ridge term the system is singular, because ratings are only identified up to a constant. The ridge fixes that. If p ≡ 0, re-centre afterwards so the mean FBS rating = 0.

### Normal equations: build the (n+1)×(n+1) matrix directly
Let k be the HFA index. Start with A = diag(λ, …, λ, λ_H), b_i = λ p_i, b_k = λ_H H0. For each game:
```
A[h][h] += w     A[a][a] += w     A[h][a] −= w     A[a][h] −= w
A[h][k] += w·s   A[k][h] += w·s   A[a][k] −= w·s   A[k][a] −= w·s   A[k][k] += w·s²
b[h]    += w·y   b[a]    −= w·y   b[k]    += w·s·y
```
A is symmetric positive definite (a weighted graph Laplacian + λI), so solve A β = b with conjugate gradient. Dense ~141² ≈ 20k entries takes under 1 ms in JS. Cholesky also works.

```ts
function cg(A: Float64Array[], b: Float64Array, tol = 1e-10, maxIt = 500): Float64Array {
  const n = b.length, x = new Float64Array(n), r = Float64Array.from(b), p = Float64Array.from(b), Ap = new Float64Array(n);
  let rr = r.reduce((s, v) => s + v * v, 0);
  for (let it = 0; it < maxIt && rr > tol * tol; it++) {
    for (let i = 0; i < n; i++) { let s = 0; const Ai = A[i]; for (let j = 0; j < n; j++) s += Ai[j] * p[j]; Ap[i] = s; }
    const alpha = rr / p.reduce((s, v, i) => s + v * Ap[i], 0);
    for (let i = 0; i < n; i++) { x[i] += alpha * p[i]; r[i] -= alpha * Ap[i]; }
    const rr2 = r.reduce((s, v) => s + v * v, 0);
    for (let i = 0; i < n; i++) p[i] = r[i] + (rr2 / rr) * p[i];
    rr = rr2;
  }
  return x;
}
```
**Uncertainty for free:** under the Bayesian reading of ridge, Cov(β) ≈ σ² A⁻¹ (when weights are 1). Use Var(r_A − r_B) = σ²(A⁻¹_AA + A⁻¹_BB − 2A⁻¹_AB) in `game-outcome-simulation`. It is large early in the season and shrinks as games accumulate.

## 2. Offense/defense variant (needed for totals)
Each game yields two rows, one per team's points:
```
pts_h = μ + o_h − d_a + (HFA/2)·s
pts_a = μ + o_a − d_h − (HFA/2)·s
```
- 2n + 2 parameters (μ, HFA, o_i, d_i). A positive d means a good defence. Ridge on o and d (and toward their priors). Leave μ unpenalised, or penalise it toward a league average of ~28 pts.
- Derived quantities: predicted margin = (o_h − d_a) − (o_a − d_h) + HFA·s, and predicted total = 2μ + o_h − d_a + o_a − d_h.
- Net rating o_i + d_i should track the margin-model r_i. Check this as a sanity test.

## 3. Margin of victory: diminishing returns
Blowouts against weak teams carry little extra information, and running up the score happens. Transform the margin before fitting:
- **Cap:** f(x) = sign(x)·min(|x|, C), with C ≈ 28 (try 21–35).
- **Log:** f(x) = sign(x)·k·ln(1 + |x|/k), with k ≈ 10–20.

Pitfall: with a transformed target, ratings are no longer in points. Recalibrate on training data with the OLS slope through the origin, margin ≈ a·(r_h − r_a + HFA·s), and then predict a·(…) in points. Estimate σ in points, from out-of-sample residuals.

## 4. Recency weighting
w_g = 0.5^(Δ_g / H), where Δ_g = (t_ref − kickoff_g) in weeks (days/7 from the **date**, never the `week` field) and H is the half-life. Try H ∈ {4, 6, 8, 12, ∞}. Tune by backtest. Across a single season, ∞ (no decay) is often competitive.

## 5. FCS opponents
Treat a team as FBS if it ever appears with a non-null conference in the season's data, or appears in ESPN `teams?groups=80`. Everything else is FCS.
- **Pooled (default):** map every FCS team id to a single pseudo-team `"FCS"` with one rating, typically ~−20 to −30 vs the FBS mean.
- **Hierarchical:** r_i = r_FCS + u_i with penalty λ_FCS·u_i² (λ_FCS ≫ λ, e.g. 20–50). Use this only if backtest shows a gain, since each FCS team plays 1–2 FBS games.
- Exclude FCS-vs-FCS games, or keep them only for the pooled mean.

## 6. Preseason prior
p_i = (1 − k)·r_i^{prev}, with k ≈ 0.4–0.6, so the prior-season final rating is regressed 40–60% toward the mean. This reflects roster turnover. Use p_i = 0 if there is no prior season. If returning production or recruiting data become available, they would refine k per team. Not modelled yet, so say so. The prior's influence decays naturally as games accumulate. An optional extra is to let λ shrink with week.

## 7. Checklist / pitfalls
- Fit only on games completed before the prediction time (see `walk-forward-backtest`).
- De-duplicate games by event id. Drop unplayed or cancelled games. Ties cannot happen (overtime).
- Check graph connectivity early in the season. Isolated conference clusters are held together only by λ and the prior, so ratings across them are weakly identified. Surface the larger σ that results.
- Unit test: simulate a league with known r and HFA, generate margins with σ = 15, and recover r within ~1.5 pts at 12 games per team.
- Output: `{ teamId, rating, off?, def?, games, se }[]`, `hfa`, `sigma`, `lambda`, `halfLife`, `cap`, `fitThrough` (ISO date).
