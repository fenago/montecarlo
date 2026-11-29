/**
 * End-to-end audit regressions (docs/research/model-audit.md; robust-modeling.md §13 "Regressions against the audit").
 * Every case runs the real chain the app runs, on the bundled samples:
 *   parseText → profileDataset → prepare (proposal) → proposeModel → validateSpec
 *     → migrateSpec → prepareForSpec (the worker's run path) → simulate (→ validateModel)
 * so a regression anywhere in the data layer, the proposer or the engine shows up here as a wrong answer, not just as a
 * wrong field. Seeds are the proposer's (fixed), so every number is reproducible.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseText } from "../data/parse";
import { prepare, prepareForSpec } from "../data/prepare";
import { profileDataset } from "../data/profile";
import { interpretNotes } from "./hints";
import { defaultPrep, defaultTimePrefs, migrateSpec } from "./migrate";
import { proposeModel } from "./propose";
import { normCdf } from "./distributions";
import { expectedRowsTotal, simulate, widenThreePoint } from "./simulate";
import { setAtPath, validateSpec } from "./spec";
import { validateModel } from "./validate";
import { execAssess } from "./worker";
import type { CompoundModel, DataContext, Dataset, ModelSpec, PrepOptions, Proposal, RowsModel, SimulationResult, VariablesModel } from "./types";

const AS_OF = "2026-11-29";

function csv(file: string): string {
  return readFileSync(resolve(__dirname, "../../public/samples", file), "utf8");
}

interface Chain {
  raw: Dataset;
  proposal: Proposal;
  spec: ModelSpec;
}

/** Upload → Data step → Propose, exactly as the app does it (proposal-time prep with the context's options). */
function propose(text: string, name: string, question: string, opts: { notes?: string; prep?: Partial<PrepOptions> } = {}): Chain {
  const raw = parseText(text, name);
  const notes = opts.notes ?? "";
  const hints = notes ? interpretNotes(notes, profileDataset(raw), AS_OF) : [];
  const context: DataContext = { notes, hints, columns: [], prep: { ...defaultPrep(), ...opts.prep }, time: defaultTimePrefs(), asOf: AS_OF };
  const { dataset, report } = prepare(raw, { prep: context.prep, hints });
  const profiles = profileDataset(dataset);
  const proposal = proposeModel(question, dataset, profiles, context, report);
  const v = validateSpec(proposal.spec, profiles);
  if (!v.ok) throw new Error(v.errors.join("\n"));
  return { raw, proposal, spec: proposal.spec };
}

/** The worker's `run` path (worker.ts execRun): migrate → prepareForSpec on the RAW upload → simulate. */
function run(spec: ModelSpec, raw: Dataset): SimulationResult & { prepared: Dataset } {
  const canon = migrateSpec(spec);
  const { dataset } = prepareForSpec(raw, canon);
  return { ...simulate(canon, dataset), prepared: dataset };
}

/** The worker's `assess` path. */
function assess(spec: ModelSpec, raw: Dataset) {
  const canon = migrateSpec(spec);
  const { dataset } = prepareForSpec(raw, canon);
  return validateModel(canon, dataset);
}

const withTarget = (spec: ModelSpec, value: number, direction: "above" | "below"): ModelSpec => ({ ...spec, target: { value, direction } });
const shareAbove = (s: Float64Array, v: number) => s.reduce((n, x) => n + (x > v ? 1 : 0), 0) / s.length;
const shareBelow = (s: Float64Array, v: number) => s.reduce((n, x) => n + (x < v ? 1 : 0), 0) / s.length;
/** 4 binomial SEs (robust-modeling.md §13: statistical tests assert within 4 SE). */
const se4 = (p: number, n: number) => 4 * Math.sqrt(Math.max(p * (1 - p), 1 / n) / n);

const PIPELINE_Q = "What's the chance we close more than $400,000 this quarter?";
const PIPELINE_ALL_Q = "What's the chance the whole pipeline brings in more than $400,000?";

