import { describe, expect, it } from "vitest";
import { applyPatch, checkExpression, defaultParameters, deleteAtPath, getAtPath, ModelSpecSchema, ProposalChoiceSchema, ProposalSchema, setAtPath, validateSpec } from "./spec";
import { proposeModel } from "./propose";
import { inventoryDemand, monthlyFinancials, projectEstimates, salesPipeline } from "./propose.fixtures";
import { defaultPrep, defaultTimePrefs } from "./migrate";
import type { CompoundModel, ModelSpec, SpecPatch } from "./types";

const ctx = { notes: "", hints: [], columns: [], prep: defaultPrep(), time: defaultTimePrefs(), asOf: "2026-11-29" };
const pipeline = () => proposeModel("more than $400,000 this quarter?", salesPipeline.dataset, salesPipeline.profiles, ctx).spec;
const financials = () =>
  proposeModel("profit above 400k over the next 12 months", monthlyFinancials.dataset, monthlyFinancials.profiles, ctx).spec;
const inventory = () => proposeModel("stockout if we hold 900 units?", inventoryDemand.dataset, inventoryDemand.profiles, ctx).spec;

function errorsOf(spec: unknown, profiles = salesPipeline.profiles): string[] {
  const r = validateSpec(spec, profiles);
  return r.ok ? [] : r.errors;
}

describe("getAtPath / setAtPath", () => {
  it("reads nested values and arrays", () => {
    const o = { a: { b: [{ c: 3 }] } };
    expect(getAtPath(o, "a.b.0.c")).toBe(3);
    expect(getAtPath(o, "a.x.y")).toBeUndefined();
  });
  it("sets immutably with structural sharing", () => {
    const o = { a: { b: 1, keep: { z: 1 } }, list: [1, 2] };
    const n = setAtPath(o, "a.b", 2);
    expect(n.a.b).toBe(2);
    expect(o.a.b).toBe(1);
    expect(n).not.toBe(o);
    expect(n.a.keep).toBe(o.a.keep);
    expect(n.list).toBe(o.list);
    const l = setAtPath(o, "list.1", 9);
    expect(Array.isArray(l.list)).toBe(true);
    expect(l.list).toEqual([1, 9]);
    expect(o.list).toEqual([1, 2]);
  });
  it("updates a spec field via a parameter bind", () => {
    const s = pipeline();
    const n = setAtPath(s, "model.amountNoise.cv", 0.25);
    expect(getAtPath(n, "model.amountNoise.cv")).toBe(0.25);
    expect(getAtPath(s, "model.amountNoise.cv")).toBe(0.1);
  });
});

describe("applyPatch", () => {
  const cases: [string, () => ModelSpec, SpecPatch][] = [
    ["a scalar", pipeline, [{ path: "model.dependence.strength", value: 0.5 }]],
    ["a new nested object (prep.columns)", pipeline, [{ path: "prep.columns.amount.missing", value: "impute-median" }]],
    ["a whole object", financials, [{ path: "model.dependence", value: { method: "independent", source: "user" } }]],
    ["a delete", pipeline, [{ path: "model.window", value: undefined }]],
    ["several ops on one path", pipeline, [{ path: "trials", value: 2000 }, { path: "trials", value: 3000 }, { path: "seed", value: 7 }]],
    ["an array element", financials, [{ path: "model.inputs.1.dist", value: { type: "empirical", column: "expenses" } }, { path: "model.inputs.1.fitMode", value: "empirical" }]],
    ["a scalar replaced by an object", pipeline, [{ path: "seed.x", value: 1 }]],
  ];
  it.each(cases)("undo restores a deep-equal spec: %s", (_n, make, patch) => {
    const s = make();
    const before = JSON.parse(JSON.stringify(s));
    const { spec, undo } = applyPatch(s, patch);
    expect(s).toEqual(before); // never mutates
    for (const op of patch.slice(-1)) expect(getAtPath(spec, op.path)).toEqual(op.value);
    expect(applyPatch(spec, undo).spec).toEqual(before);
  });

  it("deleteAtPath removes keys and array elements, and ignores missing paths", () => {
    expect(deleteAtPath({ a: { b: 1, c: 2 } }, "a.b")).toEqual({ a: { c: 2 } });
    expect(deleteAtPath({ a: [1, 2, 3] }, "a.1")).toEqual({ a: [1, 3] });
    const o = { a: 1 };
    expect(deleteAtPath(o, "x.y")).toBe(o);
  });

  it("a patched spec still validates (critic fixes are usable as is)", () => {
    const { spec } = applyPatch(pipeline(), [{ path: "model.dependence", value: { method: "factor", strength: 0.3, source: "user" } }]);
    expect(validateSpec(spec, salesPipeline.profiles).ok).toBe(true);
  });
});

