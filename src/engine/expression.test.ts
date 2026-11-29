import { describe, expect, it } from "vitest";
import { compileExpression, evaluateExpression, expressionVariables, formatExpression, parseExpression } from "./expression";
import { createRng } from "./rng";

const ev = (e: string, vars: Record<string, number> = {}) => compileExpression(e, Object.keys(vars))(vars);

describe("compileExpression", () => {
  it("respects precedence and associativity", () => {
    expect(ev("2 + 3 * 4")).toBe(14);
    expect(ev("(2 + 3) * 4")).toBe(20);
    expect(ev("10 - 4 - 3")).toBe(3);
    expect(ev("24 / 4 / 2")).toBe(3);
    expect(ev("2 * 3 - 8 / 4")).toBe(4);
  });

  it("handles unary minus and decimals", () => {
    expect(ev("-3 + 5")).toBe(2);
    expect(ev("-(2 + 3) * 2")).toBe(-10);
    expect(ev("2 * -3")).toBe(-6);
    expect(ev("--4")).toBe(4);
    expect(ev("0.5 + .25 + 1e2")).toBe(100.75);
  });

  it("evaluates variables and functions", () => {
    const f = compileExpression("revenue - expenses * 1.1", ["revenue", "expenses"]);
    expect(f({ revenue: 100, expenses: 50 })).toBeCloseTo(45);
    expect(ev("min(a, b, 3)", { a: 5, b: 4 })).toBe(3);
    expect(ev("max(a - b, 0)", { a: 2, b: 7 })).toBe(0);
    expect(ev("abs(a - b)", { a: 2, b: 7 })).toBe(5);
    expect(ev("max(1)")).toBe(1);
  });

  it("throws readable errors", () => {
    expect(() => compileExpression("revenue - cost", ["revenue", "expenses"])).toThrow(
      "Unknown variable 'cost'. Use one of: revenue, expenses",
    );
    expect(() => compileExpression("", [])).toThrow(/empty/);
    expect(() => compileExpression("2 +", [])).toThrow(/end of formula/);
    expect(() => compileExpression("(2 + 3", [])).toThrow(/Expected '\)'/);
    expect(() => compileExpression("2 3", [])).toThrow(/Unexpected/);
    expect(() => compileExpression("2 ^ 3", [])).toThrow(/Unexpected character '\^'/);
    expect(() => compileExpression("sqrt(4)", [])).toThrow(/Unknown function 'sqrt'/);
    expect(() => compileExpression("abs(1, 2)", [])).toThrow(/abs/);
    expect(() => compileExpression("alert(1)", [])).toThrow();
  });
});

describe("parseExpression (AST for the critic's unit check)", () => {
  const ids = ["revenue", "expenses", "a", "b", "c"];
  const formulas = [
    "revenue - expenses",
    "revenue - expenses * 1.1",
    "a - (b - c)",
    "a - b - c",
    "a / (b / c)",
    "a / b / c",
    "-(a + b) * 2",
    "2 * -3 + --a",
    "min(a, b, 3) + max(a - b, 0) * abs(c)",
    "max(1)",
    "+a * (b + c) / 2.5e-1",
    "((a))",
    "0.5 + .25 + 1e2",
  ];

  it("builds the tree", () => {
    expect(parseExpression("revenue - expenses * 1.1", ids)).toEqual({
      kind: "bin",
      op: "-",
      left: { kind: "var", name: "revenue" },
      right: { kind: "bin", op: "*", left: { kind: "var", name: "expenses" }, right: { kind: "num", value: 1.1 } },
    });
    expect(parseExpression("+a", ids)).toEqual({ kind: "var", name: "a" });
    expect(parseExpression("max(1)", ids)).toEqual({ kind: "call", fn: "max", args: [{ kind: "num", value: 1 }] });
    expect(expressionVariables(parseExpression("a * b - a / c", ids))).toEqual(["a", "b", "c"]);
  });

  it("round-trips with compileExpression (same value) and formatExpression (same tree)", () => {
    const rng = createRng(7);
    for (const f of formulas) {
      const tree = parseExpression(f, ids);
      expect(parseExpression(formatExpression(tree), ids)).toEqual(tree);
      const fn = compileExpression(f, ids);
      for (let k = 0; k < 20; k++) {
        const vars = Object.fromEntries(ids.map((id) => [id, (rng.next() - 0.5) * 200 || 1]));
        const want = fn(vars);
        expect(evaluateExpression(tree, vars)).toBe(want);
        expect(compileExpression(formatExpression(tree), ids)(vars)).toBe(want);
      }
    }
  });

  it("throws the same errors as compileExpression", () => {
    for (const bad of ["", "2 +", "(2 + 3", "2 3", "2 ^ 3", "sqrt(4)", "abs(1, 2)", "revenue - cost"]) {
      let a = "";
      let b = "";
      try {
        parseExpression(bad, ["revenue"]);
      } catch (e) {
        a = (e as Error).message;
      }
      try {
        compileExpression(bad, ["revenue"]);
      } catch (e) {
        b = (e as Error).message;
      }
      expect(a).not.toBe("");
      expect(a).toBe(b);
    }
  });
});