/** monthly_financials split at the 2025 boundary: header + the 2023–24 rows, and the actual 2025 profit total. */
function financialsHoldout(): { train: string; actual2025: number } {
  const lines = csv("monthly_financials.csv").trim().split(/\r?\n/);
  const header = lines[0].split(",");
  const [ri, ei] = [header.indexOf("revenue"), header.indexOf("expenses")];
  const train = [lines[0], ...lines.slice(1).filter((l) => /^202[34]-/.test(l))].join("\n");
  const actual2025 = lines
    .slice(1)
    .filter((l) => l.startsWith("2025-"))
    .reduce((s, l) => {
      const c = l.split(",");
      return s + Number(c[ri]) - Number(c[ei]);
    }, 0);
  return { train, actual2025 };
}

describe("PP-1 → KAT-4.3d: profit fitted on 2023–24 covers the actual 2025 total", () => {
  const { train, actual2025 } = financialsHoldout();
  const c = propose(train, "monthly_financials.csv", "Profit over the next 12 months above $400k?");
  const r = run(c.spec, c.raw);

  it("the fixture's 2025 actual is 761,800 and the proposal is a 12-month trended projection on 24 months", () => {
    expect(actual2025).toBe(761_800);
    expect(c.raw.rows).toHaveLength(24);
    const m = c.spec.model as VariablesModel;
    expect(m.horizon).toBe(12);
    expect(m.timeSeries?.series).toEqual(["revenue", "expenses"]);
    // a trend is selected (v1 resampled the months as exchangeable)
    expect(c.proposal.fits?.filter((f) => f.series).every((f) => f.series!.trend !== "none")).toBe(true);
  });

  it("761,800 lies inside the 90% interval (PIT ∈ [0.05, 0.95]; v1 gave PIT 1.000)", () => {
    const pit = shareBelow(r.samples, actual2025);
    expect(pit).toBeGreaterThan(0.05);
    expect(pit).toBeLessThan(0.95);
    expect(r.stats.p5).toBeLessThan(actual2025);
    expect(r.stats.p95).toBeGreaterThan(actual2025);
    // v1's 90% interval was $586k–$657k: the trend moves the centre to the 2025 level
    expect(r.stats.p50).toBeGreaterThan(657_000);
  });

  it("KAT-8.1 through the assess path on the full file: MAPE beats iid resampling, PIT ∈ [0.05, 0.95]", () => {
    const full = propose(csv("monthly_financials.csv"), "monthly_financials.csv", "Profit over the next 12 months above $400k?");
    const v = assess(full.spec, full.raw);
    expect(v.holdout).toBeDefined();
    expect(v.holdout!.hVal).toBe(9);
    expect(v.holdout!.mape).toBeLessThan(v.holdout!.baselines.iid.mape);
    expect(v.holdout!.pitTotal).toBeGreaterThan(0.05);
    expect(v.holdout!.pitTotal).toBeLessThan(0.95);
  });
});

describe("LT-1 → KAT-6d: lead-time demand is a sum of contiguous days, not one day × L", () => {
  const c = propose(csv("inventory_demand.csv"), "inventory_demand.csv", "What's the risk of a stockout if we hold 1200 units?");
  const m = c.spec.model as CompoundModel;
  const r = run(c.spec, c.raw);

  it("the proposal is the compound model with block days and a 1,200 stock target", () => {
    expect(m.kind).toBe("compound");
    expect(m.dailyMethod).toBe("block");
    expect(c.spec.target).toMatchObject({ value: 1200, direction: "above" });
  });

  it("P(X > 1200) ∈ [0.07, 0.12] (v1: 16.9%), and the spread is the compound one, far below v1's 394", () => {
    expect(r.probability).toBeGreaterThanOrEqual(0.07);
    expect(r.probability).toBeLessThanOrEqual(0.12);
    expect(r.probability).toBeCloseTo(shareAbove(r.samples, 1200), 12);
    // iid compound sd is 163.7, the AR/blocked one ≈ 204 (audit LT-1/LT-2); v1's product gave 394
    expect(r.stats.sd).toBeGreaterThan(163);
    expect(r.stats.sd).toBeLessThan(240);
    expect(r.serviceMetrics?.cycleServiceLevel).toBeCloseTo(1 - r.probability!, 12);
  });

  it("the bundled 900-unit question sits near the mean, where every method agrees (audit: 35.1–39.2%; v1 38.7%)", () => {
    // measured 34.5–35.7% over 8 seeds; the tails (above) are where LT-1 bites
    const r900 = run(withTarget(c.spec, 900, "above"), c.raw);
    expect(r900.probability).toBeGreaterThan(0.3);
    expect(r900.probability).toBeLessThan(0.45);
  });
});

