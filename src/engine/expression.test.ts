import { describe, expect, it } from "vitest";
import { compileExpression } from "./expression";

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