describe("checkExpression", () => {
  it("accepts input ids, numbers, operators and functions", () => {
    expect(checkExpression("max(0, revenue - expenses) * 1.5 + abs(-2)", ["revenue", "expenses"])).toEqual([]);
  });
  it("rejects unknown identifiers, bad characters and brackets", () => {
    expect(checkExpression("revenue - cost", ["revenue"])[0]).toMatch(/cost/);
    expect(checkExpression("revenue ^ 2", ["revenue"])[0]).toMatch(/unexpected character/);
    expect(checkExpression("(revenue", ["revenue"])[0]).toMatch(/unclosed/);
    expect(checkExpression("revenue)", ["revenue"])[0]).toMatch(/closing/);
    expect(checkExpression("min", ["revenue"]).length).toBeGreaterThan(0);
    expect(checkExpression("constructor.prototype", [])[0]).toMatch(/unexpected|constructor/);
  });
});

describe("validateSpec", () => {
  it("accepts proposer output", () => {
    expect(errorsOf(pipeline())).toEqual([]);
    expect(errorsOf(financials(), monthlyFinancials.profiles)).toEqual([]);
  });

  it("rejects non-objects and missing fields", () => {
    expect(errorsOf(null).length).toBeGreaterThan(0);
    const { title: _t, ...rest } = pipeline();
    expect(errorsOf(rest).join()).toMatch(/title/);
  });

  it("rejects unknown fields (never patched silently)", () => {
    expect(errorsOf({ ...pipeline(), extra: 1 }).length).toBeGreaterThan(0);
  });

  it("rejects unknown columns", () => {
    const s = setAtPath(pipeline(), "model.amountColumn", "price");
    expect(errorsOf(s).join()).toMatch(/"price" is not in the data/);
  });

  it("rejects non-numeric columns used as numbers", () => {
    expect(errorsOf(setAtPath(pipeline(), "model.amountColumn", "stage")).join()).toMatch(/no numbers/);
  });

  it("rejects bad trials, version and long explanations", () => {
    expect(errorsOf(setAtPath(pipeline(), "trials", 50)).join()).toMatch(/trials/);
    expect(errorsOf(setAtPath(pipeline(), "trials", 300000)).join()).toMatch(/trials/);
    expect(errorsOf(setAtPath(pipeline(), "version", 99)).join()).toMatch(/version/);
    expect(errorsOf(setAtPath(pipeline(), "explanation", "word ".repeat(81))).join()).toMatch(/80 words/);
  });

  it("rejects partial three-point triples", () => {
    const s = setAtPath(pipeline(), "model.lowColumn", "amount");
    expect(errorsOf(s).join()).toMatch(/together/);
  });

  it("checks variable inputs", () => {
    const p = monthlyFinancials.profiles;
    const s = financials();
    expect(errorsOf(setAtPath(s, "model.inputs.0.id", "Revenue"), p).join()).toMatch(/lower_snake_case/);
    expect(errorsOf(setAtPath(s, "model.inputs.1.id", "revenue"), p).join()).toMatch(/twice/);
    expect(errorsOf(setAtPath(s, "model.expression", "revenue - tax"), p).join()).toMatch(/tax/);
    expect(errorsOf(setAtPath(s, "model.horizon", 0), p).join()).toMatch(/horizon/);
    expect(errorsOf(setAtPath(s, "model.horizon", 1.5), p).join()).toMatch(/horizon/);
    expect(errorsOf(setAtPath(s, "model.inputs.0.range", { min: 5, max: 1 }), p).join()).toMatch(/range/);
    expect(errorsOf(setAtPath(s, "model.inputs.0.dist", { type: "triangular", min: 5, mode: 1, max: 9 }), p).join()).toMatch(/mode/);
    expect(errorsOf(setAtPath(s, "model.inputs.0.dist", { type: "empirical", column: "nope" }), p).join()).toMatch(/nope/);
    expect(errorsOf(setAtPath(s, "model.inputs.0.dist", { type: "gamma", k: 1 }), p).length).toBeGreaterThan(0);
  });

  it("v2 variables: dependence method per kind, matrix ids, timeSeries.series ⊆ inputs, time column, strength range", () => {
    const p = monthlyFinancials.profiles;
    const s = financials();
    expect(errorsOf(s, p)).toEqual([]);
    expect(errorsOf(setAtPath(s, "model.dependence", { method: "factor", source: "user" }), p).join()).toMatch(/isn't available here/);
    expect(errorsOf(setAtPath(s, "model.dependence", { method: "copula", strength: 0.99, source: "user" }), p).join()).toMatch(/strength: must be between 0 and 0.95/);
    expect(errorsOf(setAtPath(s, "model.dependence", { method: "copula", matrix: { ids: ["revenue", "tax"], spearman: [[1, 0.5], [0.5, 1]] }, source: "data" }), p).join()).toMatch(/"tax" is not one of the inputs/);
    expect(errorsOf(setAtPath(s, "model.dependence", { method: "copula", matrix: { ids: ["revenue", "expenses"], spearman: [[1, 0.5], [0.4, 1]] }, source: "data" }), p).join()).toMatch(/symmetric/);
    expect(errorsOf(setAtPath(s, "model.timeSeries.series", ["revenue", "profit"]), p).join()).toMatch(/"profit" is not one of the inputs/);
    expect(errorsOf(setAtPath(s, "model.timeSeries.timeColumn", "revenue"), p).join()).toMatch(/isn't a date or period column/);
    expect(errorsOf(setAtPath(s, "model.timeSeries.granularity", "irregular"), p).length).toBeGreaterThan(0);
    expect(errorsOf(setAtPath(s, "model.sampling", "independent"), p).join()).toMatch(/superseded/);
  });

  it("v2 rows: window column is a date, slip and bias ranges, group column exists, no matrix", () => {
    const s = pipeline();
    expect(errorsOf(s)).toEqual([]);
    expect(errorsOf(setAtPath(s, "model.window.dateColumn", "amount")).join()).toMatch(/isn't a date/);
    expect(errorsOf(setAtPath(s, "model.window.end", "end of year")).join()).toMatch(/ISO date/);
    expect(errorsOf(setAtPath(s, "model.slip", 0.8)).join()).toMatch(/slip/);
    expect(errorsOf(setAtPath(s, "model.estimateBias", 3)).join()).toMatch(/estimateBias/);
    expect(errorsOf(setAtPath(s, "model.dependence", { method: "copula", source: "user" })).join()).toMatch(/isn't available here/);
    expect(errorsOf(setAtPath(s, "model.dependence", { method: "factor", strength: 0.3, groupColumn: "industry", withinGroup: 0.5, source: "hint" })).join()).toMatch(/"industry" is not in the data/);
    expect(errorsOf(setAtPath(s, "model.dependence", { method: "factor", strength: 0.3, groupColumn: "stage", withinGroup: 0.2, source: "hint" })).join()).toMatch(/at least the overall/);
    expect(errorsOf(setAtPath(s, "model.dependence", { method: "factor", strength: 0.3, groupColumn: "stage", withinGroup: 0.5, source: "hint" }))).toEqual([]);
    expect(errorsOf(setAtPath(s, "prep.columns.nope", { missing: "zero" })).join()).toMatch(/"nope" is not in the data/);
    expect(errorsOf(setAtPath(s, "model.amountNoise.cv", -1)).join()).toMatch(/amountNoise.cv/);
  });

  it("compound: validated instead of throwing (inputs, methods, service target, dependence)", () => {
    const p = inventoryDemand.profiles;
    const s = inventory();
    expect(s.model.kind).toBe("compound");
    expect(errorsOf(s, p)).toEqual([]);
    expect(errorsOf(setAtPath(s, "model.serviceTarget", 0.2), p).join()).toMatch(/serviceTarget/);
    expect(errorsOf(setAtPath(s, "model.dailyMethod", "weekly"), p).length).toBeGreaterThan(0);
    expect(errorsOf(setAtPath(setAtPath(s, "model.dailyMethod", "block"), "model.timeColumn", undefined), p).join()).toMatch(/block replay needs a timeColumn/);
    expect(errorsOf(setAtPath(s, "model.demand.column", "nope"), p).join()).toMatch(/"nope" is not in the data/);
    expect(errorsOf(setAtPath(s, "model.leadTime.id", "demand"), p).join()).toMatch(/must differ/);
    expect(errorsOf(setAtPath(s, "model.dependence", { method: "factor", source: "user" }), p).join()).toMatch(/isn't available here/);
    expect(errorsOf(setAtPath(s, "model.orderQuantity", 0), p).join()).toMatch(/orderQuantity/);
  });

  it("v2 spec fields: prep, context hints and the currency symbol are checked", () => {
    const s = pipeline();
    expect(errorsOf(setAtPath(s, "prep.missing", "guess")).length).toBeGreaterThan(0);
    expect(errorsOf(setAtPath(s, "context.asOf", "today")).length).toBeGreaterThan(0);
    expect(errorsOf(setAtPath(s, "context.hints", [{ kind: "window", end: "2026-12-31", id: "h1", text: "This quarter", source: "notes" }]))).toEqual([]);
    expect(errorsOf(setAtPath(s, "context.hints", [{ kind: "telepathy", id: "h1", text: "x", source: "notes" }])).length).toBeGreaterThan(0);
    expect(errorsOf(setAtPath(s, "output.currencySymbol", "€"))).toEqual([]);
    expect(errorsOf(setAtPath(setAtPath(s, "output.unit", "units"), "output.currencySymbol", "€")).join()).toMatch(/currency symbol/);
  });

  it("checks parameter binds", () => {
    const s = pipeline();
    const bad: ModelSpec = { ...s, parameters: [...s.parameters, { id: "x", label: "X", kind: "slider", bind: "model.nothing", min: 0, max: 1 }] };
    expect(errorsOf(bad).join()).toMatch(/model.nothing/);
    const dup: ModelSpec = { ...s, parameters: [...s.parameters, s.parameters[0]] };
    expect(errorsOf(dup).join()).toMatch(/twice/);
    const noTarget = { ...s, target: undefined };
    expect(errorsOf(noTarget).join()).toMatch(/target.value/);
  });
});

describe("defaultParameters", () => {
  it("always includes trials; target only when there is one", () => {
    const s = pipeline();
    expect(defaultParameters(s)[0]).toMatchObject({ id: "trials", kind: "slider", min: 1000, max: 100000, step: 1000, format: "integer" });
    const { target: _t, ...noTarget } = s;
    expect(defaultParameters(noTarget as ModelSpec).some((p) => p.bind === "target.value")).toBe(false);
  });

  it("every knob binds to a value that exists; 'How inputs behave' knobs shown, the rest advanced", () => {
    for (const s of [pipeline(), financials(), inventory(), proposeModel("finish within 120 days?", projectEstimates.dataset, projectEstimates.profiles, ctx).spec]) {
      const ps = defaultParameters(s);
      for (const p of ps) expect(getAtPath(s, p.bind), `${s.template} ${p.bind}`).not.toBeUndefined();
      expect(new Set(ps.map((p) => p.id)).size).toBe(ps.length);
      expect(ps.find((p) => p.id === "seed")?.advanced).toBe(true);
    }
    const f = defaultParameters(financials());
    expect(f.filter((p) => p.group === "How inputs behave" && !p.advanced).map((p) => p.id)).toEqual(["trend", "seasonality", "dependenceMethod", "paramUncertainty"]);
    expect(f.filter((p) => p.group === "How inputs behave" && p.advanced).map((p) => p.id)).toEqual(["residuals", "trendUncertainty", "drift"]);
    const c = defaultParameters(inventory());
    expect(c.map((p) => p.id)).toEqual(["trials", "target", "serviceTarget", "dailyMethod", "reviewPeriod", "paramUncertainty", "autoTrials", "seed"]);
  });

  it("a v1 spec keeps its v1 knobs (amountCv) without crashing", () => {
    const s = pipeline();
    const v1 = { ...s, model: { kind: "rows" as const, amountColumn: "amount", probabilityColumn: "win_probability", threePointShape: "pert" as const, probabilityMultiplier: 1, amountCv: 0.1 } };
    expect(defaultParameters(v1 as unknown as ModelSpec).map((p) => p.bind)).toContain("model.amountCv"); // legacy JSON
  });

  it("v2-only specs validate and get knobs without amountCv, sampling or truncateAtZero", () => {
    const rows = pipeline();
    expect(rows.model).not.toHaveProperty("amountCv");
    expect(errorsOf(rows)).toEqual([]);
    const noNoise = { ...rows, model: { ...rows.model, amountNoise: undefined } };
    expect(defaultParameters(noNoise as typeof rows).map((p) => p.bind)).not.toContain("model.amountCv");
    const vars = financials();
    expect(vars.model).not.toHaveProperty("sampling");
    expect(errorsOf(vars, monthlyFinancials.profiles)).toEqual([]);
  });

  it("compound knobs no longer throw", () => {
    const m = inventory().model as CompoundModel;
    expect(() => defaultParameters({ ...inventory(), model: { ...m, orderQuantity: 500 } })).not.toThrow();
    expect(defaultParameters({ ...inventory(), model: { ...m, orderQuantity: 500 } }).map((p) => p.bind)).toContain("model.orderQuantity");
  });
});

describe("schemas", () => {
  it("export ModelSpec / Proposal / ProposalChoice schemas", () => {
    const p = proposeModel("more than $400,000?", salesPipeline.dataset, salesPipeline.profiles, ctx);
    expect(ModelSpecSchema.safeParse(p.spec).success).toBe(true);
    const r = ProposalSchema.safeParse(p);
    if (!r.success) throw new Error(JSON.stringify(r.error.issues));
    const q = proposeModel("stockout at 900 units?", inventoryDemand.dataset, inventoryDemand.profiles, ctx);
    expect(ProposalSchema.safeParse(q).success).toBe(true);
    expect(ProposalChoiceSchema.safeParse({}).success).toBe(false);
  });
});
