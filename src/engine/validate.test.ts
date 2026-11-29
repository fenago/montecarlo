import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CellValue, CriticFinding, Dataset, FitReport, ModelDef, ModelSpec, ValidationReport, VariableInput, VariablesModel } from "./types";
import { createRng } from "./rng";
import { defaultPrep } from "./migrate";
import { gradeModel, holdoutVerdict, trialsForHalfWidth, validateModel, type Validation } from "./validate";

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
  return { version: 2, template: "period-projection", title: "t", explanation: "e", assumptions: [], model, output: { label: "o", unit: "currency" }, trials: 10_000, seed: 42, parameters: [], prep: { ...defaultPrep(), duplicates: "keep" }, context: { asOf: "2026-11-29", hints: [] }, autoTrials: false, ...extra };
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
    const rows: ModelDef = { kind: "rows", amountColumn: "amount", probabilityColumn: "win_probability", threePointShape: "pert", probabilityMultiplier: 1, boundsMeaning: "absolute", estimateBias: 1, dependence: { method: "independent", source: "default" }, amountNoise: { cv: 0, discount: 0, source: "assumed" } };
    const v = validateModel(spec(rows, { template: "weighted-pipeline" }), sampleDataset("sales_pipeline.csv"));
    expect(v.holdout).toBeUndefined();
    expect(v.holdoutSkipped).toMatch(/separate item/);
    expect(v.calibration).toBeUndefined();
  });
});

