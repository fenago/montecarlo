import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { critique, CRITIC_CHECKS, nearestCorrelation, RESULT_CHECKS, type CritiqueInput } from "./critic";
import { defaultPrep } from "./migrate";
import { makeDataset } from "./propose.fixtures";
import { getAtPath, setAtPath } from "./spec";
import type {
  CellValue,
  ColumnProfile,
  ColumnType,
  CompoundModel,
  CriticFinding,
  Dataset,
  Distribution,
  FitReport,
  ModelSpec,
  PrepReport,
  RoleHint,
  RowsModel,
  SimulationResult,
  SpecPatch,
  VariableInput,
  VariablesModel,
} from "./types";

const AS_OF = "2026-11-29";

// ---------- builders ----------

function prepOf(n: number, over: Partial<PrepReport> = {}): PrepReport {
  return { rowsIn: n, rowsUsed: n, excluded: [], changed: [], outliers: [], duplicates: [], discrete: [], ...over };
}

function fitOf(id: string, n: number, over: Partial<FitReport> = {}): FitReport {
  return {
    id,
    label: id,
    column: id,
    source: "data",
    n,
    chosenBecause: "best of 5 shapes",
    gof: { verdict: "good" },
    paramUncertainty: n < 30,
    alternatives: [],
    warnings: [],
    ...over,
  };
}

function base(template: ModelSpec["template"], model: ModelSpec["model"], over: Partial<ModelSpec> = {}): ModelSpec {
  return {
    version: 2,
    template,
    title: "t",
    explanation: "e",
    assumptions: [],
    model,
    output: { label: "Total", unit: "currency" },
    trials: 10000,
    seed: 42,
    parameters: [],
    prep: defaultPrep(),
    context: { asOf: AS_OF, hints: [] },
    autoTrials: true,
    ...over,
  };
}

function rowsModel(over: Partial<RowsModel> = {}): RowsModel {
  return {
    kind: "rows",
    labelColumn: "deal",
    amountColumn: "amount",
    probabilityColumn: "win_probability",
    threePointShape: "pert",
    probabilityMultiplier: 1,
    dependence: { method: "factor", strength: 0.15, source: "default" },
    boundsMeaning: "p5-p95",
    estimateBias: 1,
    amountNoise: { cv: 0.1, discount: 0, source: "assumed" },
    ...over,
  };
}

function input(id: string, column: string | undefined, dist: Distribution, over: Partial<VariableInput> = {}): VariableInput {
  return { id, label: id, ...(column ? { column } : {}), dist, range: { min: 0, max: 100 }, fitMode: "auto", ...over };
}

function varsModel(inputs: VariableInput[], expression: string, over: Partial<VariablesModel> = {}): VariablesModel {
  return {
    kind: "variables",
    inputs,
    expression,
    horizon: 1,
    aggregate: "sum",
    dependence: { method: "independent", source: "default" },
    paramUncertainty: "auto",
    ...over,
  };
}

/** One numeric column dataset (+ optional month column). */
function series(name: string, values: (number | null)[], opts: { type?: ColumnType; roles?: RoleHint[]; months?: boolean } = {}) {
  const cols: { name: string; type: ColumnType; roles: RoleHint[] }[] = [];
  if (opts.months) cols.push({ name: "month", type: "date", roles: ["period"] });
  cols.push({ name, type: opts.type ?? "number", roles: opts.roles ?? [] });
  const rows: CellValue[][] = values.map((v, i) => (opts.months ? [monthAt(i), v] : [v]));
  const d = makeDataset("d", cols, rows);
  if (opts.months) Object.assign(d.profiles[0], { granularity: "month", regular: true });
  return d;
}