describe("WP-1: 'this quarter' (asOf 2026-11-29) counts only deals closing by 2026-12-31", () => {
  const c = propose(csv("sales_pipeline.csv"), "sales_pipeline.csv", PIPELINE_Q);
  const m = c.spec.model as RowsModel;
  const r = run(c.spec, c.raw);

  it("the window ends 2026-12-31 and keeps 9 deals worth $184,450 in expectation", () => {
    expect(m.window).toEqual({ dateColumn: "close_month", end: "2026-12-31" });
    expect(r.prepared.rows).toHaveLength(9);
    expect(expectedRowsTotal(m, r.prepared)).toBeCloseTo(184_450, 6);
    expect(Math.abs(r.stats.mean - 184_450)).toBeLessThan(4 * r.stats.se);
  });

  it("P(> $400k this quarter) < 1% (v1 answered 40%)", () => {
    expect(r.probability).toBeLessThan(0.01);
    expect(r.probability).toBeGreaterThan(0); // reachable only through amount noise and correlation: Σ amount = $390,000
  });

  it("without a window the whole pipeline is counted again (≈ 40%), so the window is what moved the answer", () => {
    const all = propose(csv("sales_pipeline.csv"), "sales_pipeline.csv", PIPELINE_ALL_Q);
    expect((all.spec.model as RowsModel).window).toBeUndefined();
    const ra = run(all.spec, all.raw);
    expect(ra.prepared.rows).toHaveLength(24);
    expect(Math.abs(ra.probability! - 0.4)).toBeLessThan(0.03);
  });
});

