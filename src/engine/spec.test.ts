import { describe, expect, it } from "vitest";
import { checkExpression, defaultParameters, getAtPath, ModelSpecSchema, ProposalChoiceSchema, ProposalSchema, setAtPath, validateSpec } from "./spec";
import { proposeModel } from "./propose";
import { monthlyFinancials, salesPipeline } from "./propose.fixtures";
import type { ModelSpec } from "./types";

const pipeline = () => proposeModel("more than $400,000?", salesPipeline.dataset, salesPipeline.profiles).spec;
const financials = () =>
  proposeModel("profit above 400k over the next 12 months", monthlyFinancials.dataset, monthlyFinancials.profiles).spec;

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
    const n = setAtPath(s, "model.amountCv", 0.25);
    expect(getAtPath(n, "model.amountCv")).toBe(0.25);
    expect(getAtPath(s, "model.amountCv")).toBe(0.1);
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
});

describe("schemas", () => {
  it("export ModelSpec / Proposal / ProposalChoice schemas", () => {
    const p = proposeModel("more than $400,000?", salesPipeline.dataset, salesPipeline.profiles);
    expect(ModelSpecSchema.safeParse(p.spec).success).toBe(true);
    expect(ProposalSchema.safeParse(p).success).toBe(true);
    expect(ProposalChoiceSchema.safeParse({}).success).toBe(false);
  });
});
