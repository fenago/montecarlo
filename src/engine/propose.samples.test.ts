/**
 * The v2 proposer on the bundled samples through the real data layer (parse → profile → prepare → propose → critique).
 * Audit regressions (docs/research/model-audit.md) that the proposer can settle on its own; the simulated answers
 * (P(> $400k this quarter) < 1%, KAT-6d …) are the statistician's pipeline tests in wave 3.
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
import { validateSpec } from "./spec";
import type { CompoundModel, DataContext, Proposal, RowsModel, VariablesModel } from "./types";

const AS_OF = "2026-11-29";

function csv(file: string): string {
  return readFileSync(resolve(__dirname, "../../public/samples", file), "utf8");
}

function propose(text: string, name: string, question: string, notes = ""): Proposal & { profiles: ReturnType<typeof profileDataset> } {
  const raw = parseText(text, name);
  const hints = notes ? interpretNotes(notes, profileDataset(raw), AS_OF) : [];
  const context: DataContext = { notes, hints, columns: [], prep: defaultPrep(), time: defaultTimePrefs(), asOf: AS_OF };
  const { dataset, report } = prepare(raw, { prep: context.prep, hints });
  const profiles = profileDataset(dataset);
  const p = proposeModel(question, dataset, profiles, context, report);
  const v = validateSpec(p.spec, profiles);
  if (!v.ok) throw new Error(v.errors.join("\n"));
  return { ...p, profiles };
}

const SAMPLES = [
  ["sales_pipeline.csv", "What's the chance we close more than $400,000 this quarter?", "weighted-pipeline"],
  ["project_estimates.csv", "How likely are we to finish within 120 days?", "three-point-rollup"],
  ["monthly_financials.csv", "How likely are we to make more than $400,000 profit over the next 12 months?", "period-projection"],
  ["inventory_demand.csv", "What's the risk of a stockout if we hold 900 units?", "lead-time-demand"],
] as const;

describe("the bundled samples (v2 proposer, real data layer)", () => {
  it.each(SAMPLES)("%s: validates, carries fits and prep, raises no fix-severity checks", (file, question, template) => {
    const p = propose(csv(file), file, question);
    expect(p.spec.template).toBe(template);
    expect(p.fits?.length).toBeGreaterThan(0);
    expect(p.prep?.rowsIn).toBeGreaterThan(0);
    expect(p.checks?.filter((c) => c.severity === "fix").map((c) => `${c.id}: ${c.message}`)).toEqual([]);
    // every v2 field is filled, so migrateSpec changes nothing that matters
    const s = migrateSpec(p.spec);
    expect(s.autoTrials).toBe(true);
    expect(s.context.asOf).toBe(AS_OF);
  });

  it("uncertain-amount (the pipeline without win chances) raises only C-25", () => {
    const text = csv("sales_pipeline.csv")
      .split(/\r?\n/)
      .map((l) => l.split(",").filter((_, i) => i !== 3).join(","))
      .join("\n");
    const p = propose(text, "amounts.csv", "What will the total amount be?");
    expect(p.spec.template).toBe("uncertain-amount-rollup");
    expect(p.checks?.filter((c) => c.severity === "fix").map((c) => c.id)).toEqual(["C-25"]);
  });
});

describe("audit regressions", () => {
  it("WP-1: 'this quarter' (asOf 2026-11-29) keeps only the 9 deals closing by 2026-12-31", () => {
    const p = propose(csv("sales_pipeline.csv"), "sales_pipeline.csv", "What's the chance we close more than $400,000 this quarter?");
    const m = p.spec.model as RowsModel;
    expect(m.window).toEqual({ dateColumn: "close_month", end: "2026-12-31" });
    expect(p.spec.explanation).toContain("9 deals");
    expect(p.checks?.map((c) => c.id)).not.toContain("C-24");
  });

  it("WP-3: a single 70 in win_probability keeps weighted-pipeline and is reported (C-06)", () => {
    const text = csv("sales_pipeline.csv").replace("Acme Corp renewal,Negotiation,30000,0.7,", "Acme Corp renewal,Negotiation,30000,70,");
    const p = propose(text, "sales_pipeline.csv", "What's the chance we close more than $400,000 this quarter?");
    expect(p.spec.template).toBe("weighted-pipeline");
    expect(p.spec.model).toMatchObject({ probabilityColumn: "win_probability" });
    expect(p.checks?.map((c) => c.id)).toContain("C-06");
    expect(p.spec.assumptions.some((a) => /read them that way \(70 as 70%\)|read it that way \(70 as 70%\)/.test(a))).toBe(true);
  });

  it("WP-3: duplicated rows are reported (C-09) instead of silently double-counted", () => {
    const lines = csv("sales_pipeline.csv").trim().split(/\r?\n/);
    const p = propose([...lines, lines[1], lines[2], lines[3]].join("\n"), "sales_pipeline.csv", "more than $400,000 this quarter?");
    expect(p.checks?.map((c) => c.id)).toContain("C-09");
  });

  it("LT-1/LT-3: lead-time demand is the compound kind; units_demanded lognormal by AICc; lead time replayed whole-number", () => {
    const p = propose(csv("inventory_demand.csv"), "inventory_demand.csv", "What's the risk of a stockout if we hold 900 units?");
    const m = p.spec.model as CompoundModel;
    expect(m.kind).toBe("compound");
    expect(m.demand.dist.type).toBe("lognormal");
    const demandFit = p.fits!.find((f) => f.id === "demand")!;
    expect(demandFit.aicc?.lognormal).toBeCloseTo(1075.6, 0);
    expect(demandFit.aicc?.gamma).toBeCloseTo(1084.3, 0);
    expect(demandFit.aicc?.normal).toBeCloseTo(1119.8, 0);
    expect(m.leadTime.dist).toEqual({ type: "empirical", column: "lead_time_days", discrete: true });
    expect(m.dailyMethod).toBe("block"); // day-to-day correlation 0.28 > 2/√120 (§6.2, KAT-6d)
    expect(m.timeColumn).toBe("date");
  });

  it("PP-1: monthly profit projects trended series with residual correlation (no raw-row bootstrap)", () => {
    const p = propose(csv("monthly_financials.csv"), "monthly_financials.csv", "Profit over the next 12 months above $400k?");
    const m = p.spec.model as VariablesModel;
    expect(m.timeSeries).toMatchObject({ timeColumn: "month", granularity: "month", series: ["revenue", "expenses"], trend: "auto" });
    expect(m.dependence?.method).toBe("copula");
    expect(m.dependence?.source).toBe("data");
    expect(m.dependence?.matrix?.ids).toEqual(["revenue", "expenses"]);
    expect(p.fits?.every((f) => f.series && f.series.trend !== "none")).toBe(true);
    expect(p.checks?.map((c) => c.id)).not.toContain("C-29");
  });

  it("PP-4: 'next month' → 1, 'next quarter' → 3 on monthly data", () => {
    const f = csv("monthly_financials.csv");
    expect((propose(f, "m.csv", "What's the range of revenue next month?").spec.model as VariablesModel).horizon).toBe(1);
    expect((propose(f, "m.csv", "What will revenue be next quarter?").spec.model as VariablesModel).horizon).toBe(3);
  });

  it("notes: 'Amounts are in USD' and a growth hint are applied and listed in notesUsed", () => {
    const p = propose(csv("monthly_financials.csv"), "m.csv", "Profit over the next 12 months above $400k?", "Each row is a month. Amounts are in USD. Revenue has grown steadily.");
    expect(p.spec.output).toMatchObject({ unit: "currency", currencySymbol: "$" });
    expect(p.notesUsed).toEqual(expect.arrayContaining(["Amounts are in dollars ($)."]));
  });
});

describe("wave 4: plain assumptions and proposal-time checks", () => {
  it.each(SAMPLES)("%s: the assumptions carry no statistics (p-values, lag-1, correlation numbers, MASE)", (file, question) => {
    const p = propose(csv(file), file, question);
    for (const a of p.spec.assumptions) expect(a).not.toMatch(/\bp\s*[=<>]|p-value|lag-1|correlation\s*-?\d|ρ|MASE|AIC|Brier/i);
  });

  it("monthly_financials: each series line is our own plain sentence, not the statistician's reason", () => {
    const p = propose(csv("monthly_financials.csv"), "monthly_financials.csv", "Profit over the next 12 months above $400k?");
    const lines = p.spec.assumptions.filter((a) => /^(revenue|expenses):/.test(a));
    expect(lines.length).toBe(2);
    for (const l of lines) expect(l).toMatch(/^(revenue|expenses): (up|down|no clear trend)/);
    expect(lines.join(" ")).not.toMatch(/clear in your|lag-1|shrunk by/);
    expect(p.spec.assumptions).toContain("revenue and expenses rise and fall together in your history once growth is taken out, so they're drawn linked.");
    // the statistics stay in the fit details
    expect(p.fits?.some((f) => f.series?.reason)).toBe(true);
  });

  it("KAT-2.1 at proposal time: with the spec-aware prep (prepUseOf) injected, C-03 says the dropped row is worth $27,750", () => {
    const text = csv("sales_pipeline.csv").replace("Wayne Enterprises,Proposal,185000,0.15,", "Wayne Enterprises,Proposal,185000,,");
    const raw = parseText(text, "sales_pipeline.csv");
    const context: DataContext = { notes: "", hints: [], columns: [], prep: { ...defaultPrep(), missing: "drop-row" }, time: defaultTimePrefs(), asOf: AS_OF };
    const { dataset, report } = prepare(raw, { prep: context.prep, hints: [] });
    const profiles = profileDataset(dataset);
    const q = "What's the chance the whole pipeline brings in more than $400,000?";
    const specPrep = (spec: Parameters<typeof migrateSpec>[0]) => {
      const r = prepareForSpec(raw, migrateSpec(spec));
      return { dataset: r.dataset, report: r.report, profiles: profileDataset(r.dataset) };
    };
    const p = proposeModel(q, dataset, profiles, context, report, specPrep);
    const c03 = p.checks?.find((f) => f.id === "C-03");
    expect(c03?.message).toContain("row 6");
    expect(c03?.message).toContain("worth about $27,750 to the result, on average");
    // a re-prep that throws never blocks the proposal: the checks fall back to the Data step's report
    const q2 = proposeModel(q, dataset, profiles, context, report, () => {
      throw new Error("boom");
    });
    expect(q2.spec.template).toBe("weighted-pipeline");
  });
});