describe("WP-3 → KAT-2.1 / 2.3 / 2.4 through the whole pipeline", () => {
  const clean = propose(csv("sales_pipeline.csv"), "sales_pipeline.csv", PIPELINE_ALL_Q);
  const cleanRun = run(clean.spec, clean.raw);

  it("the clean file's expected total is 378,900 and the simulated mean agrees within 4 SE", () => {
    expect(expectedRowsTotal(clean.spec.model as RowsModel, cleanRun.prepared)).toBeCloseTo(378_900, 6);
    expect(Math.abs(cleanRun.stats.mean - 378_900)).toBeLessThan(4 * cleanRun.stats.se);
  });

  it("KAT-2.3: a stray 70 becomes 0.70; the template, the total (378,900) and the answer stay the clean file's", () => {
    const text = csv("sales_pipeline.csv").replace("Acme Corp renewal,Negotiation,30000,0.7,", "Acme Corp renewal,Negotiation,30000,70,");
    const c = propose(text, "sales_pipeline.csv", PIPELINE_ALL_Q);
    expect(c.spec.template).toBe("weighted-pipeline");
    expect(c.spec.model).toMatchObject({ probabilityColumn: "win_probability" });
    const c06 = c.proposal.checks?.filter((f) => f.id === "C-06") ?? [];
    expect(c06).toHaveLength(1);
    const r = run(c.spec, c.raw);
    expect(r.prepared.rows[0].win_probability).toBeCloseTo(0.7, 12);
    expect(expectedRowsTotal(c.spec.model as RowsModel, r.prepared)).toBeCloseTo(378_900, 6);
    // same prepared data, same seed → the same answer as the clean file (v1: 99.9% via period-projection)
    expect(r.probability).toBe(cleanRun.probability);
    expect(r.stats.mean).toBe(cleanRun.stats.mean);
  });

  it("C-06 regression: an in-window 70 with the 'this quarter' question → one C-06 and the 70 read as 0.70", () => {
    const text = csv("sales_pipeline.csv").replace("Acme Corp renewal,Negotiation,30000,0.7,", "Acme Corp renewal,Negotiation,30000,70,");
    const c = propose(text, "sales_pipeline.csv", PIPELINE_Q);
    expect((c.spec.model as RowsModel).window).toEqual({ dateColumn: "close_month", end: "2026-12-31" });
    expect(c.proposal.checks?.filter((f) => f.id === "C-06")).toHaveLength(1);
    const r = run(c.spec, c.raw);
    const acme = r.prepared.rows.find((row) => row.deal === "Acme Corp renewal")!;
    expect(acme.win_probability).toBeCloseTo(0.7, 12);
    expect(expectedRowsTotal(c.spec.model as RowsModel, r.prepared)).toBeCloseTo(184_450, 6);
  });

  it("KAT-2.4: 3 exact duplicate rows are dropped (3 drops, one C-09) and the total stays 378,900", () => {
    const lines = csv("sales_pipeline.csv").trim().split(/\r?\n/);
    const c = propose([...lines, lines[1], lines[2], lines[3]].join("\n"), "sales_pipeline.csv", PIPELINE_ALL_Q);
    expect(c.raw.rows).toHaveLength(27);
    expect(c.proposal.checks?.filter((f) => f.id === "C-09")).toHaveLength(1);
    const canon = migrateSpec(c.spec);
    const { dataset, report } = prepareForSpec(c.raw, canon);
    expect(report.excluded.filter((e) => e.reason === "duplicate")).toHaveLength(3);
    expect(dataset.rows).toHaveLength(24);
    expect(expectedRowsTotal(c.spec.model as RowsModel, dataset)).toBeCloseTo(378_900, 6);
    const r = run(c.spec, c.raw);
    expect(r.probability).toBe(cleanRun.probability); // v1: 40% → 54%
  });

  it("KAT-2.1: a blank p on the $185k deal is imputed by stage (378,900); drop-row costs exactly 27,750 and says so", () => {
    const text = csv("sales_pipeline.csv").replace("Wayne Enterprises,Proposal,185000,0.15,", "Wayne Enterprises,Proposal,185000,,");
    const auto = propose(text, "sales_pipeline.csv", PIPELINE_ALL_Q);
    const ra = run(auto.spec, auto.raw);
    expect(ra.prepared.rows).toHaveLength(24);
    expect(expectedRowsTotal(auto.spec.model as RowsModel, ra.prepared)).toBeCloseTo(378_900, 6);

    const drop = propose(text, "sales_pipeline.csv", PIPELINE_ALL_Q, { prep: { missing: "drop-row" } });
    const canon = migrateSpec(drop.spec);
    const { dataset, report } = prepareForSpec(drop.raw, canon);
    expect(report.excluded).toEqual([expect.objectContaining({ row: 5, column: "win_probability", expectedImpact: 27_750 })]);
    expect(expectedRowsTotal(drop.spec.model as RowsModel, dataset)).toBeCloseTo(378_900 - 27_750, 6);
    // the worker's assess path re-runs the critic on the spec-aware prep report, which knows the row's expected value
    const assessed = execAssess(drop.spec, drop.raw, undefined, { fits: drop.proposal.fits ?? [], question: PIPELINE_ALL_Q });
    const c03 = assessed.checks.find((f) => f.id === "C-03");
    expect(c03?.message).toContain("row 6");
    expect(c03?.message).toContain("$27,750");
  });
});

