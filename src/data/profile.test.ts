import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ColumnProfile } from "../engine/types";
import { parseText } from "./parse";
import { applyColumnSettings, defaultColumnSettings, numericStats, numericValues, profileDataset } from "./profile";
import { SAMPLES } from "./samples";

const load = (file: string) => {
  const ds = parseText(readFileSync(join(process.cwd(), "public", file), "utf8"), file);
  return { ds, profiles: profileDataset(ds) };
};
const byName = (ps: ColumnProfile[]) => Object.fromEntries(ps.map((p) => [p.name, p]));

describe("numericStats", () => {
  it("computes mean, sd, quantiles and skew", () => {
    const s = numericStats([1, 2, 3, 4, 100]);
    expect(s.mean).toBe(22);
    expect(s.p50).toBe(3);
    expect(s.min).toBe(1);
    expect(s.max).toBe(100);
    expect(s.sd).toBeCloseTo(43.6, 1);
    expect(s.skew).toBeGreaterThan(2);
  });
  it("skew is 0 for constant data", () => {
    const s = numericStats([5, 5, 5, 5]);
    expect(s.sd).toBe(0);
    expect(s.skew).toBe(0);
  });
  it("symmetric data has ~0 skew", () => {
    expect(numericStats([1, 2, 3, 4, 5]).skew).toBeCloseTo(0, 10);
  });
});

describe("profileDataset — types from raw formatting", () => {
  it("currency / percent / probability / number", () => {
    const ds = parseText('label,spend,growth,p_close,units\nA,"$1,000",5%,0.2,3\nB,$250,10%,0.9,8\nC,(50),-2%,0.5,4\n', "t");
    const p = byName(profileDataset(ds));
    expect(p.spend.type).toBe("currency");
    expect(p.spend.roles).toContain("amount");
    expect(p.growth.type).toBe("percent");
    expect(p.p_close.type).toBe("probability");
    expect(p.p_close.roles).toContain("probability");
    expect(p.units.type).toBe("number");
    expect(p.units.roles).toContain("quantity");
    expect(p.label.roles).toContain("label");
    expect(p.spend.numeric?.min).toBe(-50);
  });

  it("counts missing values and keeps a sample of first 5 non-empty values", () => {
    const ds = parseText("v\n1\n\n2\n3\n4\n5\n6\n", "t");
    // blank line is skipped entirely; use an explicit empty cell instead
    const ds2 = parseText("k,v\na,1\nb,\nc,2\nd,3\ne,4\nf,5\ng,6\n", "t");
    const p = profileDataset(ds2)[1];
    expect(p.count).toBe(6);
    expect(p.missing).toBe(1);
    expect(p.sample).toEqual([1, 2, 3, 4, 5]);
    expect(profileDataset(ds)[0].missing).toBe(0);
  });

  it("numericValues skips blanks", () => {
    const ds = parseText("k,v\na,1\nb,\nc,2\n", "t");
    expect(numericValues(ds, "v")).toEqual([1, 2]);
  });
});

describe("sample files", () => {
  it("SAMPLES lists four files that exist", () => {
    expect(SAMPLES).toHaveLength(4);
    for (const s of SAMPLES) {
      expect(s.file).toMatch(/^\/samples\/.+\.csv$/);
      expect(s.question.length).toBeGreaterThan(10);
      expect(load(s.file).ds.rows.length).toBeGreaterThan(10);
    }
  });

  it("sales_pipeline", () => {
    const { ds, profiles } = load("/samples/sales_pipeline.csv");
    const p = byName(profiles);
    expect(ds.rows.length).toBeGreaterThanOrEqual(20);
    expect(p.deal.roles).toContain("label");
    expect(p.stage.type).toBe("category");
    expect(p.amount.type).toBe("currency");
    expect(p.amount.roles).toContain("amount");
    expect(p.amount.numeric!.min).toBeGreaterThanOrEqual(15000);
    expect(p.amount.numeric!.max).toBeLessThanOrEqual(220000);
    expect(p.win_probability.type).toBe("probability");
    expect(p.win_probability.roles).toEqual(["probability"]);
    expect(p.close_month.type).toBe("date");
    expect(p.close_month.roles).toContain("period");
    const expected = ds.rows.reduce((a, r) => a + (r.amount as number) * (r.win_probability as number), 0);
    expect(expected).toBeGreaterThan(350000);
    expect(expected).toBeLessThan(400000);
  });

  it("project_estimates", () => {
    const { ds, profiles } = load("/samples/project_estimates.csv");
    const p = byName(profiles);
    expect(p.task.roles).toContain("label");
    expect(p.owner.roles).not.toContain("label");
    expect(p.optimistic_days.roles).toEqual(expect.arrayContaining(["low", "duration"]));
    expect(p.most_likely_days.roles).toEqual(expect.arrayContaining(["mode", "duration"]));
    expect(p.pessimistic_days.roles).toEqual(expect.arrayContaining(["high", "duration"]));
    for (const c of ["optimistic_days", "most_likely_days", "pessimistic_days"]) {
      expect(p[c].type).toBe("number");
      expect(p[c].roles).not.toContain("amount");
      expect(p[c].roles).not.toContain("period");
    }
    const ml = ds.rows.reduce((a, r) => a + (r.most_likely_days as number), 0);
    expect(ml).toBeGreaterThanOrEqual(105);
    expect(ml).toBeLessThanOrEqual(115);
    for (const r of ds.rows) {
      expect(r.optimistic_days as number).toBeLessThanOrEqual(r.most_likely_days as number);
      expect(r.most_likely_days as number).toBeLessThanOrEqual(r.pessimistic_days as number);
    }
  });

  it("monthly_financials", () => {
    const { ds, profiles } = load("/samples/monthly_financials.csv");
    const p = byName(profiles);
    expect(ds.rows).toHaveLength(36);
    expect(p.month.type).toBe("date");
    expect(p.month.roles).toEqual(["period"]);
    expect(p.revenue.type).toBe("currency");
    expect(p.revenue.roles).toContain("amount");
    expect(p.expenses.type).toBe("currency");
    expect(p.expenses.roles).toContain("amount");
    expect(p.new_customers.type).toBe("number");
    expect(p.new_customers.roles).toContain("quantity");
    expect(p.revenue.numeric!.min).toBeGreaterThanOrEqual(175000);
    expect(p.revenue.numeric!.max).toBeLessThanOrEqual(325000);
    for (const r of ds.rows) {
      const ratio = (r.expenses as number) / (r.revenue as number);
      expect(ratio).toBeGreaterThan(0.69);
      expect(ratio).toBeLessThan(0.86);
    }
  });

  it("inventory_demand", () => {
    const { ds, profiles } = load("/samples/inventory_demand.csv");
    const p = byName(profiles);
    expect(ds.rows).toHaveLength(120);
    expect(p.date.type).toBe("date");
    expect(p.date.roles).toEqual(["period"]);
    expect(p.units_demanded.roles).toEqual(["quantity"]);
    expect(p.units_demanded.numeric!.skew).toBeGreaterThan(0.3);
    expect(p.units_demanded.numeric!.mean).toBeGreaterThan(50);
    expect(p.units_demanded.numeric!.mean).toBeLessThan(70);
    expect(p.lead_time_days.roles).toEqual(["duration"]);
    expect(p.lead_time_days.numeric!.p50).toBeGreaterThanOrEqual(12);
    expect(p.lead_time_days.numeric!.p50).toBeLessThanOrEqual(16);
    expect(p.lead_time_days.numeric!.max).toBeGreaterThanOrEqual(20);
  });
});

