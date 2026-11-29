/**
 * Safe arithmetic expressions for VariablesModel.expression.
 * Grammar (hand-written tokenizer + recursive descent; no eval / new Function):
 *   expr    := term (('+' | '-') term)*
 *   term    := unary (('*' | '/') unary)*
 *   unary   := ('-' | '+') unary | primary
 *   primary := number | identifier | func '(' expr (',' expr)* ')' | '(' expr ')'
 *   func    := min | max | abs
 * `parseExpression` returns the syntax tree (for the critic's unit algebra, C-27, and difference detection, C-18);
 * `compileExpression` compiles the same tree once into closures, so evaluation per period is cheap.
 */

type Token =
  | { kind: "num"; value: number; pos: number }
  | { kind: "id"; name: string; pos: number }
  | { kind: "op"; op: "+" | "-" | "*" | "/" | "(" | ")" | ","; pos: number }
  | { kind: "end"; pos: number };

type Vars = Record<string, number>;
type Compiled = (v: Vars) => number;

/** Syntax tree of a formula. Unary plus is dropped; min/max with one argument keep their call node. */
export type ExprNode =
  | { kind: "num"; value: number }
  | { kind: "var"; name: string }
  | { kind: "neg"; arg: ExprNode }
  | { kind: "bin"; op: "+" | "-" | "*" | "/"; left: ExprNode; right: ExprNode }
  | { kind: "call"; fn: "min" | "max" | "abs"; args: ExprNode[] };

const FUNCS = new Set(["min", "max", "abs"]);

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i++;
      continue;
    }
    if ((c >= "0" && c <= "9") || (c === "." && src[i + 1] >= "0" && src[i + 1] <= "9")) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new Error(`Bad number at position ${i + 1}.`);
      out.push({ kind: "num", value: Number(m[0]), pos: i });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ kind: "id", name: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if ("+-*/(),".includes(c)) {
      out.push({ kind: "op", op: c as "+", pos: i });
      i++;
      continue;
    }
    throw new Error(`Unexpected character '${c}' at position ${i + 1}. Allowed: numbers, input names, + - * / ( ), min(), max(), abs().`);
  }
  out.push({ kind: "end", pos: src.length });
  return out;
}