describe("TP-2: the P5/P95 default reads the ranges as judgements, not hard limits", () => {
  const c = propose(csv("project_estimates.csv"), "project_estimates.csv", "How likely are we to finish within 120 days?");
  const m = c.spec.model as RowsModel;
  const at = (meaning: "absolute" | "p5-p95", rho: number) =>
    run(setAtPath(setAtPath(c.spec, "model.boundsMeaning", meaning), "model.dependence.strength", rho), c.raw);

  it("the proposal is p5-p95 with the default task correlation 0.3, both stated", () => {
    expect(m.boundsMeaning).toBe("p5-p95");
    expect(m.dependence).toMatchObject({ method: "factor", strength: 0.3, source: "default" });
    expect(c.spec.target).toMatchObject({ value: 120, direction: "below" });
    expect(c.spec.assumptions.some((a) => /1 in 20/.test(a))).toBe(true);
  });

  it("absolute bounds, independent tasks reproduce v1 (P(≤ 120 d) = 55.6%)", () => {
    const r = at("absolute", 0);
    expect(Math.abs(r.probability! - 0.556)).toBeLessThan(se4(0.556, r.trials));
  });

  it("p5-p95 lowers P(≤ 120 d) to the value implied by the widened PERTs (two-sided solve, §13.2)", () => {
    // analytic cross-check: Σ of 15 independent widened PERTs ≈ normal with the summed PERT means and variances
    const rows = r0().prepared.rows;
    let mu = 0;
    let v = 0;
    for (const row of rows) {
      const lo = row.optimistic_days as number;
      const mo = row.most_likely_days as number;
      const hi = row.pessimistic_days as number;
      const w = widenThreePoint(lo, mo, hi, "p5-p95", "pert", true);
      const mean = (w.min + 4 * mo + w.max) / 6;
      mu += mean;
      v += ((mean - w.min) * (w.max - mean)) / 7;
    }
    const r = r0();
    expect(Math.abs(r.stats.mean - mu)).toBeLessThan(4 * r.stats.se);
    const pNormal = normCdf((120 - mu) / Math.sqrt(v));
    expect(Math.abs(r.probability! - pNormal)).toBeLessThan(0.02);
    // far below the 55.6% of hard limits (the audit's common-k reading gave 31.7%; the exact P5/P95 solve is wider)
    expect(r.probability).toBeLessThan(0.32);
  });
  const r0 = (() => {
    let memo: ReturnType<typeof at> | undefined;
    return () => (memo ??= at("p5-p95", 0));
  })();

  it("the shipped default (p5-p95, ρ = 0.3) is below the absolute reading at the same ρ", () => {
    const def = run(c.spec, c.raw);
    const abs = at("absolute", 0.3);
    expect(def.probability!).toBeLessThan(abs.probability! - 0.1);
    expect(def.stats.p95).toBeGreaterThan(abs.stats.p95);
  });
});

describe("PP-4: the question's period maps to the data's granularity", () => {
  const f = csv("monthly_financials.csv");
  const month = propose(f, "monthly_financials.csv", "What's the range of revenue next month?");
  const quarter = propose(f, "monthly_financials.csv", "What will revenue be next quarter?");

  it("'next month' → 1 period, 'next quarter' → 3 periods", () => {
    expect((month.spec.model as VariablesModel).horizon).toBe(1);
    expect((quarter.spec.model as VariablesModel).horizon).toBe(3);
  });

  it("next month's revenue is one month on trend (≈ $310k), not v1's 12-month sum ($3.02M)", () => {
    const r1 = run(month.spec, month.raw);
    expect(r1.stats.mean).toBeGreaterThan(280_000);
    expect(r1.stats.mean).toBeLessThan(340_000);
    const r3 = run(quarter.spec, quarter.raw);
    expect(r3.stats.mean / r1.stats.mean).toBeGreaterThan(2.9);
    expect(r3.stats.mean / r1.stats.mean).toBeLessThan(3.2);
  });
});