describe("profile v2", () => {
  it("fills discrete, granularity, regular, unit, group and outlier counts on the samples", () => {
    const inv = byName(load("samples/inventory_demand.csv").profiles);
    expect(inv.lead_time_days.discrete).toBe(true);
    expect(inv.date.granularity).toBe("day");
    const fin = byName(load("samples/monthly_financials.csv").profiles);
    expect(fin.month.granularity).toBe("month");
    expect(fin.month.regular).toBe(true);
    expect(fin.revenue.unit).toBe("currency");
    const pipe = byName(load("samples/sales_pipeline.csv").profiles);
    expect(pipe.stage.roles[0]).toBe("group");
    expect(pipe.amount.discrete).toBe(false);
    expect(pipe.win_probability.scaleMix).toEqual({ fractions: 24, percents: 0, invalid: 0 });
  });
  it("outcome and actual roles; nonNumeric count", () => {
    const ds = parseText("deal,result,won,actual_days,est\nA,won,1,10,5\nB,lost,0,12,6\nC,won,1,11,7\nD,lost,0,9,TBD\nE,won,1,10,8\nF,lost,0,8,9\nG,won,1,9,10\nH,lost,0,12,11\nI,won,1,13,12\nJ,lost,0,9,13\n", "t");
    const p = byName(profileDataset(ds));
    expect(p.result.roles).toContain("outcome");
    expect(p.won.roles[0]).toBe("outcome");
    expect(p.actual_days.roles).toContain("actual");
    expect(p.est.nonNumeric).toBe(1);
  });
  it("defaultColumnSettings / applyColumnSettings", () => {
    const { profiles } = load("samples/sales_pipeline.csv");
    const settings = defaultColumnSettings(profiles);
    expect(settings.find((s) => s.name === "deal")?.include).toBe(true);
    settings.find((s) => s.name === "stage")!.include = false;
    settings.find((s) => s.name === "amount")!.role = "quantity";
    const applied = applyColumnSettings(profiles, settings);
    expect(applied.some((p) => p.name === "stage")).toBe(false);
    expect(applied.find((p) => p.name === "amount")!.roles[0]).toBe("quantity");
    expect(profiles.find((p) => p.name === "amount")!.roles[0]).toBe("amount");
  });
});

describe("profile vs prepare agreement on bundled samples", () => {
  const load = async (id: string) => {
    const fs = await import("node:fs");
    const { parseText } = await import("./parse");
    const { prepare } = await import("./prepare");
    const { defaultPrep } = await import("../engine/migrate");
    const ds = parseText(fs.readFileSync(`public/samples/${id}.csv`, "utf8"), `${id}.csv`);
    const profiles = profileDataset(ds);
    const { report } = prepare(ds, { prep: defaultPrep() } as never);
    return { profiles, report };
  };
  it.each(["monthly_financials", "inventory_demand"])("%s: outlier counts match the prep report", async (id) => {
    const { profiles, report } = await load(id);
    let total = 0;
    for (const p of profiles) {
      const n = report.outliers.filter((o) => o.column === p.name).length;
      expect(p.robustOutliers ?? 0, p.name).toBe(n);
      total += p.robustOutliers ?? 0;
    }
    expect(total).toBe(report.outliers.length);
  });
  it("counts blanks and placeholders as missing", () => {
    const ds = parseText("a,b\n1,5\n2,\n3,NA\n4, \n5,N/A\n6,7\n", "m.csv");
    expect(profileDataset(ds).find((p) => p.name === "b")!.missing).toBe(4);
  });
});
