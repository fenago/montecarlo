/**
 * Safe arithmetic expressions for VariablesModel.expression.
 * Grammar (hand-written tokenizer + recursive descent; no eval / new Function):
 *   expr    := term (('+' | '-') term)*
 *   term    := unary (('*' | '/') unary)*
 *   unary   := ('-' | '+') unary | primary
 *   primary := number | identifier | func '(' expr (',' expr)* ')' | '(' expr ')'
 *   func    := min | max | abs
 * The expression is compiled once into a tree of closures, so evaluation per period is cheap.
 */

type Token =
  | { kind: "num"; value: number; pos: number }
  | { kind: "id"; name: string; pos: number }
  | { kind: "op"; op: "+" | "-" | "*" | "/" | "(" | ")" | ","; pos: number }
  | { kind: "end"; pos: number };

type Vars = Record<string, number>;
type Node = (v: Vars) => number;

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

export function compileExpression(expr: string, allowedIds: string[]): (vars: Record<string, number>) => number {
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

  function parseExpr(): Node {
    let left = parseTerm();
    for (;;) {
      const t = peek();
      if (isOp(t, "+")) {
        p++;
        const a = left;
        const b = parseTerm();
        left = (v) => a(v) + b(v);
      } else if (isOp(t, "-")) {
        p++;
        const a = left;
        const b = parseTerm();
        left = (v) => a(v) - b(v);
      } else return left;
    }
  }

  function parseTerm(): Node {
    let left = parseUnary();
    for (;;) {
      const t = peek();
      if (isOp(t, "*")) {
        p++;
        const a = left;
        const b = parseUnary();
        left = (v) => a(v) * b(v);
      } else if (isOp(t, "/")) {
        p++;
        const a = left;
        const b = parseUnary();
        left = (v) => a(v) / b(v);
      } else return left;
    }
  }

  function parseUnary(): Node {
    const t = peek();
    if (isOp(t, "-")) {
      p++;
      const a = parseUnary();
      return (v) => -a(v);
    }
    if (isOp(t, "+")) {
      p++;
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): Node {
    const t = peek();
    if (t.kind === "num") {
      p++;
      const k = t.value;
      return () => k;
    }
    if (t.kind === "id") {
      p++;
      const next = peek();
      if (isOp(next, "(")) {
        if (!FUNCS.has(t.name)) throw new Error(`Unknown function '${t.name}'. Use min(), max() or abs().`);
        p++;
        const args: Node[] = [parseExpr()];
        while (isOp(peek(), ",")) {
          p++;
          args.push(parseExpr());
        }
        expect(")");
        if (t.name === "abs") {
          if (args.length !== 1) throw new Error("abs() takes exactly one value.");
          const a = args[0];
          return (v) => Math.abs(a(v));
        }
        if (args.length === 1) return args[0];
        if (t.name === "min") return (v) => { let m = args[0](v); for (let i = 1; i < args.length; i++) { const x = args[i](v); if (x < m) m = x; } return m; };
        return (v) => { let m = args[0](v); for (let i = 1; i < args.length; i++) { const x = args[i](v); if (x > m) m = x; } return m; };
      }
      if (!allowed.has(t.name)) {
        const list = allowedIds.length ? allowedIds.join(", ") : "(no inputs defined)";
        throw new Error(`Unknown variable '${t.name}'. Use one of: ${list}`);
      }
      const name = t.name;
      return (v) => v[name];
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