describe("the other High findings on the samples (WP-2, TP-1, UA-1, PP-3)", () => {
  it("WP-2: the pipeline's default market factor (ρ 0.15) widens the total; the stress band is monotone", () => {
    const c = propose(csv("sales_pipeline.csv"), "sales_pipeline.csv", PIPELINE_ALL_Q);
    expect((c.spec.model as RowsModel).dependence).toMatchObject({ method: "factor", strength: 0.15, source: "default" });
    const r = run(c.spec, c.raw);
    const indep = run(setAtPath(c.spec, "model.dependence.strength", 0), c.raw);
    expect(r.stats.sd / indep.stats.sd).toBeGreaterThan(1.25); // audit: ×1.53 at ρ 0.2
    expect(r.stats.p5).toBeLessThan(indep.stats.p5);
    expect(r.stress!.independent.sd).toBeLessThan(r.stats.sd);
    expect(r.stats.sd).toBeLessThan(r.stress!.strong.sd);
  });

  it("TP-1 / KAT-5.3b through the chain: absolute bounds at ρ 0.3 give sd 14.7 ± 0.5, mean 119.17 ± 0.15", () => {
    const c = propose(csv("project_estimates.csv"), "project_estimates.csv", "How likely are we to finish within 120 days?");
    // ± 0.15 on the mean is ≈ 1 SE at the proposal's 10k trials, so this check runs 100k (SE ≈ 0.05)
    const r = run({ ...setAtPath(c.spec, "model.boundsMeaning", "absolute"), trials: 100_000, autoTrials: false }, c.raw);
    expect(Math.abs(r.stats.sd - 14.7)).toBeLessThan(0.5);
    expect(Math.abs(r.stats.mean - 119.17)).toBeLessThan(0.15);
    const def = run(c.spec, c.raw);
    expect(def.stress!.independent.sd).toBeLessThan(def.stats.sd);
    expect(def.stats.sd).toBeLessThan(def.stress!.strong.sd);
  });

  it("UA-1: amounts without win chances get a shared factor (ρ 0.3), so the total's CV no longer shrinks as 1/√n", () => {
    const text = csv("sales_pipeline.csv")
      .split(/\r?\n/)
      .map((l) => l.split(",").filter((_, i) => i !== 3).join(","))
      .join("\n");
    const c = propose(text, "amounts.csv", "What will the total amount be?");
    const m = c.spec.model as RowsModel;
    expect(c.spec.template).toBe("uncertain-amount-rollup");
    expect(m.dependence).toMatchObject({ method: "factor", strength: 0.3 });
    const r = run(c.spec, c.raw);
    const a = r.prepared.rows.map((row) => row.amount as number);
    const sum = a.reduce((x, y) => x + y, 0);
    const sumSq = a.reduce((x, y) => x + y * y, 0);
    const cv = m.amountNoise?.cv ?? 0.1;
    const sdAnalytic = cv * Math.sqrt(0.7 * sumSq + 0.3 * sum * sum);
    expect(Math.abs(r.stats.sd / sdAnalytic - 1)).toBeLessThan(0.03);
    expect(Math.abs(r.stats.mean - sum)).toBeLessThan(4 * r.stats.se);
    expect(r.stats.sd / r.stats.mean).toBeGreaterThan(2 * 0.027); // v1: CV 2.7%
  });

  it("PP-3: revenue and expenses stay linked on their detrended residuals; drawing them apart would inflate the profit sd", () => {
    const c = propose(csv("monthly_financials.csv"), "monthly_financials.csv", "Profit over the next 12 months above $400k?");
    const dep = (c.spec.model as VariablesModel).dependence!;
    expect(dep).toMatchObject({ method: "copula", source: "data" });
    const rho = dep.matrix!.spearman[0][1];
    expect(rho).toBeGreaterThan(0.8);
    const linked = run(setAtPath(c.spec, "model.timeSeries.trendUncertainty", false), c.raw);
    const apart = run(setAtPath(setAtPath(c.spec, "model.timeSeries.trendUncertainty", false), "model.dependence", { method: "independent", source: "user" }), c.raw);
    expect(apart.stats.sd / linked.stats.sd).toBeGreaterThan(2); // audit: ×5.2 without trend uncertainty
  });
});

describe("KAT-11 end to end: a one-off in the notes reaches prep, the notes used and the answer", () => {
  const NOTE = "Revenue includes a one-off $50k in Sept 2024.";
  const Q = "Profit over the next 12 months above $400k?";
  const plain = propose(csv("monthly_financials.csv"), "monthly_financials.csv", Q);
  const noted = propose(csv("monthly_financials.csv"), "monthly_financials.csv", Q, { notes: NOTE });

  it("the worker's prep moves 2024-09 revenue to 255,800 and clears its outlier flag; the assumption says one-off", () => {
    const row = plain.raw.rows.findIndex((r) => String(r.month).startsWith("2024-09"));
    expect(plain.raw.rows[row].revenue).toBe(305_800);
    const before = prepareForSpec(plain.raw, migrateSpec(plain.spec));
    const after = prepareForSpec(noted.raw, migrateSpec(noted.spec));
    expect(before.dataset.rows[row].revenue).toBe(305_800);
    expect(after.dataset.rows[row].revenue).toBe(255_800);
    expect(after.report.outliers.some((o) => o.column === "revenue" && o.row === row)).toBe(false);
    // the hint is listed in notesUsed ("Take $50k off revenue in Sep 2024: it was a one-off.")
    expect(noted.proposal.notesUsed?.some((a) => /one-off/i.test(a))).toBe(true);
  });

  it("the adjust hint's text ('one-off') appears in spec.assumptions", () => {
    // KAT-11: "every default, hint and prep action that matters appears here" (types.ts), not only in notesUsed
    expect(noted.spec.assumptions.some((a) => /one-off/i.test(a) && /revenue/i.test(a))).toBe(true);
    expect(plain.spec.assumptions.some((a) => /one-off/i.test(a))).toBe(false);
  });

  it("removing a past one-off lowers the projected profit (it no longer props up the trend)", () => {
    const a = run(plain.spec, plain.raw);
    const b = run(noted.spec, noted.raw);
    expect(b.stats.mean).toBeLessThan(a.stats.mean);
  });
});

