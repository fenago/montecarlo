---
name: correlation-modeling
description: Model dependence between inputs and between rows — estimate Spearman correlations (on detrended residuals for time series), choose independent / Gaussian copula / row bootstrap / common factor, repair correlation matrices with Higham's nearest-correlation algorithm, apply one-factor or grouped latent models to pipelines and estimate roll-ups, and expose a correlation-strength knob with a stress band. Use whenever two inputs or many rows could move together.
---

# Correlation modelling (`src/engine/dependence.ts`; spec §5)

Why this exists: v1 rows were independent. A pipeline with a modest macro factor (ρ = 0.2) has 1.5× the sd and a P5 that is $72k lower. A 15-task project with ρ = 0.3 has 2.2× the sd.

## 1. Estimate
- Spearman ρ_s on complete pairs (n ≥ 10). For time series, use the residuals after trend and seasonality. Raw levels share the trend and overstate ρ.
- 95% CI via Fisher z with se = 1.06/√(n − 3).
- **Material:** |ρ_s| ≥ 0.3 and the CI excludes 0.

## 2. Choose a method
| Method | Use when |
|---|---|
| `independent` | No material pairs, no factor |
| `copula` (default with any material pair) | Any marginals |
| `bootstrapRows` | Every input is empirical and there is no trend. If the user edits a bootstrapped input's distribution, switch to `copula` and tell them (in v1 the sliders silently did nothing). |
| `factor` | Rows models (deals, tasks, amounts) |

## 3. Gaussian copula
1. Pearson from Spearman: r = 2 sin(πρ_s/6).
2. Build R and take the **nearest correlation matrix** (Higham 2002): repeat Y ← P_U(P_S(Y − ΔS)), with Dykstra ΔS. P_S clips eigenvalues at 0, and P_U sets the diagonal to 1. Stop when the change is < 1e−8, or after 100 iterations. Then floor the eigenvalues at 1e−8 and take the Cholesky factor L. Report it if any entry moved by more than 0.05.
3. Per draw: z = Lε, u = Φ(z), x_i = F_i⁻¹(u_i). Every family needs `quantile(d, u)`:
   - normal: Acklam
   - lognormal: exp of the normal quantile
   - triangular, uniform: closed form
   - gamma, beta (PERT): Newton on the incomplete function, or a 4,097-point quantile table
   - empirical: inverse ECDF

## 4. Common factor (rows)
- Per row: z_i = √ρ·M + √(1 − ρ)·ε_i, with M shared per trial. With groups: √ρ_b·M + √(ρ_w − ρ_b)·G_g + √(1 − ρ_w)·ε_i.
- **Occurrence:** the row happens if Φ(z_i) < p_i. Each p_i is preserved exactly.
- **Size / duration:** x_i = F_i⁻¹(Φ(z′_i)).
  - Three-point models use the same factor for every task ("a bad project is late everywhere").
  - Pipelines draw amount noise on a separate factor.
- **Defaults** (always stated as an assumption):

  | Template | ρ |
  |---|---|
  | pipeline | 0.15 |
  | three-point | 0.3 |
  | uncertain-amount | 0.3 |

  Knob presets: none 0 / low 0.15 / medium 0.3 / high 0.5.
- **Stress band:** always also run ρ = 0 and ρ = 0.5 (2,000 trials each) and show P(target), P5 and P95 for both.

## 5. Sensitivity
Add a "Market conditions (shared)" input using M. Note that rank credit is shared when inputs are correlated.

## Tests (known answers)
- nearest([[1,1,0],[1,1,1],[0,1,1]]) = [[1, .7607, .1573], [.7607, 1, .7607], [.1573, .7607, 1]] ± 1e−4.
- Copula with a target ρ_s of 0.6 and 50k draws: sample Spearman 0.600 ± 0.01, with the marginals' means and sds within 4 SE.
- quantile(cdf(x)) = x within 1e−6 for every family.
- 100 deals with p = 0.5 and ρ = 0.3: sd of the count = √(25 + 9900·asin(0.3)/2π) = 22.47 ± 0.3. At ρ = 0 it is 5.00.
- project_estimates with ρ = 0.3: sd 14.7 ± 0.5 days, mean 119.17.