function monthAt(i: number): string {
  return `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** Deterministic noise in [−1, 1]. */
const noise = (i: number, k = 1) => Math.sin(i * 12.9898 * k + k * 78.233) * 0.5 + Math.sin(i * 4.1414 * k) * 0.5;

function run(input: Partial<CritiqueInput> & Pick<CritiqueInput, "spec" | "dataset" | "profiles">): CriticFinding[] {
  return critique({ prep: prepOf(input.dataset.rows.length), fits: [], ...input });
}

const ids = (fs: CriticFinding[]) => fs.map((f) => f.id);
const find = (fs: CriticFinding[], id: string) => fs.find((f) => f.id === id);

function applyPatch<T>(spec: T, patch: SpecPatch): T {
  return patch.reduce((s, p) => setAtPath(s, p.path, p.value), spec);
}

// ---------- the bundled samples ----------

function loadCsv(file: string): { columns: string[]; rows: CellValue[][] } {
  const text = readFileSync(resolve(__dirname, "../../public/samples", file), "utf8").trim();
  const [head, ...lines] = text.split(/\r?\n/);
  const columns = head.split(",");
  const rows = lines.map((l) => l.split(",").map((c): CellValue => (c === "" ? null : /^-?\d+(\.\d+)?$/.test(c) ? Number(c) : c)));
  return { columns, rows };
}

function sample(file: string, types: Record<string, [ColumnType, RoleHint[]]>, drop: string[] = []) {
  const { columns, rows } = loadCsv(file);
  const keep = columns.map((c, i) => [c, i] as const).filter(([c]) => !drop.includes(c));
  return makeDataset(
    file,
    keep.map(([c]) => ({ name: c, type: types[c][0], roles: types[c][1] })),
    rows.map((r) => keep.map(([, i]) => r[i])),
  );
}

/** A simple robust-z detector (|z| > 3.5, log scale when skewed) so the sample prep reports carry outlier flags. */
function detectOutliers(ds: Dataset, columns: string[]): PrepReport["outliers"] {
  const out: PrepReport["outliers"] = [];
  for (const c of columns) {
    const xs = ds.rows.map((r) => r[c]).map((v) => (typeof v === "number" ? v : NaN));
    const vals = xs.filter(Number.isFinite);
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, v) => a + (v - m) ** 2, 0) / (vals.length - 1));
    const skew = vals.reduce((a, v) => a + ((v - m) / sd) ** 3, 0) / vals.length;
    const log = skew > 1 && vals.every((v) => v > 0);
    const t = (v: number) => (log ? Math.log(v) : v);
    const sorted = vals.map(t).sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    const mad = [...sorted].map((v) => Math.abs(v - med)).sort((a, b) => a - b)[Math.floor(sorted.length / 2)];
    if (!(mad > 0)) continue;
    xs.forEach((v, row) => {
      if (!Number.isFinite(v)) return;
      const z = (0.6745 * (t(v) - med)) / mad;
      if (Math.abs(z) > 3.5) out.push({ row, column: c, value: v, z, extreme: true, action: "keep" });
    });
  }
  return out;
}

const pipeline = sample("sales_pipeline.csv", {
  deal: ["text", ["label"]],
  stage: ["category", ["group"]],
  amount: ["currency", ["amount"]],
  win_probability: ["probability", ["probability"]],
  close_month: ["date", ["period"]],
});
Object.assign(pipeline.profiles[4], { granularity: "month", regular: false });
const projects = sample("project_estimates.csv", {
  task: ["text", ["label"]],
  owner: ["category", ["group"]],
  optimistic_days: ["number", ["low", "duration"]],
  most_likely_days: ["number", ["mode", "duration"]],
  pessimistic_days: ["number", ["high", "duration"]],
});
const financials = sample("monthly_financials.csv", {
  month: ["date", ["period"]],
  revenue: ["currency", ["amount"]],
  expenses: ["currency", ["amount"]],
  new_customers: ["number", ["quantity"]],
});
Object.assign(financials.profiles[0], { granularity: "month", regular: true });
const inventory = sample("inventory_demand.csv", {
  date: ["date", ["period"]],
  units_demanded: ["number", ["quantity"]],
  lead_time_days: ["number", ["duration"]],
});
Object.assign(inventory.profiles[0], { granularity: "day", regular: true });
const amounts = sample(
  "sales_pipeline.csv",
  { deal: ["text", ["label"]], stage: ["category", ["group"]], amount: ["currency", ["amount"]], close_month: ["date", ["period"]] },
  ["win_probability"],
);

const stat = (ds: Dataset, c: string) => {
  const xs = ds.rows.map((r) => r[c]).filter((v): v is number => typeof v === "number");
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return { mean: m, sd: Math.sqrt(xs.reduce((a, v) => a + (v - m) ** 2, 0) / (xs.length - 1)), n: xs.length };
};

function samplesV2() {
  const rev = stat(financials.dataset, "revenue");
  const exp = stat(financials.dataset, "expenses");
  const dem = stat(inventory.dataset, "units_demanded");
  const compound: CompoundModel = {
    kind: "compound",
    demand: input("demand", "units_demanded", { type: "lognormal", mean: dem.mean, sd: dem.sd }, { unit: "units", timeUnit: "day", label: "Units demanded" }),
    leadTime: input("lead_time", "lead_time_days", { type: "empirical", column: "lead_time_days", discrete: true }, { unit: "days", round: true, label: "Lead time days" }),
    timeColumn: "date",
    dailyMethod: "block",
    serviceTarget: 0.95,
    paramUncertainty: "auto",
  };
  return [
    {
      name: "sales_pipeline",
      question: "What is the probability we close more than $400,000 this quarter?",
      data: pipeline,
      spec: base("weighted-pipeline", rowsModel({ window: { dateColumn: "close_month", end: "2026-12-31" } }), {
        target: { value: 400000, direction: "above" },
        assumptions: ["Deals tend to win or lose together a little (correlation 0.15). Set this to 0 to treat every deal as independent."],
      }),
      fits: [fitOf("amount", 24), fitOf("probability", 24, { column: "win_probability" })],
      expectFix: [] as string[],
    },
    {
      name: "project_estimates",
      question: "How likely are we to finish within 120 days?",
      data: projects,
      spec: base(
        "three-point-rollup",
        rowsModel({
          labelColumn: "task",
          amountColumn: undefined,
          probabilityColumn: undefined,
          lowColumn: "optimistic_days",
          modeColumn: "most_likely_days",
          highColumn: "pessimistic_days",
          dependence: { method: "factor", strength: 0.3, source: "default" },
          amountNoise: { cv: 0, discount: 0, source: "assumed" },
        }),
        { output: { label: "Total project duration", unit: "days" }, target: { value: 120, direction: "below" } },
      ),
      fits: [fitOf("three-point", 15, { source: "estimates" })],
      expectFix: [],
    },
    {
      name: "monthly_financials",
      question: "What will total profit be over the next 12 months?",
      data: financials,
      spec: base(
        "period-projection",
        varsModel(
          [
            input("revenue", "revenue", { type: "normal", mean: rev.mean, sd: rev.sd }, { unit: "currency" }),
            input("expenses", "expenses", { type: "normal", mean: exp.mean, sd: exp.sd }, { unit: "currency" }),
          ],
          "revenue - expenses",
          {
            horizon: 12,
            periodLabel: "month",
            dependence: { method: "copula", source: "data" },
            timeSeries: {
              timeColumn: "month",
              granularity: "month",
              series: ["revenue", "expenses"],
              trend: "auto",
              seasonality: "auto",
              residuals: "bootstrap",
              trendUncertainty: true,
            },
          },
        ),
        { assumptions: ["Growth is measured from your 36 months.", "Revenue and expenses stay linked as they were."] },
      ),
      fits: [
        fitOf("revenue", 36, { series: { trend: "loglinear", slopePerPeriod: 0.013, tStat: 12, seasonality: false, n: 36, reason: "grows" } }),
        fitOf("expenses", 36, { series: { trend: "loglinear", slopePerPeriod: 0.012, tStat: 11, seasonality: false, n: 36, reason: "grows" } }),
      ],
      expectFix: [],
    },
    {
      name: "inventory_demand",
      question: "What's the risk of a stockout if we hold 900 units?",
      data: inventory,
      spec: base("lead-time-demand", compound as unknown as ModelSpec["model"], {
        output: { label: "Demand during lead time", unit: "units" },
        target: { value: 900, direction: "above" },
      }),
      fits: [fitOf("demand", 120, { column: "units_demanded" }), fitOf("lead_time", 120, { column: "lead_time_days" })],
      expectFix: [],
    },
    {
      name: "uncertain_amount (sales_pipeline without win chances)",
      question: "What will the total amount be?",
      data: amounts,
      spec: base("uncertain-amount-rollup", rowsModel({ probabilityColumn: undefined, dependence: { method: "factor", strength: 0.3, source: "default" } })),
      fits: [fitOf("amount", 24)],
      expectFix: ["C-25"],
    },
  ];
}

describe("critique — the bundled samples under the v2 defaults", () => {
  it.each(samplesV2().map((s) => [s.name, s] as const))("%s raises no fix-severity findings except C-25 on uncertain-amount", (_n, s) => {
    const modelled = s.data.dataset.columns.filter((c) => s.data.profiles.find((p) => p.name === c)?.numeric);
    const fs = critique({
      spec: s.spec,
      dataset: s.data.dataset,
      profiles: s.data.profiles,
      prep: prepOf(s.data.dataset.rows.length, { outliers: detectOutliers(s.data.dataset, modelled) }),
      fits: s.fits,
      question: s.question,
    });
    expect(fs.filter((f) => f.severity === "fix").map((f) => f.id)).toEqual(s.expectFix);
    for (const f of fs) {
      expect(f.message.length).toBeGreaterThan(10);
      expect(f.message).not.toMatch(/undefined|NaN|\[object/);
    }
  });

  it("C-25 on uncertain-amount caps the grade at C; C-17 (owner column) on the projects sample is info", () => {
    const [, p, , , u] = samplesV2();
    const fu = critique({ spec: u.spec, dataset: u.data.dataset, profiles: u.data.profiles, prep: prepOf(24), fits: u.fits, question: u.question });
    expect(find(fu, "C-25")).toMatchObject({ severity: "fix", caps: "C" });
    const fp = critique({ spec: p.spec, dataset: p.data.dataset, profiles: p.data.profiles, prep: prepOf(15), fits: p.fits, question: p.question });
    expect(find(fp, "C-17")).toMatchObject({ severity: "info", key: "C-17:owner" });
    expect(find(fp, "C-17")?.caps).toBeUndefined();
  });
});

// ---------- the v1 audit cases ----------

function v1Pipeline(): ModelSpec {
  return {
    version: 1,
    template: "weighted-pipeline",
    title: "Weighted pipeline",
    explanation: "Each deal closes or it doesn't.",
    assumptions: ["Each deal wins or loses independently of the others."],
    model: { kind: "rows", labelColumn: "deal", amountColumn: "amount", probabilityColumn: "win_probability", threePointShape: "pert", probabilityMultiplier: 1,
      // v2 form of the v1 audit spec (what migrateSpec makes of amountCv 0.1 with no dependence)
      dependence: { method: "independent", source: "default" }, boundsMeaning: "absolute", estimateBias: 1, amountNoise: { cv: 0.1, discount: 0, source: "assumed" } },
    output: { label: "Total won amount", unit: "currency" },
    target: { value: 400000, direction: "above" },
    trials: 10000,
    seed: 42,
    parameters: [],
    prep: { ...defaultPrep(), duplicates: "keep" },
    context: { asOf: AS_OF, hints: [] },
    autoTrials: false,
  };
}

function v1Financials(): ModelSpec {
  const rev = stat(financials.dataset, "revenue");
  const exp = stat(financials.dataset, "expenses");
  return {
    version: 1,
    template: "period-projection",
    title: "Period projection",
    explanation: "e",
    assumptions: ["The next 12 months behave like the past 36: no new trend or one-off shocks.", "Profit each month is revenue minus expenses."],
    model: {
      kind: "variables",
      inputs: [
        input("revenue", "revenue", { type: "normal", mean: rev.mean, sd: rev.sd }),
        input("expenses", "expenses", { type: "normal", mean: exp.mean, sd: exp.sd }),
      ],
      expression: "revenue - expenses",
      horizon: 12,
      periodLabel: "month",
      aggregate: "sum",
      dependence: { method: "bootstrapRows", source: "default" },
      paramUncertainty: "off",
    },
    output: { label: "Total profit over 12 months", unit: "currency" },
    trials: 10000,
    seed: 42,
    parameters: [],
    prep: { ...defaultPrep(), duplicates: "keep" },
    context: { asOf: AS_OF, hints: [] },
    autoTrials: false,
  };
}

describe("critique — v1 audit cases", () => {
  const q = "What is the probability we close more than $400,000 this quarter?";

  it("a 70 in the probability column → C-06 (row and value named)", () => {
    const fs = run({ spec: v1Pipeline(), ...pipeline, question: q, prep: prepOf(24, { changed: [{ row: 1, column: "win_probability", from: 70, to: 0.7, reason: "rescaled" }] }) });
    const f = find(fs, "C-06")!;
    expect(f).toMatchObject({ severity: "fix", caps: "B", key: "C-06:win_probability" });
    expect(f.message).toContain("70");
    expect(f.message).toContain("row 2 (Globex expansion)");
  });

  it("a blank probability → C-03 with its expected-value impact and a fill fix", () => {
    const ds = { ...pipeline.dataset, rows: pipeline.dataset.rows.filter((_, i) => i !== 5) };
    const prep = prepOf(24, { rowsUsed: 23, excluded: [{ row: 5, column: "win_probability", reason: "missing", expectedImpact: 27750 }] });
    const fs = run({ spec: v1Pipeline(), dataset: ds, profiles: pipeline.profiles, prep, question: q });
    const f = find(fs, "C-03")!;
    expect(f.message).toContain("$27,750");
    expect(f.message).toContain("row 6");
    expect(f.fixes?.[0].label).toBe("Fill with typical value");
    // the spec carries a prep → the fix patches into it and leaves the rest intact
    const patched = applyPatch(v1Pipeline(), f.fixes![0].patch);
    expect(patched.prep).toMatchObject({ missing: "auto", outliers: "keep", columns: { win_probability: { missing: "impute-median" } } });
  });

  it("duplicated rows → C-09 (kept: worth fixing, with a remove fix; dropped: good to know)", () => {
    const kept = run({ spec: v1Pipeline(), ...pipeline, question: q, prep: prepOf(24, { duplicates: [{ row: 23, firstRow: 2, exact: true, action: "keep" }] }) });
    expect(find(kept, "C-09")).toMatchObject({ severity: "fix", key: "C-09:kept" });
    expect(find(kept, "C-09")!.fixes![0].patch).toEqual([{ path: "prep.duplicates", value: "drop" }]);
    const dropped = run({ spec: v1Pipeline(), ...pipeline, question: q, prep: prepOf(27, { rowsUsed: 24, duplicates: [24, 25, 26].map((row) => ({ row, firstRow: row - 20, exact: true, action: "drop" as const })) }) });
    expect(find(dropped, "C-09")).toMatchObject({ severity: "info", key: "C-09:dropped" });
    expect(find(dropped, "C-09")!.message).toMatch(/^3 rows were exact duplicates/);
  });

  it('"no trend" on monthly_financials → C-31 (and not a duplicate C-29), with an Include growth fix', () => {
    const fs = run({ spec: v1Financials(), ...financials, question: "What will total profit be over the next 12 months?" });
    const c31 = fs.filter((f) => f.id === "C-31");
    expect(c31.map((f) => f.key)).toEqual(["C-31:trend:revenue", "C-31:trend:expenses"]);
    expect(c31[0].message).toMatch(/^We said "The next 12 months behave like the past 36: no new trend or one-off shocks", but your data shows revenue growing by about \d/);
    expect(ids(fs)).not.toContain("C-29");
    const fix = c31[0].fixes![0];
    expect(fix.label).toBe("Include growth");
    const patched = applyPatch(v1Financials(), fix.patch);
    expect((patched.model as VariablesModel).timeSeries).toMatchObject({ timeColumn: "month", granularity: "month", series: ["revenue", "expenses"], trend: "auto" });
    expect(ids(run({ spec: patched, ...financials }))).not.toContain("C-31");
  });

  it('"this quarter" with no window applied → C-24 with a window fix (asOf 2026-11-29 → 2026-12-31)', () => {
    const fs = run({ spec: v1Pipeline(), ...pipeline, question: q });
    const f = find(fs, "C-24")!;
    expect(f).toMatchObject({ severity: "fix", key: "C-24:window" });
    expect(f.message).toContain("this quarter");
    expect(f.fixes![0].patch).toEqual([{ path: "model.window", value: { dateColumn: "close_month", end: "2026-12-31" } }]);
    expect(ids(run({ spec: applyPatch(v1Pipeline(), f.fixes![0].patch), ...pipeline, question: q }))).not.toContain("C-24");
  });

  it("v1 pipeline (ρ = 0) → C-20 with a link-a-little fix at the pipeline default 0.15", () => {
    const f = find(run({ spec: v1Pipeline(), ...pipeline, question: q }), "C-20")!;
    expect(f.key).toBe("C-20:rows");
    expect(f.fixes![0].patch).toEqual([{ path: "model.dependence", value: { method: "factor", strength: 0.15, source: "user" } }]);
  });
});

// ---------- result checks (C-16, C-26, C-30) and C-32 ----------

function resultOf(samples: number[], over: Partial<SimulationResult> = {}): SimulationResult {
  const sorted = [...samples].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.round(p * (sorted.length - 1))];
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return {
    trials: samples.length,
    samples: Float64Array.from(samples),
    stats: { mean, sd: 1, min: sorted[0], max: sorted[sorted.length - 1], p5: q(0.05), p10: q(0.1), p25: q(0.25), p50: q(0.5), p75: q(0.75), p90: q(0.9), p95: q(0.95), se: 0.01 },
    histogram: { edges: [0, 1], counts: [samples.length] },
    sensitivity: [],
    durationMs: 1,
    convergence: { seMean: 0.01, seP: 0.001, converged: true, extended: false },
    ...over,
  };
}
const uniformDraws = (n: number, lo: number, hi: number) => Array.from({ length: n }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / n);

describe("critique — result checks", () => {
  const single = (target?: number) => {
    const d = series("x", [5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    const spec = base("single-metric", varsModel([input("x", "x", { type: "normal", mean: 10, sd: 3, truncate: { lower: 0 } })], "x"), {
      output: { label: "x", unit: "number" },
      ...(target !== undefined ? { target: { value: target, direction: "above" as const } } : {}),
    });
    return { spec, ...d, fits: [fitOf("x", 10)] };
  };

  it("result checks only run with a result, and carry needsResult", () => {
    const s = single(1000);
    expect(ids(run(s)).filter((i) => (RESULT_CHECKS as readonly string[]).includes(i))).toEqual([]);
    const fs = run({ ...s, result: resultOf(uniformDraws(10000, 0, 20), { clipped: { x: 0.05 }, probability: 0 }) });
    for (const id of ["C-16", "C-26"]) expect(find(fs, id)?.needsResult).toBe(true);
  });

  it("C-16 clipping: > 1% of draws at a bound warns with a replay fix; ≤ 1% doesn't", () => {
    const s = single();
    const f = find(run({ ...s, result: resultOf(uniformDraws(1000, 0, 20), { clipped: { x: 0.034 } }) }), "C-16")!;
    expect(f).toMatchObject({ severity: "fix", caps: "B", key: "C-16:x", inputs: ["x"] });
    expect(f.message).toMatch(/^3\.4% of simulated x values hit zero/);
    expect(f.fixes?.[0].label).toBe("Replay your history instead");
    expect(ids(run({ ...s, result: resultOf(uniformDraws(1000, 0, 20), { clipped: { x: 0.009 } }) }))).not.toContain("C-16");
  });

  it("C-26 target outside [P0.1, P99.9] warns; inside doesn't", () => {
    const above = find(run({ ...single(25), result: resultOf(uniformDraws(10000, 0, 20), { probability: 0 }) }), "C-26")!;
    expect(above.severity).toBe("fix");
    expect(above.message).toMatch(/^Your target 25 is above almost every simulated future .* near 0%/);
    expect(above.message).toContain('"very unlikely"');
    const below = find(run({ ...single(-1), result: resultOf(uniformDraws(10000, 0, 20), { probability: 1 }) }), "C-26")!;
    expect(below.message).toMatch(/near 100%/);
    // the verdict follows the chance: near 100% reads as "almost certain", never "very unlikely" (data-context §9.1)
    expect(below.message).toContain('"almost certain"');
    expect(below.message).not.toContain("very unlikely");
    expect(ids(run({ ...single(15), result: resultOf(uniformDraws(10000, 0, 20), { probability: 0.25 }) }))).not.toContain("C-26");
  });

  it("C-30 convergence: half-width > 1 point → info with a run-more-trials fix; converged → nothing", () => {
    const s = single(10);
    const f = find(run({ ...s, result: resultOf(uniformDraws(2000, 0, 20), { probability: 0.5, probabilityCI: [0.478, 0.522], convergence: { seMean: 0.1, seP: 0.011, trialsForOnePt: 9604, converged: false, extended: false } }) }), "C-30")!;
    expect(f).toMatchObject({ severity: "info", needsResult: true });
    expect(f.message).toMatch(/with [\d,]+ simulated futures\. Run 10,000 for ±1 point\./);
    expect(f.fixes?.[0].patch).toEqual([{ path: "trials", value: 10000 }, { path: "autoTrials", value: true }]);
    expect(ids(run({ ...s, result: resultOf(uniformDraws(10000, 0, 20), { probability: 0.5, probabilityCI: [0.49, 0.51], convergence: { seMean: 0.1, seP: 0.005, converged: true, extended: false } }) }))).not.toContain("C-30");
  });

  it("C-32 probability clamped at 1 (info, names the rows); no multiplier above 1 → nothing", () => {
    const spec = base("weighted-pipeline", rowsModel({ probabilityMultiplier: 1.5 }), { target: { value: 400000, direction: "above" } });
    const f = find(run({ spec, ...pipeline }), "C-32")!;
    expect(f.severity).toBe("info");
    expect(f.message).toMatch(/×1\.5 win-chance adjustment, \d+ deals \(row/);
    expect(ids(run({ spec: base("weighted-pipeline", rowsModel()), ...pipeline }))).not.toContain("C-32");
  });
});

// ---------- one positive and one negative fixture per check ----------

describe("critique — per check", () => {
  const single = (values: (number | null)[], fit: Partial<FitReport> = {}, model: Partial<VariablesModel> = {}, opts: Parameters<typeof series>[2] = {}) => {
    const d = series("x", values, opts);
    const spec = base("single-metric", varsModel([input("x", "x", { type: "normal", mean: 10, sd: 2 })], "x", model), { output: { label: "x", unit: "number" } });
    return { spec, ...d, fits: [fitOf("x", values.filter((v) => v !== null).length, fit)] };
  };

  it("C-01 too little data: n < 3 critical, n < 8 warn, n < 30 with parameter uncertainty off warn", () => {
    const crit = single([5, 6]);
    expect(find(run(crit), "C-01")).toMatchObject({ caps: "C", severity: "fix" });
    const warn = single([5, 6, 7, 8, 9], {}, { paramUncertainty: "off" });
    const f = find(run(warn), "C-01")!;
    expect(f.message).toBe("Only 5 values for x. With this little history, the range shown is probably too narrow.");
    expect(f.fixes![0]).toEqual({ label: "Account for limited data", patch: [{ path: "model.paramUncertainty", value: "on" }] });
    const off20 = single(Array.from({ length: 20 }, (_, i) => i), { paramUncertainty: false }, { paramUncertainty: "off" });
    expect(find(run(off20), "C-01")?.caps).toBe("B");
    const fixed = { ...off20, spec: applyPatch(off20.spec, find(run(off20), "C-01")!.fixes![0].patch) };
    expect(ids(run(fixed))).not.toContain("C-01");
    expect(ids(run(single(Array.from({ length: 20 }, (_, i) => i))))).not.toContain("C-01"); // auto → on under 30
    expect(ids(run(single(Array.from({ length: 40 }, (_, i) => i), {}, { paramUncertainty: "off" })))).not.toContain("C-01");
  });

  const projection = (values: number[], ts: Partial<NonNullable<VariablesModel["timeSeries"]>> = {}, model: Partial<VariablesModel> = {}, fit: Partial<FitReport> = {}) => {
    const d = series("sales", values, { months: true, type: "currency", roles: ["amount"] });
    const spec = base(
      "period-projection",
      varsModel([input("sales", "sales", { type: "normal", mean: 100, sd: 10 }, { unit: "currency" })], "sales", {
        horizon: 6,
        periodLabel: "month",
        timeSeries: { timeColumn: "month", granularity: "month", series: ["sales"], trend: "auto", seasonality: "auto", residuals: "bootstrap", trendUncertainty: true, ...ts },
        ...model,
      }),
    );
    return { spec, ...d, fits: [fitOf("sales", values.length, { column: "sales", ...fit })] };
  };
  const flat = (n: number) => Array.from({ length: n }, (_, i) => 100 + 5 * noise(i));
  const growing = (n: number) => Array.from({ length: n }, (_, i) => 100 * 1.03 ** i * (1 + 0.01 * noise(i)));

  it("C-02 too short for a trend", () => {
    expect(find(run(projection(flat(6), {}, { horizon: 2 })), "C-02")?.message).toMatch(/^With only 6 months of history/);
    expect(ids(run(projection(flat(12))))).not.toContain("C-02");
    expect(ids(run(projection(flat(6), { trend: "none" }, { horizon: 2 })))).not.toContain("C-02");
  });

  it("C-03 missing values: > 30% critical, > 5% warn, none → nothing", () => {
    const vals = Array.from({ length: 10 }, (_, i) => (i < 4 ? null : i));
    expect(find(run(single(vals)), "C-03")).toMatchObject({ caps: "C", key: "C-03:x" });
    const some = Array.from({ length: 20 }, (_, i) => (i < 2 ? null : i));
    expect(find(run(single(some)), "C-03")).toMatchObject({ caps: "B" });
    expect(find(run(single(some)), "C-03")!.message).toMatch(/^2 of 20 values of x are blank \(10%\)/);
    expect(ids(run(single(Array.from({ length: 20 }, (_, i) => i))))).not.toContain("C-03");
  });

  it("C-04 influential outlier: moves the result by > 10%, offers leave-out and cap; capped or small → nothing", () => {
    const vals = [...Array.from({ length: 20 }, (_, i) => 10 + i), 150];
    const o = { row: 20, column: "x", value: 150, z: 9, extreme: true, action: "keep" as const };
    const fs = run({ ...single(vals), prep: prepOf(21, { outliers: [o] }) });
    const f = find(fs, "C-04")!;
    expect(f.message).toMatch(/^x has an unusual value \(150 on row 21\) that moves the result by about 3\d%/);
    expect(f.fixes!.map((x) => x.label)).toEqual(["Leave it out", "Cap it"]); // one value: singular labels
    expect(f.fixes![0].patch).toEqual([{ path: "prep.columns", value: { x: { excludeRows: [20] } } }]);
    expect(ids(fs)).not.toContain("C-05");
    expect(ids(run({ ...single(vals), prep: prepOf(21, { outliers: [{ ...o, action: "cap" }] }) }))).not.toContain("C-04");
    const many = [...Array.from({ length: 200 }, (_, i) => 10 + (i % 20)), 150];
    expect(ids(run({ ...single(many), prep: prepOf(201, { outliers: [{ ...o, row: 200 }] }) }))).not.toContain("C-04");
  });

  it("C-05 magnitude typo: > 10 × p95 and |z| > 3.5", () => {
    const vals = [...Array.from({ length: 20 }, (_, i) => 1 + i), 500];
    const fs = run({ ...single(vals), prep: prepOf(21, { outliers: [{ row: 20, column: "x", value: 500, z: 66, extreme: true, action: "keep" }] }) });
    expect(find(fs, "C-05")).toMatchObject({ key: "C-05:x:20", caps: "B" });
    expect(find(fs, "C-05")!.message).toMatch(/^500 in x \(row 21\) is over 10 times the typical value\. Is there an extra zero/);
    expect(ids(fs)).not.toContain("C-04");
    expect(ids(run({ ...single(vals), prep: prepOf(21, { outliers: [{ row: 20, column: "x", value: 500, z: 3, extreme: false, action: "keep" }] }) }))).not.toContain("C-05");
  });

  it("C-06 also fires from the profile's scaleMix when prep recorded no rescale (once)", () => {
    const q = "What is the probability we close more than $400,000 this quarter?";
    const rows = pipeline.dataset.rows.map((r, i) => (i === 0 ? { ...r, win_probability: 70 } : r));
    const dataset = { ...pipeline.dataset, rows };
    const profiles = pipeline.profiles.map((p) => (p.name === "win_probability" ? { ...p, scaleMix: { fractions: 23, percents: 1, invalid: 0 } } : p));
    const fs = run({ spec: v1Pipeline(), dataset, profiles, question: q, prep: prepOf(24, { changed: [] }) });
    const c06 = fs.filter((f) => f.id === "C-06");
    expect(c06).toHaveLength(1);
    expect(c06[0]).toMatchObject({ severity: "fix", caps: "B", key: "C-06:win_probability", inputs: ["win_probability"] });
    expect(c06[0].message).toContain("70");
    expect(c06[0].message).toContain("row 1 (Acme Corp renewal)");
    // prep's rescale and the profile agree → still exactly one C-06
    const both = run({ spec: v1Pipeline(), dataset: pipeline.dataset, profiles, question: q, prep: prepOf(24, { changed: [{ row: 0, column: "win_probability", from: 70, to: 0.7, reason: "rescaled" }] }) });
    expect(both.filter((f) => f.id === "C-06")).toHaveLength(1);
    // a clean scaleMix (no percents) or a mostly-percent column doesn't fire
    const clean = pipeline.profiles.map((p) => (p.name === "win_probability" ? { ...p, scaleMix: { fractions: 24, percents: 0, invalid: 0 } } : p));
    expect(ids(run({ spec: v1Pipeline(), ...pipeline, profiles: clean, question: q }))).not.toContain("C-06");
    const pct = pipeline.profiles.map((p) => (p.name === "win_probability" ? { ...p, scaleMix: { fractions: 2, percents: 22, invalid: 0 } } : p));
    expect(ids(run({ spec: v1Pipeline(), ...pipeline, profiles: pct, question: q }))).not.toContain("C-06");
  });

  it("C-06 mixed scale: a few rescaled values warn; a whole-column percent scale doesn't", () => {
    const all = pipeline.dataset.rows.map((_, row) => ({ row, column: "win_probability", from: 50, to: 0.5, reason: "rescaled" as const }));
    expect(ids(run({ spec: base("weighted-pipeline", rowsModel({ window: { dateColumn: "close_month", end: "2026-12-31" } })), ...pipeline, prep: prepOf(24, { changed: all }) }))).not.toContain("C-06");
  });

  const threePoint = (rows: CellValue[][]) => {
    const d = makeDataset(
      "p",
      [
        { name: "task", type: "text", roles: ["label"] },
        { name: "low", type: "number", roles: ["low"] },
        { name: "likely", type: "number", roles: ["mode"] },
        { name: "high", type: "number", roles: ["high"] },
      ],
      rows,
    );
    const spec = base(
      "three-point-rollup",
      rowsModel({ labelColumn: "task", amountColumn: undefined, probabilityColumn: undefined, lowColumn: "low", modeColumn: "likely", highColumn: "high", dependence: { method: "factor", strength: 0.3, source: "default" } }),
      { output: { label: "Total", unit: "days" } },
    );
    return { spec, ...d };
  };

  it("C-07 inconsistent three-point (from the prep report or the data)", () => {
    const ok = threePoint([["A", 1, 2, 3], ["B", 2, 3, 5]]);
    expect(ids(run(ok))).not.toContain("C-07");
    const bad = threePoint([["A", 1, 2, 3], ["B", 2, 6, 5]]);
    expect(find(run(bad), "C-07")!.message).toMatch(/^Row 2 \(B\): the most likely value isn't between the low and high/);
    expect(find(run({ ...ok, prep: prepOf(2, { changed: [{ row: 0, column: "low", from: 3, to: 1, reason: "swapped" }] }) }), "C-07")).toBeDefined();
  });

  it("C-08 impossible sign: negative amount warns; a profit column may be negative", () => {
    const amt = series("amount", [10, 20, -5, 30], { type: "currency", roles: ["amount"] });
    const spec = base("single-metric", varsModel([input("amount", "amount", { type: "normal", mean: 10, sd: 2 })], "amount"));
    const f = find(run({ spec, ...amt }), "C-08")!;
    expect(f.message).toMatch(/^amount has negative values \(row 3\)/);
    expect(f.fixes![0].patch).toEqual([{ path: "prep.columns", value: { amount: { excludeRows: [2] } } }]);
    const profit = series("profit", [10, 20, -5, 30], { type: "currency", roles: ["amount"] });
    const spec2 = base("single-metric", varsModel([input("profit", "profit", { type: "normal", mean: 10, sd: 2 })], "profit"));
    expect(ids(run({ spec: spec2, ...profit }))).not.toContain("C-08");
  });

  it("C-09 a key with two different rows warns; no duplicates → nothing", () => {
    const fs = run({ spec: v1Pipeline(), ...pipeline, prep: prepOf(24, { duplicates: [{ row: 10, firstRow: 0, exact: false, action: "keep" }] }) });
    expect(find(fs, "C-09")!.message).toMatch(/^There are two different rows for Massive Dynamic/);
    expect(ids(run({ spec: v1Pipeline(), ...pipeline }))).not.toContain("C-09");
  });

  it("C-10 scenario probabilities that don't add up to 100%", () => {
    const d = series("x", [1, 2, 3]);
    const mk = (a: number, b: number) =>
      base(
        "single-metric",
        varsModel(
          [
            input("p_good", undefined, { type: "constant", value: a }),
            input("p_bad", undefined, { type: "constant", value: b }),
            input("good", undefined, { type: "normal", mean: 100, sd: 10 }),
            input("bad", undefined, { type: "normal", mean: 20, sd: 5 }),
          ],
          "p_good * good + p_bad * bad",
        ),
      );
    expect(find(run({ spec: mk(0.6, 0.6), ...d }), "C-10")).toMatchObject({ caps: "C" });
    expect(find(run({ spec: mk(0.6, 0.6), ...d }), "C-10")!.message).toContain("120%");
    expect(ids(run({ spec: mk(0.6, 0.4), ...d }))).not.toContain("C-10");
  });

  it("C-11 poor fit on a key input → replay-history fix", () => {
    const s = single(Array.from({ length: 40 }, (_, i) => i), { gof: { verdict: "poor" } });
    const f = find(run(s), "C-11")!;
    expect(f.fixes![0].label).toBe("Replay your history instead");
    expect(f.fixes![0].patch).toEqual([
      { path: "model.inputs.0.dist", value: { type: "empirical", column: "x" } },
      { path: "model.inputs.0.fitMode", value: "empirical" },
    ]);
    expect(ids(run(single(Array.from({ length: 40 }, (_, i) => i))))).not.toContain("C-11");
  });

  it("C-12 empirical input summed over a horizon or a target beyond the history (info)", () => {
    const d = series("x", Array.from({ length: 40 }, (_, i) => i));
    const emp = (over: Partial<VariablesModel>, target?: number) =>
      base("single-metric", varsModel([input("x", "x", { type: "empirical", column: "x" })], "x", over), target ? { target: { value: target, direction: "above" } } : {});
    expect(find(run({ spec: emp({ horizon: 12 }), ...d }), "C-12")).toMatchObject({ severity: "info" });
    expect(find(run({ spec: emp({}, 100), ...d }), "C-12")!.message).toMatch(/^Your target 100 is outside every x/);
    expect(ids(run({ spec: emp({}, 20), ...d }))).not.toContain("C-12");
  });

  it("C-13 irregular time axis is critical", () => {
    const p = projection(flat(24));
    const irregular = p.profiles.map((x) => (x.name === "month" ? { ...x, regular: false } : x));
    expect(find(run({ ...p, profiles: irregular }), "C-13")).toMatchObject({ caps: "C", key: "C-13:month" });
    expect(ids(run(p))).not.toContain("C-13");
    // the prepared spacing counts too
    expect(ids(run({ ...p, prep: prepOf(24, { timeColumn: "month", regular: false }) }))).toContain("C-13");
  });

  it("C-13 does not fire for a period index (granularity 'irregular', regular, calendar false: ADR 0006)", () => {
    const p = projection(flat(24));
    const index = p.profiles.map((x) => (x.name === "month" ? { ...x, granularity: "irregular" as const, regular: true, calendar: false } : x));
    expect(ids(run({ ...p, profiles: index, prep: prepOf(24, { timeColumn: "month", granularity: "irregular", regular: true, calendar: false }) }))).not.toContain("C-13");
  });

  it("C-14 extrapolation: h > n/2 warn, h > n critical", () => {
    expect(find(run(projection(flat(12), {}, { horizon: 8 })), "C-14")).toMatchObject({ caps: "B" });
    const crit = find(run(projection(flat(12), {}, { horizon: 30 })), "C-14")!;
    expect(crit).toMatchObject({ caps: "C" });
    expect(crit.message).toBe("You're projecting 30 months from 12 months of history; treat the far end as a rough guide.");
    expect(crit.fixes![0]).toEqual({ label: "Project 6 months instead", patch: [{ path: "model.horizon", value: 6 }] });
    expect(ids(run(projection(flat(12), {}, { horizon: 4 })))).not.toContain("C-14");
  });

  it("C-15 seasonality without two full cycles (knob on, or a seasonal hint)", () => {
    expect(find(run(projection(flat(18), { seasonality: "on" })), "C-15")!.fixes![0].label).toBe("Turn seasons off");
    const hinted = projection(flat(18));
    hinted.spec.context!.hints = [{ kind: "seasonality", on: true, id: "chip:seasonal", text: "t", source: "chip", chip: "seasonal", applied: true }];
    expect(find(run(hinted), "C-15")!.message).toMatch(/^Your notes say the business is seasonal, but 18 months isn't enough/);
    expect(ids(run(projection(flat(30), { seasonality: "on" })))).not.toContain("C-15");
  });

  it("C-17 serial tasks with an owner column (info); none without one", () => {
    const tp = threePoint([["A", 1, 2, 3], ["B", 2, 3, 5]]);
    expect(ids(run(tp))).not.toContain("C-17");
  });

  const pair = (b: (a: number, i: number) => number, model: Partial<VariablesModel> = {}, names: [string, string] = ["revenue", "expenses"]) => {
    const n = 36;
    const a = Array.from({ length: n }, (_, i) => 1000 + 10 * i + 50 * noise(i));
    const d = makeDataset(
      "f",
      [
        { name: "month", type: "date", roles: ["period"] },
        { name: names[0], type: "currency", roles: ["amount"] },
        { name: names[1], type: "currency", roles: ["amount"] },
      ],
      a.map((v, i) => [monthAt(i), v, b(v, i)]),
    );
    Object.assign(d.profiles[0], { granularity: "month", regular: true });
    const spec = base(
      "period-projection",
      varsModel(
        [input(names[0], names[0], { type: "normal", mean: 1000, sd: 100 }, { unit: "currency" }), input(names[1], names[1], { type: "normal", mean: 800, sd: 80 }, { unit: "currency" })],
        `${names[0]} - ${names[1]}`,
        {
          horizon: 6,
          periodLabel: "month",
          timeSeries: { timeColumn: "month", granularity: "month", series: [...names], trend: "auto", seasonality: "auto", residuals: "bootstrap", trendUncertainty: true },
          ...model,
        },
      ),
    );
    return { spec, ...d };
  };
  const linkedB = (v: number, i: number) => 0.8 * v + 5 * noise(i, 3);
  const freeB = (_v: number, i: number) => 800 + 8 * i + 40 * noise(i, 7);

  it("C-18 fragile difference (info) when residuals are linked > 0.8", () => {
    expect(find(run(pair(linkedB, { dependence: { method: "copula", source: "data" } })), "C-18")).toMatchObject({ severity: "info" });
    expect(ids(run(pair(freeB)))).not.toContain("C-18");
  });

  it("C-19 a stock column summed over the horizon → use the value at the end", () => {
    const d = series("cash_balance", flat(24), { months: true, type: "currency", roles: ["amount"] });
    const spec = base("period-projection", varsModel([input("cash", "cash_balance", { type: "normal", mean: 100, sd: 5 })], "cash", { horizon: 6, periodLabel: "month" }));
    const f = find(run({ spec, ...d }), "C-19")!;
    expect(f.fixes![0]).toEqual({ label: "Use the value at the end", patch: [{ path: "model.aggregate", value: "last" }] });
    const sales = series("sales", flat(24), { months: true, type: "currency", roles: ["amount"] });
    const spec2 = base("period-projection", varsModel([input("sales", "sales", { type: "normal", mean: 100, sd: 5 })], "sales", { horizon: 6, periodLabel: "month" }));
    expect(ids(run({ spec: spec2, ...sales }))).not.toContain("C-19");
  });

  it("C-20 a material pair drawn independently → keep-linked fix; copula or the user's choice → nothing", () => {
    const fs = run(pair(linkedB));
    const f = find(fs, "C-20")!;
    expect(f.message).toMatch(/^Revenue and expenses move together in your history/);
    expect(f.fixes!.map((x) => x.label)).toEqual(["Keep them linked", "Treat as independent"]);
    const linked = pair(linkedB);
    expect(ids(run({ ...linked, spec: applyPatch(linked.spec, f.fixes![0].patch) }))).not.toContain("C-20");
    expect(ids(run({ ...linked, spec: applyPatch(linked.spec, f.fixes![1].patch) }))).not.toContain("C-20");
    expect(ids(run(pair(freeB)))).not.toContain("C-20");
  });

  it("C-20 on rows: ρ = 0 warns; the v2 default doesn't", () => {
    const indep = base("weighted-pipeline", rowsModel({ dependence: { method: "independent", source: "default" }, window: { dateColumn: "close_month", end: "2026-12-31" } }));
    expect(find(run({ spec: indep, ...pipeline }), "C-20")).toMatchObject({ key: "C-20:rows" });
    expect(ids(run({ spec: base("weighted-pipeline", rowsModel()), ...pipeline }))).not.toContain("C-20");
  });

  it("C-21 an inconsistent correlation matrix (KAT-5.2a) is repaired; a valid one isn't", () => {
    const R = [[1, 1, 0], [1, 1, 1], [0, 1, 1]];
    const { matrix } = nearestCorrelation(R);
    const want = [[1, 0.7607, 0.1573], [0.7607, 1, 0.7607], [0.1573, 0.7607, 1]];
    matrix.forEach((r, i) => r.forEach((x, j) => expect(x).toBeCloseTo(want[i][j], 4)));
    const p = pair(freeB);
    const withMatrix = (spearman: number[][]) =>
      ({ ...p, spec: { ...p.spec, model: { ...(p.spec.model as VariablesModel), dependence: { method: "copula", source: "user", matrix: { ids: ["a", "b", "c"], spearman } } } } }) as typeof p;
    expect(find(run(withMatrix(R)), "C-21")).toMatchObject({ severity: "info" });
    expect(ids(run(withMatrix([[1, 0.3, 0.2], [0.3, 1, 0.1], [0.2, 0.1, 1]])))).not.toContain("C-21");
  });

  const compoundOf = (days: number, lead: (i: number) => number, method: CompoundModel["dailyMethod"] = "block") => {
    const d = makeDataset(
      "inv",
      [
        { name: "date", type: "date", roles: ["period"] },
        { name: "units_demanded", type: "number", roles: ["quantity"] },
        { name: "lead_time_days", type: "number", roles: ["duration"] },
      ],
      Array.from({ length: days }, (_, i) => [`2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`, 50 + Math.round(10 * noise(i)), lead(i)]),
    );
    Object.assign(d.profiles[0], { granularity: "day", regular: true });
    const m: CompoundModel = {
      kind: "compound",
      demand: input("demand", "units_demanded", { type: "normal", mean: 50, sd: 10 }, { unit: "units", timeUnit: "day" }),
      leadTime: input("lead_time", "lead_time_days", { type: "empirical", column: "lead_time_days", discrete: true }, { unit: "days" }),
      timeColumn: "date",
      dailyMethod: method,
      serviceTarget: 0.95,
      paramUncertainty: "auto",
    };
    return { spec: base("lead-time-demand", m as unknown as ModelSpec["model"], { output: { label: "Demand", unit: "units" } }), ...d };
  };

  it("C-22 lead time > n/4 under block sampling", () => {
    const f = find(run(compoundOf(20, (i) => 12 + (i % 4))), "C-22")!;
    expect(f.fixes![0].patch).toEqual([{ path: "model.dailyMethod", value: "ar1" }]);
    expect(ids(run(compoundOf(120, (i) => 12 + (i % 4))))).not.toContain("C-22");
    expect(ids(run(compoundOf(20, (i) => 12 + (i % 4), "iid")))).not.toContain("C-22");
  });

  it("C-23 a per-order lead time repeated on daily rows (info)", () => {
    expect(find(run(compoundOf(120, (i) => 12 + (Math.floor(i / 6) % 4))), "C-23")).toMatchObject({ severity: "info", key: "C-23:lead_time_days" });
    expect(ids(run(compoundOf(120, (i) => 12 + (i % 4))))).not.toContain("C-23");
  });

  it("C-24 a window with no date column → warn without a fix; with a window applied → nothing", () => {
    const noDate = makeDataset(
      "p",
      [
        { name: "deal", type: "text", roles: ["label"] },
        { name: "amount", type: "currency", roles: ["amount"] },
        { name: "win_probability", type: "probability", roles: ["probability"] },
      ],
      [["A", 1000, 0.5], ["B", 2000, 0.4]],
    );
    const f = find(run({ spec: base("weighted-pipeline", rowsModel()), ...noDate, question: "Will we close $2k by March?" }), "C-24")!;
    expect(f.message).toBe("You asked about by march, but there's no date column, so we counted every deal. Add a date column to your file to count only that window.");
    expect(f.fixes).toBeUndefined();
    const withWindow = base("weighted-pipeline", rowsModel({ window: { dateColumn: "close_month", end: "2026-12-31" } }));
    expect(ids(run({ spec: withWindow, ...pipeline, question: "this quarter" }))).not.toContain("C-24");
  });

  it("C-25 only when the spread is assumed", () => {
    const learned = base("uncertain-amount-rollup", rowsModel({ probabilityColumn: undefined, amountNoise: { cv: 0.12, discount: 0, source: "data" } }));
    expect(ids(run({ spec: learned, ...amounts }))).not.toContain("C-25");
  });

  it("C-27 units: money ± units in the formula, or a target in days for a money result, is critical", () => {
    const d = makeDataset(
      "f",
      [
        { name: "revenue", type: "currency", roles: ["amount"] },
        { name: "orders", type: "number", roles: ["quantity"] },
        { name: "expenses", type: "currency", roles: ["amount"] },
      ],
      [[100, 5, 80], [120, 6, 90]],
    );
    d.profiles[1].unit = "units";
    const mk = (expr: string) =>
      base(
        "single-metric",
        varsModel(
          [
            input("revenue", "revenue", { type: "normal", mean: 100, sd: 10 }),
            input("orders", "orders", { type: "normal", mean: 5, sd: 1 }),
            input("expenses", "expenses", { type: "normal", mean: 80, sd: 8 }),
          ],
          expr,
        ),
      );
    const f = find(run({ spec: mk("revenue + orders"), ...d }), "C-27")!;
    expect(f).toMatchObject({ caps: "C", key: "C-27:expr" });
    expect(f.message).toBe("revenue is in money but orders is in units, so they can't be added or compared. Convert one of them, or change the formula.");
    expect(ids(run({ spec: mk("revenue - expenses"), ...d }))).not.toContain("C-27");
    expect(ids(run({ spec: mk("max(revenue, expenses) - 2 * expenses"), ...d }))).not.toContain("C-27");
    expect(ids(run({ spec: mk("revenue / orders * orders - expenses"), ...d }))).not.toContain("C-27");
    expect(find(run({ spec: mk("min(revenue, orders)"), ...d }), "C-27")).toBeDefined();
    const days = { ...mk("revenue - expenses"), target: { value: 120, direction: "below" as const } };
    expect(find(run({ spec: days, ...d, question: "Will it be under 120 days?" }), "C-27")?.key).toBe("C-27:target");
    const money = { ...mk("revenue - expenses"), target: { value: 120, direction: "above" as const } };
    expect(ids(run({ spec: money, ...d, question: "Will we beat $120?" }))).not.toContain("C-27");
  });

  it("C-27 units/day × days = units passes", () => {
    const c = compoundOf(120, (i) => 12 + (i % 4));
    expect(ids(run({ ...c, question: "What's the risk of a stockout if we hold 900 units?", spec: { ...c.spec, target: { value: 900, direction: "above" } } }))).not.toContain("C-27");
  });

  it("C-28 a question finer than the data", () => {
    const p = projection(flat(24));
    expect(find(run({ ...p, question: "What will sales be over the next 6 weeks?" }), "C-28")!.message).toBe(
      "Your data is monthly, so we can't answer week by week. We used 6 months instead; load weekly data for a finer answer.",
    );
    expect(ids(run({ ...p, question: "What will sales be over the next 6 months?" }))).not.toContain("C-28");
  });

  it("C-29 trend turned off while the data grows → Include growth; auto → nothing", () => {
    const off = projection(growing(24), { trend: "none" });
    const f = find(run(off), "C-29")!;
    expect(f.message).toMatch(/^sales grows by about 3(\.0)?% per month, but the model ignores growth/);
    expect(f.fixes![0]).toEqual({ label: "Include growth", patch: [{ path: "model.timeSeries.trend", value: "auto" }] });
    expect(ids(run(projection(growing(24))))).not.toContain("C-29");
    expect(ids(run(projection(flat(24), { trend: "none" })))).not.toContain("C-29");
  });

  it("C-31 'independent' stated while the data links them (replaces C-20)", () => {
    const p = pair(linkedB);
    p.spec.assumptions = ["The inputs don't move together much in your data, so each is drawn on its own."];
    const fs = run(p);
    expect(find(fs, "C-31")!.message).toMatch(/^We said "The inputs don't move together much in your data, so each is drawn on its own", but revenue and expenses move together/);
    expect(ids(fs)).not.toContain("C-20");
  });

  it("C-31 'bell curve' stated while replaying history; a growth hint the data doesn't support", () => {
    const s = single(Array.from({ length: 40 }, (_, i) => i));
    s.spec.assumptions = ["Each value follows a bell curve."];
    expect(ids(run(s))).not.toContain("C-31");
    (s.spec.model as VariablesModel).inputs[0].dist = { type: "empirical", column: "x" };
    expect(find(run(s), "C-31")?.key).toBe("C-31:bell");

    const p = projection(flat(24));
    p.spec.context!.hints = [{ kind: "trend", expect: "growth", id: "chip:growsOverTime", text: "Check for growth over time.", source: "chip", chip: "growsOverTime", applied: true }];
    const f = find(run(p), "C-31")!;
    expect(f.message).toBe("Your notes say values grow, but we don't see clear growth in sales.");
    expect(f.fixes!.map((x) => x.label)).toEqual(["Follow the data", "Include growth anyway"]);
    expect(f.fixes![0].patch).toEqual([{ path: "context.hints.0.dismissed", value: true }]);
    const g = projection(growing(24));
    g.spec.context = p.spec.context;
    expect(ids(run(g))).not.toContain("C-31");
  });
});

describe("critique — contract", () => {
  it("orders critical first, keys are unique, fixes ≤ 2, severity matches caps", () => {
    const v1 = v1Financials();
    (v1.model as VariablesModel).horizon = 80;
    const fs = run({ spec: v1, ...financials, question: "What will profit be over the next 80 weeks?" });
    expect(fs[0].caps).toBe("C");
    const ranks = fs.map((f) => (f.caps === "C" ? 0 : f.severity === "fix" ? 1 : 2));
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    expect(new Set(fs.map((f) => f.key)).size).toBe(fs.length);
    for (const f of fs) {
      expect(f.fixes?.length ?? 0).toBeLessThanOrEqual(2);
      expect(f.severity === "info" ? f.caps === undefined : f.caps !== undefined).toBe(true);
      expect(f.needsResult).toBeUndefined();
    }
  });

  it("never mutates its inputs and is deterministic", () => {
    const spec = v1Pipeline();
    const snap = JSON.stringify(spec);
    const a = run({ spec, ...pipeline, question: "this quarter" });
    const b = run({ spec, ...pipeline, question: "this quarter" });
    expect(JSON.stringify(spec)).toBe(snap);
    expect(a).toEqual(b);
  });

  it("every fix patch applies to the raw spec and its paths exist afterwards", () => {
    const fs = [
      ...run({ spec: v1Pipeline(), ...pipeline, question: "this quarter", prep: prepOf(24, { duplicates: [{ row: 23, firstRow: 2, exact: true, action: "keep" }] }) }),
      ...run({ spec: v1Financials(), ...financials }),
    ];
    for (const f of fs)
      for (const x of f.fixes ?? []) {
        const target = f.id === "C-31" || f.id === "C-29" ? v1Financials() : v1Pipeline();
        const patched = applyPatch(target, x.patch);
        for (const p of x.patch) expect(getAtPath(patched, p.path)).toEqual(p.value);
      }
  });

  it("lists the implemented checks: 29 without a result, 3 that need one, 32 in all", () => {
    expect(CRITIC_CHECKS).toHaveLength(29);
    expect(RESULT_CHECKS).toEqual(["C-16", "C-26", "C-30"]);
    expect(new Set([...CRITIC_CHECKS, ...RESULT_CHECKS]).size).toBe(32);
  });

  it("profiles without a numeric section don't break it", () => {
    const empty: { dataset: Dataset; profiles: ColumnProfile[] } = { dataset: { name: "e", columns: [], rows: [], warnings: [] }, profiles: [] };
    expect(run({ spec: base("weighted-pipeline", rowsModel()), ...empty })).toBeInstanceOf(Array);
  });
});