describe("PP-2: editing a distribution changes the result", () => {
  const f = csv("monthly_financials.csv");
  const c = propose(f, "monthly_financials.csv", "Profit over the next 12 months above $400k?");
  const base = run(c.spec, c.raw);
  const revIdx = (c.spec.model as VariablesModel).inputs.findIndex((i) => i.id === "revenue");

  it("series inputs: the trend control moves the answer (trend off → lower 2026 profit)", () => {
    const flat = run(setAtPath(c.spec, "model.timeSeries.trend", "none"), c.raw);
    expect(flat.stats.mean).toBeLessThan(base.stats.mean - 10 * base.stats.se);
    const drift = run(setAtPath(c.spec, "model.timeSeries.drift", 0.1), c.raw);
    expect(drift.stats.mean).toBeGreaterThan(base.stats.mean + 10 * base.stats.se);
  });

  const revMean = c.raw.rows.reduce((a, r) => a + (r.revenue as number), 0) / c.raw.rows.length;
  const pinRevenue = (spec: ModelSpec, mean: number) =>
    setAtPath(setAtPath(spec, `model.inputs.${revIdx}.dist`, { type: "normal", mean, sd: 20_000 }), `model.inputs.${revIdx}.fitMode`, "manual");

  it("an input drawn from its distribution: doubling the revenue mean adds ≈ 12 × the mean to the 12-month sum", () => {
    const fromDist = setAtPath(c.spec, "model.timeSeries.series", ["expenses"]);
    const before = run(pinRevenue(fromDist, revMean), c.raw);
    const after = run(pinRevenue(fromDist, 2 * revMean), c.raw);
    expect(Math.abs(after.stats.mean - before.stats.mean - 12 * revMean)).toBeLessThan(0.02 * 12 * revMean);
  });

  it("bootstrapRows: a revenue pinned to another shape is drawn from it, not from the rows (v1: bit-identical)", () => {
    const replay = setAtPath(setAtPath(c.spec, "model.timeSeries", undefined), "model.dependence", { method: "bootstrapRows", source: "user" });
    const before = run(replay, c.raw);
    const after = run(pinRevenue(replay, 2 * revMean), c.raw);
    expect(Math.abs(after.stats.mean - before.stats.mean - 12 * revMean)).toBeLessThan(0.02 * 12 * revMean);
  });

  // The UI's distribution editor writes `dist` and sets `fitMode: "manual"` (Controls.tsx), so bootstrapRows honours it.
  it("bootstrapRows: a dist edit made the way the UI makes it (fitMode manual) changes the result", () => {
    const replay = setAtPath(setAtPath(c.spec, "model.timeSeries", undefined), "model.dependence", { method: "bootstrapRows", source: "user" });
    const before = run(replay, c.raw);
    const edited = setAtPath(
      setAtPath(replay, `model.inputs.${revIdx}.dist`, { type: "normal", mean: 2 * revMean, sd: 20_000 }),
      `model.inputs.${revIdx}.fitMode`,
      "manual",
    );
    const after = run(edited, c.raw);
    expect(Math.abs(after.stats.mean - before.stats.mean - 12 * revMean)).toBeLessThan(0.02 * 12 * revMean);
  });
});
