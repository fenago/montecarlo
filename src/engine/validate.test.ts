import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CellValue, CriticFinding, Dataset, FitReport, ModelDef, ModelSpec, ValidationReport, VariableInput, VariablesModel } from "./types";
import { createRng } from "./rng";
import { gradeModel, trialsForHalfWidth, validateModel, type Validation } from "./validate";

function sampleDataset(file: string): Dataset {
  const [head, ...lines] = readFileSync(new URL(`../../public/samples/${file}`, import.meta.url), "utf8").trim().split(/\r?\n/);
  const columns = head.split(",");
  const rows = lines.map((l) => {
    const cells = l.split(",");
    return Object.fromEntries(columns.map((c, i) => [c, /^-?\d+(\.\d+)?$/.test(cells[i]) ? Number(cells[i]) : cells[i]])) as Record<string, CellValue>;
  });
  return { name: file, columns, rows, warnings: [] };
}

const month = (i: number, start = 2023) => `${start + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
const series = (id: string): VariableInput => ({ id, label: id, column: id, dist: { type: "normal", mean: 0, sd: 1 }, fitMode: "auto", range: { min: 0, max: 1 } });
function spec(model: ModelDef, extra: Partial<ModelSpec> = {}): ModelSpec {
  return { version: 2, template: "period-projection", title: "t", explanation: "e", assumptions: [], model, output: { label: "o", unit: "currency" }, trials: 10_000, seed: 42, parameters: [], context: { asOf: "2026-11-29", hints: [] }, ...extra };
}
const profitModel = (trend: "auto" | "none" = "auto"): VariablesModel => ({
  kind: "variables",
  inputs: [series("revenue"), series("expenses")],
  expression: "revenue - expenses",
  horizon: 12,
  aggregate: "sum",
  paramUncertainty: "auto",
  dependence: { method: "independent", source: "default" },
  timeSeries: { timeColumn: "month", granularity: "month", series: ["revenue", "expenses"], trend, seasonality: "auto", residuals: "bootstrap", trendUncertainty: true },
});

describe("trialsForHalfWidth (§8.2)", () => {
  it("KAT-8.2: N* = 8,068 at p = 0.3 and 9,604 at p = 0.5 for ±1 point", () => {
    expect(trialsForHalfWidth(0.3, 0.01)).toBe(8068);
    expect(trialsForHalfWidth(0.5, 0.01)).toBe(9604);
    expect(trialsForHalfWidth(0, 0.01)).toBe(0);
    expect(trialsForHalfWidth(0.5, 0)).toBeNaN();
  });
});

describe("validateModel — holdout backtest (§8.1)", () => {
  it("KAT-8.1: monthly_financials profit, h_val = 9: MAPE below the iid baseline, PIT of the total in [0.05, 0.95]", () => {
    const v = validateModel(spec(profitModel()), sampleDataset("monthly_financials.csv"));
    const h = v.holdout!;
    expect(h.hVal).toBe(9);
    expect(h.rollingOrigins).toBe(6); // n − h_val = 27 ≥ 24 → min(6, 27 − 18)
    expect(h.mape).toBeLessThan(h.baselines.iid.mape);
    expect(h.pitTotal).toBeGreaterThanOrEqual(0.05);
    expect(h.pitTotal).toBeLessThanOrEqual(0.95);
    expect(h.mase).toBeLessThan(h.baselines.iid.mase);
    expect(h.hits80).toBeLessThanOrEqual(9);
    expect(h.periodLabel).toBe("month");
    // the v1 judgement "no trend" misses the growth: its total sits in the upper tail
    const flat = validateModel(spec(profitModel("none")), sampleDataset("monthly_financials.csv")).holdout!;
    expect(flat.pitTotal).toBeGreaterThan(h.pitTotal);
  });

  it("KAT-8.1: with a correctly specified synthetic series the 80% coverage over 300 replications is 80 ± 5%", () => {
    const rng = createRng(77);
    let hits = 0;
    let points = 0;
    const R = 300;
    for (let rep = 0; rep < R; rep++) {
      const rows = Array.from({ length: 30 }, (_, t) => ({ month: month(t), y: 100 + 2 * t + 5 * rng.normal() }));
      const m: ModelDef = { kind: "variables", inputs: [series("y")], expression: "y", horizon: 7, aggregate: "sum", paramUncertainty: "auto", dependence: { method: "independent", source: "default" }, timeSeries: { timeColumn: "month", granularity: "month", series: ["y"], trend: "auto", seasonality: "auto", residuals: "bootstrap", trendUncertainty: true } };
      const v = validateModel(spec(m, { seed: rep + 1 }), { name: "s", columns: ["month", "y"], rows, warnings: [] }, { trials: 1000 });
      const h = v.holdout!;
      expect(h.hVal).toBe(7);
      expect(h.rollingOrigins).toBeUndefined(); // n − h_val = 23 < 24
      hits += h.hits80;
      points += h.hVal;
    }
    expect(Math.abs(hits / points - 0.8)).toBeLessThan(0.05);
  });

  it("refits auto inputs on the training part only, and reports WAPE when values sit near zero", () => {
    const rng = createRng(5);
    const rows = Array.from({ length: 24 }, (_, t) => ({ month: month(t), y: 2 * rng.normal(), w: 10 + rng.normal() }));
    rows[20].y = 0.001;
    const m: ModelDef = {
      kind: "variables",
      inputs: [series("y"), { id: "w", label: "w", column: "w", dist: { type: "normal", mean: 1000, sd: 1 }, fitMode: "auto", range: { min: 0, max: 1 } }],
      expression: "y + w",
      horizon: 6,
      aggregate: "sum",
      paramUncertainty: "off",
      dependence: { method: "independent", source: "default" },
      timeSeries: { timeColumn: "month", granularity: "month", series: ["y"], trend: "auto", seasonality: "off", residuals: "bootstrap", trendUncertainty: true },
    };
    const h = validateModel(spec(m), { name: "s", columns: ["month", "y", "w"], rows, warnings: [] }).holdout!;
    expect(h.mape).toBeLessThan(0.5); // w was refitted (≈ N(10, 1)); the stale N(1000, 1) would miss by ~100×
    const nearZero = validateModel(spec({ ...m, inputs: [series("y")], expression: "y" }), { name: "s", columns: ["month", "y"], rows, warnings: [] }).holdout!;
    expect(nearZero.wape).toBeDefined();
    expect(nearZero.mape).toBe(nearZero.wape);
  });

  it("says why no holdout ran", () => {
    expect(validateModel(spec(profitModel()), { ...sampleDataset("monthly_financials.csv"), rows: sampleDataset("monthly_financials.csv").rows.slice(0, 10) }).holdoutSkipped).toMatch(/Only 10 months/);
    const single: ModelDef = { kind: "variables", inputs: [series("revenue")], expression: "revenue", horizon: 1, aggregate: "sum", paramUncertainty: "off", dependence: { method: "independent", source: "default" } };
    expect(validateModel(spec(single), sampleDataset("monthly_financials.csv")).holdoutSkipped).toMatch(/time series/);
    const noCol: ModelDef = { ...profitModel(), inputs: [series("revenue"), { ...series("expenses"), column: undefined }] };
    expect(validateModel(spec(noCol), sampleDataset("monthly_financials.csv")).holdoutSkipped).toMatch(/isn't in your data/);
    const rows: ModelDef = { kind: "rows", amountColumn: "amount", probabilityColumn: "win_probability", threePointShape: "pert", probabilityMultiplier: 1 };
    const v = validateModel(spec(rows, { template: "weighted-pipeline" }), sampleDataset("sales_pipeline.csv"));
    expect(v.holdout).toBeUndefined();
    expect(v.holdoutSkipped).toMatch(/separate item/);
    expect(v.calibration).toBeUndefined();
  });
});

describe("validateModel — rows calibration (§8.3)", () => {
  it("Brier score of recorded probabilities against won/lost outcomes", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ deal: `d${i}`, amount: 100, p: i < 6 ? 0.8 : 0.2, outcome: i < 5 || i === 11 ? "won" : "lost" }));
    const v = validateModel(spec({ kind: "rows", amountColumn: "amount", probabilityColumn: "p", threePointShape: "pert", probabilityMultiplier: 1 }, { template: "weighted-pipeline" }), { name: "h", columns: ["deal", "amount", "p", "outcome"], rows, warnings: [] });
    // 5 × (0.8 − 1)² + 1 × 0.8² + 5 × 0.2² + 1 × (0.2 − 1)² = 0.2 + 0.64 + 0.2 + 0.64 = 1.68 → /12
    expect(v.calibration!.brier).toBeCloseTo(1.68 / 12, 10);
  });

  it("bias and [low, high] coverage against actuals", () => {
    const rows = [
      { l: 2, m: 4, h: 8, a: 4.8 },
      { l: 1, m: 2, h: 3, a: 2.4 },
      { l: 5, m: 10, h: 11, a: 12 },
      { l: 3, m: 6, h: 9, a: 7.2 },
    ];
    const v = validateModel(spec({ kind: "rows", lowColumn: "l", modeColumn: "m", highColumn: "h", actualColumn: "a", threePointShape: "pert", probabilityMultiplier: 1 }, { template: "three-point-rollup" }), { name: "p", columns: ["l", "m", "h", "a"], rows, warnings: [] });
    expect(v.calibration!.bias).toBeCloseTo(1.2, 10); // every actual is 20% over the most likely value
    expect(v.calibration!.rangeCoverage).toBeCloseTo(0.75, 10); // 12 > 11
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// KAT-8.4: one fixture per grade-table row → exactly that grade and reason
// ---------------------------------------------------------------------------------------------------------------------

type Holdout = NonNullable<ValidationReport["holdout"]>;
const goodHoldout = (o: Partial<Holdout> = {}): Validation => ({
  holdout: {
    hVal: 9,
    periodLabel: "month",
    mape: 0.08,
    mase: 0.9,
    coverage80: 7 / 9,
    coverage95: 1,
    hits80: 7,
    pitTotal: 0.6,
    verdict: "asExpected",
    baselines: { naive: { mape: 0.12, mase: 1.4 }, iid: { mape: 0.15, mase: 2 } },
    ...o,
  },
});
const fit = (o: Partial<FitReport> = {}): FitReport => ({
  id: "revenue",
  label: "Revenue",
  column: "revenue",
  source: "data",
  n: 36,
  chosenBecause: "",
  gof: { verdict: "good" },
  paramUncertainty: false,
  alternatives: [],
  warnings: [],
  ...o,
});
const finding = (caps: "B" | "C", message: string): CriticFinding => ({ id: caps === "C" ? "C-14" : "C-04", key: `k-${message}`, severity: "fix", caps, message });
const key = [{ label: "Revenue", rho: 0.8 }];

describe("gradeModel (§8.4) — KAT-8.4", () => {
  const cases: { name: string; input: Parameters<typeof gradeModel>[0]; grade: "A" | "B" | "C"; reason: RegExp }[] = [
    // ---- C ----
    { name: "C: a critical critic finding", input: { validation: goodHoldout(), fits: [fit()], checks: [finding("C", "You are projecting 48 months from 36 months of history. Shorten the horizon.")], sensitivity: key }, grade: "C", reason: /^You are projecting 48 months from 36 months of history\.$/ },
    { name: "C: holdout PIT < 0.05", input: { validation: goodHoldout({ pitTotal: 0.02 }), fits: [fit()], checks: [], sensitivity: key }, grade: "C", reason: /actual total fell outside almost all simulated outcomes \(below 98%/ },
    { name: "C: holdout PIT > 0.95", input: { validation: goodHoldout({ pitTotal: 0.99 }), fits: [fit()], checks: [], sensitivity: key }, grade: "C", reason: /outside almost all simulated outcomes \(above 99%/ },
    { name: "C: 80% coverage < 50%", input: { validation: goodHoldout({ coverage80: 4 / 9, hits80: 4 }), fits: [fit()], checks: [], sensitivity: key }, grade: "C", reason: /caught 4 of 9 held-back months: far fewer than expected/ },
    { name: "C: key input with a poor fit at n < 30", input: { validation: goodHoldout(), fits: [fit({ n: 20, gof: { verdict: "poor" } })], checks: [], sensitivity: key }, grade: "C", reason: /shape for revenue is a poor match and rests on only 20 values/ },
    { name: "C: the spread is purely assumed (C-25)", input: { validation: goodHoldout(), fits: [fit()], checks: [{ ...finding("C", "The ±10% swing on each amount is our assumption, not learned from your data, so the range is a rough guide."), id: "C-25" }], sensitivity: key }, grade: "C", reason: /^The ±10% swing on each amount is our assumption, not learned from your data, so the range is a rough guide\.$/ },
    { name: "C: fewer than 8 values behind a key input", input: { validation: goodHoldout(), fits: [fit({ n: 6 })], checks: [], sensitivity: key }, grade: "C", reason: /revenue drives the result but rests on only 6 values/ },
    { name: "C: horizon > n (C-14 critical)", input: { validation: goodHoldout(), fits: [fit()], checks: [finding("C", "Projecting 40 months from 36 months of history is guesswork.")], sensitivity: key }, grade: "C", reason: /^Projecting 40 months from 36 months/ },
    // ---- B ----
    { name: "B: a warn finding", input: { validation: goodHoldout(), fits: [fit()], checks: [finding("B", "Row 3 moves the result by 12%. Check it.")], sensitivity: key }, grade: "B", reason: /^Row 3 moves the result by 12%\.$/ },
    { name: "B: no holdout possible", input: { validation: { holdoutSkipped: "Each row is a separate item rather than a period in time, so there is no past period to test the forecast against." }, fits: [fit()], checks: [], sensitivity: key }, grade: "B", reason: /^No history to test against: each row is a separate item/ },
    { name: "B: 80% coverage in [50%, 70%)", input: { validation: goodHoldout({ coverage80: 5 / 9, hits80: 5 }), fits: [fit()], checks: [], sensitivity: key }, grade: "B", reason: /caught 5 of 9 held-back months: fewer than expected, so the range may be too narrow/ },
    { name: "B: no better than the naive forecast (MASE)", input: { validation: goodHoldout({ mase: 1.5 }), fits: [fit()], checks: [], sensitivity: key }, grade: "B", reason: /no more accurate than "same as last month" \(MASE 1\.50 vs 1\.40\)/ },
    { name: "B: GOF fair", input: { validation: goodHoldout(), fits: [fit({ gof: { verdict: "fair" } })], checks: [], sensitivity: key }, grade: "B", reason: /shape for revenue is only a fair match/ },
    { name: "B: key input with n < 30", input: { validation: goodHoldout(), fits: [fit({ n: 20 })], checks: [], sensitivity: key }, grade: "B", reason: /revenue drives the result and rests on 20 values/ },
    { name: "B: default correlation without data (critic finding capped at B)", input: { validation: goodHoldout(), fits: [fit()], checks: [{ ...finding("B", "Deals are assumed to move together a little (0.15); this is not measured from your data."), severity: "info" }], sensitivity: key }, grade: "B", reason: /^Deals are assumed to move together a little/ },
    // ---- A ----
    { name: "A: a passed holdout", input: { validation: goodHoldout(), fits: [fit()], checks: [], sensitivity: key }, grade: "A", reason: /Tested on the last 9 months: the 80% range caught 7 actual values/ },
    { name: "A: calibrated outcome history", input: { validation: { holdoutSkipped: "Each row is a separate item.", calibration: { brier: 0.14 } }, fits: [], checks: [] }, grade: "A", reason: /checked against past outcomes \(Brier score 0\.140/ },
  ];
  for (const c of cases)
    it(c.name, () => {
      const g = gradeModel(c.input);
      expect(g.grade).toBe(c.grade);
      expect(g.reasons[0].text).toMatch(c.reason);
      expect(g.reasons[0].ok).toBe(c.grade === "A");
    });

  it("worst condition wins and failed reasons come first, C before B", () => {
    const g = gradeModel({ validation: goodHoldout({ mase: 1.5, pitTotal: 0.01 }), fits: [fit({ n: 20 })], checks: [], sensitivity: key });
    expect(g.grade).toBe("C");
    expect(g.reasons[0].text).toMatch(/outside almost all/);
    expect(g.reasons.filter((r) => !r.ok).map((r) => r.text).slice(1).some((t) => /MASE/.test(t))).toBe(true);
  });

  it("an input that doesn't drive the result doesn't lower the grade; without sensitivity every input counts", () => {
    const small = fit({ id: "other", label: "Other", column: "other", n: 12 });
    expect(gradeModel({ validation: goodHoldout(), fits: [fit(), small], checks: [], sensitivity: [...key, { label: "Other", rho: 0.1 }] }).grade).toBe("A");
    expect(gradeModel({ validation: goodHoldout(), fits: [fit(), small], checks: [] }).grade).toBe("B");
  });

  it("findings without caps (Good to know) don't lower the grade", () => {
    expect(gradeModel({ validation: goodHoldout(), fits: [fit()], checks: [{ id: "C-17", key: "C-17", severity: "info", message: "Tasks run one after another." }], sensitivity: key }).grade).toBe("A");
  });

  it("the bundled monthly sample grades end to end", () => {
    const v = validateModel(spec(profitModel()), sampleDataset("monthly_financials.csv"));
    const g = gradeModel({ validation: v, fits: [], checks: [] });
    expect(["A", "B", "C"]).toContain(g.grade);
    expect(g.reasons.length).toBeGreaterThan(0);
  });
});