describe("validateModel — rows calibration (§8.3)", () => {
  it("Brier score of recorded probabilities against won/lost outcomes", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ deal: `d${i}`, amount: 100, p: i < 6 ? 0.8 : 0.2, outcome: i < 5 || i === 11 ? "won" : "lost" }));
    const v = validateModel(spec({ kind: "rows", amountColumn: "amount", probabilityColumn: "p", threePointShape: "pert", probabilityMultiplier: 1, boundsMeaning: "absolute", estimateBias: 1, dependence: { method: "independent", source: "default" }, amountNoise: { cv: 0, discount: 0, source: "assumed" } }, { template: "weighted-pipeline" }), { name: "h", columns: ["deal", "amount", "p", "outcome"], rows, warnings: [] });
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
    const v = validateModel(spec({ kind: "rows", lowColumn: "l", modeColumn: "m", highColumn: "h", actualColumn: "a", threePointShape: "pert", probabilityMultiplier: 1, boundsMeaning: "absolute", estimateBias: 1, dependence: { method: "independent", source: "default" }, amountNoise: { cv: 0, discount: 0, source: "assumed" } }, { template: "three-point-rollup" }), { name: "p", columns: ["l", "m", "h", "a"], rows, warnings: [] });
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
    { name: "C: holdout PIT < 0.05", input: { validation: goodHoldout({ pitTotal: 0.02 }), fits: [fit()], checks: [], sensitivity: key }, grade: "C", reason: /^When we tested on your last 9 months, the real total landed outside almost every simulated future\.$/ },
    { name: "C: holdout PIT > 0.95", input: { validation: goodHoldout({ pitTotal: 0.99 }), fits: [fit()], checks: [], sensitivity: key }, grade: "C", reason: /landed outside almost every simulated future/ },
    { name: "C: 80% coverage < 50%", input: { validation: goodHoldout({ coverage80: 4 / 9, hits80: 4 }), fits: [fit()], checks: [], sensitivity: key }, grade: "C", reason: /^Tested on your last 9 months, the likely range \(8 in 10\) caught only 4 of 9\. The real range is much wider\.$/ },
    { name: "C: key input with a poor fit at n < 30", input: { validation: goodHoldout(), fits: [fit({ n: 20, gof: { verdict: "poor" } })], checks: [], sensitivity: key }, grade: "C", reason: /^The shape for revenue fits poorly and rests on only 20 values\.$/ },
    { name: "C: the spread is purely assumed (C-25)", input: { validation: goodHoldout(), fits: [fit()], checks: [{ ...finding("C", "The ±10% swing on each amount is our assumption, not learned from your data, so the range is a rough guide."), id: "C-25" }], sensitivity: key }, grade: "C", reason: /^The ±10% swing on each amount is our assumption, not learned from your data, so the range is a rough guide\.$/ },
    { name: "C: fewer than 8 values behind a key input", input: { validation: goodHoldout(), fits: [fit({ n: 6 })], checks: [], sensitivity: key }, grade: "C", reason: /revenue drives the result but rests on only 6 values/ },
    { name: "C: horizon > n (C-14 critical)", input: { validation: goodHoldout(), fits: [fit()], checks: [finding("C", "Projecting 40 months from 36 months of history is guesswork.")], sensitivity: key }, grade: "C", reason: /^Projecting 40 months from 36 months/ },
    // ---- B ----
    { name: "B: a warn finding", input: { validation: goodHoldout(), fits: [fit()], checks: [finding("B", "Row 3 moves the result by 12%. Check it.")], sensitivity: key }, grade: "B", reason: /^Row 3 moves the result by 12%\.$/ },
    { name: "B: no holdout possible", input: { validation: { holdoutSkipped: "Each row is a separate item, not a period in time." }, fits: [fit()], checks: [], sensitivity: key }, grade: "B", reason: /^We had no history to test the model against: each row is a separate item, not a period in time\.$/ },
    { name: "B: 80% coverage below the binomial band but ≥ 50% (12 of 20)", input: { validation: goodHoldout({ hVal: 20, coverage80: 12 / 20, hits80: 12 }), fits: [fit()], checks: [], sensitivity: key }, grade: "B", reason: /^Tested on your last 20 months, the likely range \(8 in 10\) caught 12 of 20\. The real range may be wider\.$/ },
    { name: "B: no better than the naive forecast (MASE)", input: { validation: goodHoldout({ mase: 1.5 }), fits: [fit()], checks: [], sensitivity: key }, grade: "B", reason: /^On your last 9 months it was no more accurate than guessing "same as last month"\.$/ },
    { name: "B: GOF fair", input: { validation: goodHoldout(), fits: [fit({ gof: { verdict: "fair" } })], checks: [], sensitivity: key }, grade: "B", reason: /^The shape for revenue is only a fair match to your data\.$/ },
    { name: "B: key input with n < 30", input: { validation: goodHoldout(), fits: [fit({ n: 20 })], checks: [], sensitivity: key }, grade: "B", reason: /revenue drives the result and rests on 20 values/ },
    { name: "B: default correlation without data (critic finding capped at B)", input: { validation: goodHoldout(), fits: [fit()], checks: [{ ...finding("B", "Deals are assumed to move together a little (0.15); this is not measured from your data."), severity: "info" }], sensitivity: key }, grade: "B", reason: /^Deals are assumed to move together a little/ },
    // ---- A ----
    { name: "A: a passed holdout", input: { validation: goodHoldout(), fits: [fit()], checks: [], sensitivity: key }, grade: "A", reason: /^Tested on your last 9 months: the likely range caught 7 of 9, and it beat "same as last month"\.$/ },
    { name: "A: calibrated outcome history", input: { validation: { holdoutSkipped: "Each row is a separate item.", calibration: { brier: 0.14 } }, fits: [], checks: [] }, grade: "A", reason: /^Your recorded chances matched past outcomes well\.$/ },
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
    expect(g.reasons[0].text).toMatch(/outside almost every simulated future/);
    expect(g.reasons.filter((r) => !r.ok).map((r) => r.text).slice(1).some((t) => /no more accurate than guessing/.test(t))).toBe(true);
  });

  it("no reason text carries MASE, Brier or a raw score; the numbers are in details", () => {
    const all = [
      gradeModel({ validation: goodHoldout({ mase: 1.5, pitTotal: 0.01, coverage80: 4 / 9, hits80: 4 }), fits: [fit({ n: 20, gof: { verdict: "fair" } })], checks: [], sensitivity: key }),
      gradeModel({ validation: { holdoutSkipped: "Each row is a separate item.", calibration: { brier: 0.14 } }, fits: [], checks: [] }),
      gradeModel({ validation: { holdoutSkipped: "Each row is a separate item.", calibration: { brier: 0.27 } }, fits: [], checks: [] }),
    ];
    for (const g of all) for (const r of g.reasons) expect(r.text).not.toMatch(/MASE|Brier|PIT|80%|\d\.\d{2}/);
    expect(all[0].details.join(" ")).toMatch(/MASE\): 1\.50, vs 1\.40/);
    expect(all[1].details.join(" ")).toMatch(/Brier\): 0\.140; 0\.25 is a coin flip/);
  });

  it("a Brier score no better than a coin flip doesn't count as calibrated", () => {
    const g = gradeModel({ validation: { holdoutSkipped: "Each row is a separate item.", calibration: { brier: 0.27 } }, fits: [], checks: [] });
    expect(g.grade).toBe("B");
    expect(g.reasons[0].text).toMatch(/no better than a coin flip/);
  });

  it("one coverage verdict: 6 of 9 is within the binomial band, so the line and the reasons agree (wave-4 review)", () => {
    // The frontend's monthly_financials observation: 6 of 9 caught, MASE 0.84 vs naive 0.80.
    const v = goodHoldout({ coverage80: 6 / 9, hits80: 6, mase: 0.84, baselines: { naive: { mape: 0.1, mase: 0.8 }, iid: { mape: 0.15, mase: 2 } } });
    const hv = holdoutVerdict(v.holdout!);
    expect(hv.coverage).toBe("asExpected");
    expect(hv.lineKey).toBe("validation.result.asExpected");
    expect(hv.line).toBe("Tested on your last 9 months: the likely range (8 in 10) caught 6 of 9 actual values. That's about what we'd expect.");
    const g = gradeModel({ validation: v, fits: [fit()], checks: [], sensitivity: key });
    expect(g.grade).toBe("B");
    expect(g.reasons.map((r) => r.text)).toEqual([
      'On your last 9 months it was no more accurate than guessing "same as last month".',
      "The shapes match your data well (revenue).",
    ]);
    // 4 of 9 is below the band (and under 50%): the line and the reason both say too narrow
    const narrow = holdoutVerdict(goodHoldout({ coverage80: 4 / 9, hits80: 4 }).holdout!);
    expect(narrow.coverage).toBe("farTooNarrow");
    expect(narrow.line).toMatch(/caught only 4 of 9 actual values\. The real range is probably wider/);
    // a total outside the simulated range never says "caught only 9 of 9"
    const out = holdoutVerdict(goodHoldout({ coverage80: 1, hits80: 9, pitTotal: 0.99 }).holdout!);
    expect(out.lineKey).toBe("quality.reason.outsideAll");
    expect(out.line).not.toMatch(/caught/);
    // "caught all" only when every point was caught
    expect(holdoutVerdict(goodHoldout({ hVal: 25, coverage80: 24 / 25, hits80: 24 }).holdout!).coverage).toBe("asExpected");
    expect(holdoutVerdict(goodHoldout({ hVal: 25, coverage80: 1, hits80: 25 }).holdout!).coverage).toBe("tooWide");
  });

  it("validateModel's holdout.verdict follows holdoutVerdict on the bundled sample", () => {
    const v = validateModel(spec(profitModel()), sampleDataset("monthly_financials.csv"));
    const hv = holdoutVerdict(v.holdout!);
    const expected = hv.totalOutside || hv.coverage === "tooNarrow" || hv.coverage === "farTooNarrow" ? "tooNarrow" : hv.coverage === "tooWide" ? "tooWide" : "asExpected";
    expect(v.holdout!.verdict).toBe(expected);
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