/** Parse a formula into its syntax tree. Throws the same readable errors as compileExpression. */
export function parseExpression(expr: string, allowedIds: string[]): ExprNode {
  if (typeof expr !== "string" || expr.trim() === "") throw new Error("The formula is empty.");
  const allowed = new Set(allowedIds);
  const tokens = tokenize(expr);
  let p = 0;
  const peek = () => tokens[p];
  const isOp = (t: Token, op: string) => t.kind === "op" && t.op === op;
  const describe = (t: Token) =>
    t.kind === "end" ? "end of formula" : t.kind === "num" ? `number ${t.value}` : t.kind === "id" ? `'${t.name}'` : `'${t.op}'`;
  const expect = (op: string) => {
    const t = peek();
    if (!isOp(t, op)) throw new Error(`Expected '${op}' but found ${describe(t)} at position ${t.pos + 1}.`);
    p++;
  };

  function parseExpr(): ExprNode {
    let left = parseTerm();
    for (;;) {
      const t = peek();
      if (isOp(t, "+") || isOp(t, "-")) {
        p++;
        left = { kind: "bin", op: (t as { op: "+" | "-" }).op, left, right: parseTerm() };
      } else return left;
    }
  }

  function parseTerm(): ExprNode {
    let left = parseUnary();
    for (;;) {
      const t = peek();
      if (isOp(t, "*") || isOp(t, "/")) {
        p++;
        left = { kind: "bin", op: (t as { op: "*" | "/" }).op, left, right: parseUnary() };
      } else return left;
    }
  }

  function parseUnary(): ExprNode {
    const t = peek();
    if (isOp(t, "-")) {
      p++;
      return { kind: "neg", arg: parseUnary() };
    }
    if (isOp(t, "+")) {
      p++;
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): ExprNode {
    const t = peek();
    if (t.kind === "num") {
      p++;
      return { kind: "num", value: t.value };
    }
    if (t.kind === "id") {
      p++;
      const next = peek();
      if (isOp(next, "(")) {
        if (!FUNCS.has(t.name)) throw new Error(`Unknown function '${t.name}'. Use min(), max() or abs().`);
        p++;
        const args: ExprNode[] = [parseExpr()];
        while (isOp(peek(), ",")) {
          p++;
          args.push(parseExpr());
        }
        expect(")");
        if (t.name === "abs" && args.length !== 1) throw new Error("abs() takes exactly one value.");
        return { kind: "call", fn: t.name as "min" | "max" | "abs", args };
      }
      if (!allowed.has(t.name)) {
        const list = allowedIds.length ? allowedIds.join(", ") : "(no inputs defined)";
        throw new Error(`Unknown variable '${t.name}'. Use one of: ${list}`);
      }
      return { kind: "var", name: t.name };
    }
    if (isOp(t, "(")) {
      p++;
      const inner = parseExpr();
      expect(")");
      return inner;
    }
    throw new Error(`Unexpected ${describe(t)} at position ${t.pos + 1}.`);
  }

  const root = parseExpr();
  const end = peek();
  if (end.kind !== "end") throw new Error(`Unexpected ${describe(end)} at position ${end.pos + 1}.`);
  return root;
}

function compileNode(n: ExprNode): Compiled {
  switch (n.kind) {
    case "num": {
      const k = n.value;
      return () => k;
    }
    case "var": {
      const name = n.name;
      return (v) => v[name];
    }
    case "neg": {
      const a = compileNode(n.arg);
      return (v) => -a(v);
    }
    case "bin": {
      const a = compileNode(n.left);
      const b = compileNode(n.right);
      switch (n.op) {
        case "+":
          return (v) => a(v) + b(v);
        case "-":
          return (v) => a(v) - b(v);
        case "*":
          return (v) => a(v) * b(v);
        case "/":
          return (v) => a(v) / b(v);
      }
      break;
    }
    case "call": {
      const args = n.args.map(compileNode);
      if (n.fn === "abs") {
        const a = args[0];
        return (v) => Math.abs(a(v));
      }
      if (args.length === 1) return args[0];
      if (n.fn === "min")
        return (v) => {
          let m = args[0](v);
          for (let i = 1; i < args.length; i++) {
            const x = args[i](v);
            if (x < m) m = x;
          }
          return m;
        };
      return (v) => {
        let m = args[0](v);
        for (let i = 1; i < args.length; i++) {
          const x = args[i](v);
          if (x > m) m = x;
        }
        return m;
      };
    }
  }
  throw new Error("Unknown expression node.");
}

export function compileExpression(expr: string, allowedIds: string[]): (vars: Record<string, number>) => number {
  return compileNode(parseExpression(expr, allowedIds));
}

/** Evaluate a syntax tree directly (slow path; use compileExpression in loops). */
export function evaluateExpression(n: ExprNode, vars: Record<string, number>): number {
  return compileNode(n)(vars);
}

const PREC: Record<"+" | "-" | "*" | "/", number> = { "+": 1, "-": 1, "*": 2, "/": 2 };

/** Print a syntax tree back to a formula with the minimum parentheses; parseExpression(formatExpression(t)) ≡ t. */
export function formatExpression(n: ExprNode): string {
  const fmt = (x: ExprNode, parentPrec: number, rightOfNonAssoc: boolean): string => {
    switch (x.kind) {
      case "num":
        return String(x.value);
      case "var":
        return x.name;
      case "neg": {
        const inner = x.arg.kind === "bin" ? `(${fmt(x.arg, 0, false)})` : fmt(x.arg, 3, false);
        return `-${inner}`;
      }
      case "call":
        return `${x.fn}(${x.args.map((a) => fmt(a, 0, false)).join(", ")})`;
      case "bin": {
        const p = PREC[x.op];
        // The parser is left-associative, so a right operand of equal precedence always keeps its parentheses.
        const s = `${fmt(x.left, p, false)} ${x.op} ${fmt(x.right, p, true)}`;
        const needs = p < parentPrec || (p === parentPrec && rightOfNonAssoc);
        return needs ? `(${s})` : s;
      }
    }
  };
  return fmt(n, 0, false);
}

/** Input ids referenced by a syntax tree (each once, in order of first use). */
export function expressionVariables(n: ExprNode): string[] {
  const out: string[] = [];
  const walk = (x: ExprNode) => {
    if (x.kind === "var") {
      if (!out.includes(x.name)) out.push(x.name);
    } else if (x.kind === "neg") walk(x.arg);
    else if (x.kind === "bin") {
      walk(x.left);
      walk(x.right);
    } else if (x.kind === "call") x.args.forEach(walk);
  };
  walk(n);
  return out;
}
