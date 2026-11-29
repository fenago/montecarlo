/**
 * Model critic (owner: ai-model-proposer). robust-modeling.md §9, model-critic skill, copy.md §5.3.
 *
 * `critique` runs every check that needs only the spec, the prepared data, the profiles, the PrepReport and the
 * FitReports (C-01…C-25, C-27…C-29, C-31, C-32), and, when a SimulationResult is passed, the result checks C-16
 * (clipping), C-26 (target outside the simulated range) and C-30 (convergence), which carry `needsResult: true`.
 *
 * Every finding: stable `key` (what the UI dismisses), severity "fix" (statistician warn / critical) or "info",
 * `caps` (warn → B, critical → C; C-25 → C), a message in the user's column names and units that ends with what to
 * do, and ≤ 2 one-click `fixes` as SpecPatch (recommended first). The critic never blocks a run.
 * Pure: no React, no DOM, no src/data imports. Cheap enough for the main thread.
 */
import { compileExpression } from "./expression";
import { formatPeriod, resolveWindow, timeKey, tokens } from "./hints";
import { migrateSpec, V2_DEFAULTS } from "./migrate";
import { getAtPath, setAtPath } from "./spec";
import type {
  CanonicalSpec,
  CellValue,
  ColumnProfile,
  CompoundModel,
  CriticFinding,
  Dataset,
  Dependence,
  Distribution,
  FitReport,
  Granularity,
  JsonValue,
  ModelSpec,
  PrepReport,
  SimulationResult,
  SpecPatch,
  Unit,
  ValidationReport,
  VariableInput,
} from "./types";

export interface CritiqueInput {
  spec: ModelSpec | CanonicalSpec;
  dataset: Dataset; // prepared
  profiles: ColumnProfile[];
  prep: PrepReport;
  fits: FitReport[];
  validation?: Omit<ValidationReport, "grade" | "reasons">;
  result?: SimulationResult; // key-input sensitivity, and the result checks C-16, C-26, C-30
  question?: string;
}

/** Checks that need only the spec, data and reports (run on proposal and on every edit). */
export const CRITIC_CHECKS = [
  "C-01", "C-02", "C-03", "C-04", "C-05", "C-06", "C-07", "C-08", "C-09", "C-10", "C-11", "C-12", "C-13", "C-14",
  "C-15", "C-17", "C-18", "C-19", "C-20", "C-21", "C-22", "C-23", "C-24", "C-25", "C-27", "C-28", "C-29", "C-31",
  "C-32",
] as const;
/** Checks that need a SimulationResult (run after each run; `needsResult: true`). */
export const RESULT_CHECKS = ["C-16", "C-26", "C-30"] as const;

type Level = "critical" | "warn" | "info";
type Period = Exclude<Granularity, "irregular">;

// ---------- formatting ----------

const round = (x: number, d = 0) => Math.round(x * 10 ** d) / 10 ** d;

function fmtNumber(x: number): string {
  const a = Math.abs(x);
  if (a >= 1000) return Math.round(x).toLocaleString("en-US");
  if (a >= 10 || Number.isInteger(x)) return String(round(x, 1));
  return String(Number(x.toPrecision(3)));
}

function fmtMoney(x: number, sym: string): string {
  const a = Math.abs(x);
  const s = x < 0 ? "−" : "";
  if (a >= 1e6) return `${s}${sym}${round(a / 1e6, 1)}M`;
  if (a >= 1e5) return `${s}${sym}${Math.round(a / 1e3)}k`;
  return `${s}${sym}${Math.round(a).toLocaleString("en-US")}`;
}

function fmtPct(x: number): string {
  const p = x * 100;
  if (Math.abs(p) < 1 && p !== 0) return "less than 1%";
  return `${round(p, Math.abs(p) < 10 ? 1 : 0)}%`;
}

function fmtValue(x: number, unit: Unit | undefined, sym: string): string {
  if (unit === "currency") return fmtMoney(x, sym);
  if (unit === "days") return `${fmtNumber(x)} days`;
  if (unit === "units") return `${fmtNumber(x)} units`;
  if (unit === "percent") return x <= 1 ? fmtPct(x) : `${fmtNumber(x)}%`;
  return fmtNumber(x);
}

function listWords(xs: string[]): string {
  if (xs.length <= 1) return xs[0] ?? "";
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const PERIOD_ADJ: Record<Period, string> = { day: "daily", week: "weekly", month: "monthly", quarter: "quarterly", year: "yearly" };
const RANK: Record<Period, number> = { day: 0, week: 1, month: 2, quarter: 3, year: 4 };
const SEASON_M: Partial<Record<Period, number>> = { day: 7, week: 52, month: 12, quarter: 4 };

// ---------- small statistics ----------

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function ranks(xs: number[]): number[] {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(xs.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}

function pearson(a: number[], b: number[]): number {
  const ma = mean(a);
  const mb = mean(b);
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}

const spearman = (a: number[], b: number[]) => pearson(ranks(a), ranks(b));

/** §5.1: material if |ρ_s| ≥ 0.3 and the Fisher-z 95% CI (se = 1.06/√(n − 3)) excludes 0; needs ≥ 10 pairs. */
function material(rho: number, n: number): boolean {
  if (n < 10 || Math.abs(rho) < 0.3) return false;
  const z = Math.atanh(Math.max(-0.999999, Math.min(0.999999, rho)));
  return Math.abs(z) > 1.96 * (1.06 / Math.sqrt(n - 3));
}

/** OLS of y (or ln y when every y > 0) on t = 0..n−1. */
function trendTest(ys: number[]): { t: number; rate: number; log: boolean; residuals: number[] } | null {
  const n = ys.length;
  if (n < 8) return null;
  const log = ys.every((y) => y > 0);
  const v = log ? ys.map(Math.log) : ys;
  const tm = (n - 1) / 2;
  const vm = mean(v);
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (i - tm) ** 2;
    sxy += (i - tm) * (v[i] - vm);
  }
  const b = sxy / sxx;
  const a = vm - b * tm;
  const res = v.map((y, i) => y - (a + b * i));
  const s2 = res.reduce((s, r) => s + r * r, 0) / (n - 2);
  const se = Math.sqrt(s2 / sxx);
  const t = se > 0 ? b / se : b === 0 ? 0 : Infinity;
  return { t, rate: log ? Math.exp(b) - 1 : b, log, residuals: ys.map((y, i) => y - (log ? Math.exp(a + b * i) : a + b * i)) };
}

// ---------- nearest correlation matrix (Higham 2002, for C-21) ----------

function jacobiEigen(A: number[][]): { values: number[]; vectors: number[][] } {
  const n = A.length;
  const a = A.map((r) => r.slice());
  const v: number[][] = A.map((_, i) => A.map((__, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  return { values: a.map((r, i) => r[i]), vectors: v };
}

/** Alternating projections with Dykstra's correction; returns the matrix and the largest entry change. */
export function nearestCorrelation(R: number[][]): { matrix: number[][]; maxChange: number } {
  const n = R.length;
  let Y = R.map((r) => r.slice());
  let dS = R.map((r) => r.map(() => 0));
  for (let it = 0; it < 200; it++) {
    const Rk = Y.map((r, i) => r.map((x, j) => x - dS[i][j]));
    const { values, vectors } = jacobiEigen(Rk);
    const X = Rk.map((_, i) => Rk.map((__, j) => values.reduce((s, l, k) => s + Math.max(l, 0) * vectors[i][k] * vectors[j][k], 0)));
    dS = X.map((r, i) => r.map((x, j) => x - Rk[i][j]));
    const Yn = X.map((r, i) => r.map((x, j) => (i === j ? 1 : x)));
    let diff = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) diff += (Yn[i][j] - Y[i][j]) ** 2;
    Y = Yn;
    if (Math.sqrt(diff) < 1e-10) break;
  }
  let maxChange = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) maxChange = Math.max(maxChange, Math.abs(Y[i][j] - R[i][j]));
  return { matrix: Y, maxChange };
}

// ---------- units (C-27) ----------

type Dim = { any: true } | { num: true } | { d: Record<string, number> };

function dimOf(unit: Unit | undefined, timeUnit?: Period): Dim {
  const d: Record<string, number> = {};
  if (unit === "currency") d.currency = 1;
  else if (unit === "units") d.units = 1;
  else if (unit === "days") d.day = 1;
  else if (unit !== "percent") return { any: true };
  if (timeUnit) d[timeUnit] = (d[timeUnit] ?? 0) - 1;
  return { d };
}

const UNIT_WORDS: Record<string, string> = { currency: "money", units: "units", day: "days", week: "weeks", month: "months", quarter: "quarters", year: "years" };

function dimText(x: Dim): string {
  if (!("d" in x)) return "a plain number";
  const pos = Object.entries(x.d).filter(([, p]) => p > 0).map(([k]) => UNIT_WORDS[k] ?? k);
  const neg = Object.entries(x.d).filter(([, p]) => p < 0).map(([k]) => (UNIT_WORDS[k] ?? k).replace(/s$/, ""));
  if (pos.length === 0 && neg.length === 0) return "a plain number";
  return `${pos.join(" × ") || "1"}${neg.length ? ` per ${neg.join(" per ")}` : ""}`;
}

function dimEq(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if ((a[k] ?? 0) !== (b[k] ?? 0)) return false;
  return true;
}

function dimMul(a: Dim, b: Dim, sign: 1 | -1): Dim {
  if ("num" in a) return sign === 1 ? b : "d" in b ? { d: Object.fromEntries(Object.entries(b.d).map(([k, v]) => [k, -v])) } : b;
  if ("num" in b) return a;
  if ("any" in a || "any" in b) return { any: true };
  const d = { ...a.d };
  for (const [k, v] of Object.entries(b.d)) d[k] = (d[k] ?? 0) + sign * v;
  for (const k of Object.keys(d)) if (d[k] === 0) delete d[k];
  return { d };
}

interface UnitClash {
  a: string;
  ua: string;
  b: string;
  ub: string;
}

/** Walks the expression; returns the first + / − / min / max between different units (null when consistent). */
function unitClash(expr: string, dims: Record<string, { dim: Dim; label: string }>): UnitClash | null {
  const toks = expr.match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+|[A-Za-z_][A-Za-z0-9_]*|[-+*/(),]/g) ?? [];
  let p = 0;
  let clash: UnitClash | null = null;
  type Val = { dim: Dim; label: string };
  const join = (x: Val, y: Val, how: string): Val => {
    if ("d" in x.dim && "d" in y.dim) {
      if (!dimEq(x.dim.d, y.dim.d) && !clash) clash = { a: x.label, ua: dimText(x.dim), b: y.label, ub: dimText(y.dim) };
      return x;
    }
    if ("d" in x.dim) return x;
    if ("d" in y.dim) return y;
    return "any" in x.dim || "any" in y.dim ? { dim: { any: true }, label: how } : x;
  };
  const expr0 = (): Val => {
    let l = term();
    while (toks[p] === "+" || toks[p] === "-") {
      p++;
      l = join(l, term(), "the formula");
    }
    return l;
  };
  const term = (): Val => {
    let l = unary();
    while (toks[p] === "*" || toks[p] === "/") {
      const op = toks[p++];
      const r = unary();
      l = { dim: dimMul(l.dim, r.dim, op === "*" ? 1 : -1), label: `${l.label} ${op === "*" ? "×" : "÷"} ${r.label}` };
    }
    return l;
  };
  const unary = (): Val => {
    if (toks[p] === "-" || toks[p] === "+") {
      p++;
      return unary();
    }
    return primary();
  };
  const primary = (): Val => {
    const t = toks[p++];
    if (t === undefined) return { dim: { any: true }, label: "" };
    if (t === "(") {
      const v = expr0();
      if (toks[p] === ")") p++;
      return v;
    }
    if (/^[\d.]/.test(t)) return { dim: { num: true }, label: t };
    if (/^(min|max|abs)$/.test(t) && toks[p] === "(") {
      p++;
      let v = expr0();
      while (toks[p] === ",") {
        p++;
        v = join(v, expr0(), t);
      }
      if (toks[p] === ")") p++;
      return v;
    }
    return dims[t] ?? { dim: { any: true }, label: t };
  };
  try {
    expr0();
  } catch {
    return null;
  }
  return clash;
}

// ---------- distributions ----------

function distMean(d: Distribution, column: (c: string) => number[]): number | null {
  switch (d.type) {
    case "normal":
    case "lognormal":
      return d.mean;
    case "triangular":
      return (d.min + d.mode + d.max) / 3;
    case "pert":
      return (d.min + 4 * d.mode + d.max) / 6;
    case "uniform":
      return (d.min + d.max) / 2;
    case "constant":
      return d.value;
    case "empirical": {
      const xs = column(d.column);
      return xs.length ? mean(xs) : null;
    }
    default: {
      const g = d as { type: string; shape?: number; scale?: number; mean?: number };
      if (g.type === "gamma" && g.shape !== undefined && g.scale !== undefined) return g.shape * g.scale;
      if (g.type === "studentT" && g.mean !== undefined) return g.mean;
      return null;
    }
  }
}

// ---------- patches ----------

/**
 * Set `path` in the user's spec. If an ancestor doesn't exist in the raw spec (a v1 spec without `prep`, a model
 * without `dependence`), set the nearest missing ancestor to the canonical value with the change applied, so the
 * patched spec is complete.
 */
function setPatch(raw: unknown, canon: unknown, path: string, value: JsonValue | undefined): SpecPatch {
  const keys = path.split(".");
  for (let i = 1; i < keys.length; i++) {
    const prefix = keys.slice(0, i).join(".");
    if (getAtPath(raw, prefix) === undefined) {
      const base = getAtPath(canon, prefix);
      const start = base !== null && typeof base === "object" ? JSON.parse(JSON.stringify(base)) : {};
      return [{ path: prefix, value: setAtPath(start, keys.slice(i).join("."), value) as JsonValue }];
    }
  }
  return [{ path, value }];
}

// ---------- the critic ----------

interface InputRef {
  id: string;
  label: string;
  column?: string;
  dist: Distribution;
  unit?: Unit;
  timeUnit?: Period;
  path: string; // dot path of the VariableInput in the spec
  series: boolean;
}

const NONNEG_NAME = /^(amount|amounts|demand|demanded|units|unit|qty|quantity|duration|days|hours|weeks|lead|leadtime|price|prices|cost|costs|expense|expenses|revenue|revenues|sales|count|orders|customers|users|headcount|volume|stock|inventory|sold|fee|fees|budget|spend)$/;
const SIGNED_NAME = /^(profit|profits|margin|margins|change|delta|net|balance|growth|return|returns|pnl|variance|diff|difference|gain|loss|income)$/;
const STOCK_NAME = /^(balance|balances|inventory|onhand|stock|headcount|cash|level|backlog|subscribers|members|population|aum|outstanding|price|prices|nav)$/;
const FLOW_NAME = /^(demand|demanded|sales|sold|revenue|revenues|expense|expenses|cost|costs|new|added|orders|income|profit|spend|churned|signups|units)$/;
const OWNER_NAME = /^(owner|owners|assignee|assigned|resource|resources|person|who|engineer|developer|team|lead)$/;
const PROB_NAME = /prob|chance|likelihood|share|weight|odds|^p_|_p$/;

const NO_TREND_RE = /\bno (?:new |clear |real )?(?:trend|growth)\b|\b(?:flat|stable) (?:trend|over time)\b|\bdoesn'?t (?:grow|trend)\b|\bwithout (?:a )?(?:trend|growth)\b/i;
const INDEPENDENT_RE = /\bindependent\w*\b|\bon (?:its|their) own\b|\bseparately\b|\bdon'?t move together\b/i;
const BELL_RE = /\bbell[- ]?(?:curve|shaped)\b|\bnormal(?:ly)? distribut\w*\b|\bsymmetric\w*\b/i;

/** Run every no-result check. Findings are ordered critical → fix → info, then by check id. */
export function critique(input: CritiqueInput): CriticFinding[] {
  const { dataset, profiles, prep, fits, question } = input;
  const raw = input.spec;
  const spec = migrateSpec(raw, raw.context?.asOf ? { asOf: raw.context.asOf } : {});
  const model = spec.model;
  const asOf = spec.context.asOf;
  const sym = spec.output.currencySymbol ?? "$";
  const prof = new Map(profiles.map((p) => [p.name, p]));
  const hints = spec.context.hints.filter((h) => !h.dismissed && h.applied !== false);
  const out: (CriticFinding & { level: Level })[] = [];

  const add = (
    id: string,
    keyPart: string,
    level: Level,
    message: string,
    opts: { inputs?: string[]; fixes?: { label: string; patch: SpecPatch }[]; caps?: "B" | "C"; needsResult?: boolean } = {},
  ) => {
    const key = keyPart ? `${id}:${keyPart}` : id;
    if (out.some((f) => f.key === key)) return;
    const f: CriticFinding & { level: Level } = {
      id,
      key,
      severity: level === "info" ? "info" : "fix",
      message,
      level,
    };
    const caps = opts.caps ?? (level === "critical" ? "C" : level === "warn" ? "B" : undefined);
    if (caps) f.caps = caps;
    if (opts.inputs?.length) f.inputs = opts.inputs;
    if (opts.fixes?.length) f.fixes = opts.fixes.slice(0, 2);
    if (opts.needsResult) f.needsResult = true;
    out.push(f);
  };
  const patch = (path: string, value: JsonValue | undefined) => setPatch(raw, spec, path, value);

  // --- data access ---
  const numbersOf = (c: string): number[] => {
    const xs: number[] = [];
    for (const r of dataset.rows) {
      const v = r[c];
      if (typeof v === "number" && Number.isFinite(v)) xs.push(v);
    }
    return xs;
  };
  const unitOf = (c: string | undefined): Unit | undefined => {
    if (!c) return undefined;
    const p = prof.get(c);
    if (!p) return undefined;
    if (p.unit) return p.unit;
    if (p.type === "currency") return "currency";
    if (p.type === "percent" || p.type === "probability") return "percent";
    if (p.roles.includes("duration")) return "days";
    return undefined;
  };
  const timeProfile =
    (model.kind === "variables" && model.timeSeries && prof.get(model.timeSeries.timeColumn)) ||
    (model.kind === "compound" && model.timeColumn && prof.get(model.timeColumn)) ||
    profiles.find((p) => p.type === "date") ||
    profiles.find((p) => p.roles.includes("period"));
  const timeColumn = timeProfile?.name;

  /** Raw row index for each prepared row (0-based), reconstructed from the PrepReport; null when it can't be. */
  const rawIndex: number[] | null = (() => {
    if (dataset.rows.length === prep.rowsIn) return dataset.rows.map((_, i) => i);
    const gone = new Set<number>();
    for (const e of prep.excluded) if (e.column === undefined) gone.add(e.row);
    for (const d of prep.duplicates) if (d.action === "drop") gone.add(d.row);
    const kept: number[] = [];
    for (let i = 0; i < prep.rowsIn; i++) if (!gone.has(i)) kept.push(i);
    return kept.length === dataset.rows.length ? kept : null;
  })();
  const preparedOf = (rawRow: number): number | undefined => {
    if (!rawIndex) return undefined;
    const i = rawIndex.indexOf(rawRow);
    return i >= 0 ? i : undefined;
  };
  const labelColumn = model.kind === "rows" ? model.labelColumn : undefined;
  const rowRef = (rawRow: number): string => {
    const pi = preparedOf(rawRow);
    const label = labelColumn && pi !== undefined ? dataset.rows[pi]?.[labelColumn] : undefined;
    return label !== undefined && label !== null && label !== "" ? `row ${rawRow + 1} (${label})` : `row ${rawRow + 1}`;
  };
  const rowsRef = (rows: number[]): string => {
    const shown = rows.slice(0, 3).map(rowRef);
    return rows.length > 3 ? `${shown.join(", ")} and ${rows.length - 3} more` : listWords(shown);
  };

  /** Series values of a column in time order (the time column, when there is one, sorts the rows). */
  const seriesOf = (c: string): number[] => {
    const rows = dataset.rows
      .map((r, i) => ({ v: r[c], k: timeColumn ? timeKey(r[timeColumn] as CellValue) : null, i }))
      .filter((x): x is { v: number; k: string | null; i: number } => typeof x.v === "number" && Number.isFinite(x.v));
    if (rows.every((x) => x.k !== null)) rows.sort((a, b) => (a.k! < b.k! ? -1 : a.k! > b.k! ? 1 : a.i - b.i));
    return rows.map((x) => x.v);
  };

  // --- inputs ---
  const inputs: InputRef[] = [];
  const pushInput = (i: VariableInput, path: string, series: boolean) =>
    inputs.push({
      id: i.id,
      label: i.label,
      column: i.column,
      dist: i.dist,
      unit: i.unit ?? unitOf(i.column),
      ...(i.timeUnit ? { timeUnit: i.timeUnit } : {}),
      path,
      series,
    });
  if (model.kind === "variables") model.inputs.forEach((i, k) => pushInput(i, `model.inputs.${k}`, !!model.timeSeries?.series.includes(i.id)));
  if (model.kind === "compound") {
    pushInput(model.demand, "model.demand", false);
    pushInput(model.leadTime, "model.leadTime", false);
  }
  const inputName = (i: InputRef) => i.column ?? i.label;
  const fitOf = (i: InputRef) => fits.find((f) => f.id === i.id) ?? (i.column ? fits.find((f) => f.column === i.column) : undefined);
  const expression = model.kind === "variables" ? model.expression : "";
  const usedIds = new Set((expression.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []).filter((t) => !/^(min|max|abs)$/.test(t)));
  const isKey = (i: InputRef): boolean => {
    const sens = input.result?.sensitivity;
    if (sens?.length) {
      const s = sens.find((x) => x.label === i.label || x.label === i.id || x.label === i.column);
      return s ? Math.abs(s.rho) >= 0.3 : false;
    }
    return model.kind === "compound" || usedIds.has(i.id);
  };
  const modelColumns = new Set<string>();
  if (model.kind === "rows") {
    for (const c of [model.amountColumn, model.probabilityColumn, model.lowColumn, model.modeColumn, model.highColumn]) if (c) modelColumns.add(c);
  } else for (const i of inputs) if (i.column) modelColumns.add(i.column);

  // --- time series helpers ---
  const ts = model.kind === "variables" ? model.timeSeries : undefined;
  const grain: Period | undefined =
    ts?.granularity ??
    (timeProfile?.granularity && timeProfile.granularity !== "irregular" ? timeProfile.granularity : undefined) ??
    (prep.granularity && prep.granularity !== "irregular" ? prep.granularity : undefined) ??
    (model.kind === "variables" && model.periodLabel && model.periodLabel in RANK ? (model.periodLabel as Period) : undefined);
  const periodWord = (model.kind === "variables" ? model.periodLabel : undefined) ?? grain ?? "period";
  const isProjection = model.kind === "variables" && (spec.template === "period-projection" || !!ts);
  const historyN = (): number => {
    const ns = inputs.filter((i) => i.column && (i.series || usedIds.has(i.id))).map((i) => fitOf(i)?.n ?? numbersOf(i.column!).length);
    return ns.length ? Math.min(...ns) : dataset.rows.length;
  };
  /** Is there a significant trend in this column? Prefers the statistician's series summary. */
  const trendOf = (c: string): { significant: boolean; rate: number; log: boolean } | null => {
    const f = fits.find((x) => x.column === c && x.series);
    if (f?.series) {
      const s = f.series;
      const sig = s.tStat !== undefined ? Math.abs(s.tStat) > 2 : s.trend !== "none";
      if (s.trend !== "none" || s.tStat !== undefined) return { significant: sig, rate: s.slopePerPeriod, log: s.trend === "loglinear" };
    }
    if (!timeColumn) return null;
    const r = trendTest(seriesOf(c));
    return r ? { significant: Math.abs(r.t) > 2, rate: r.rate, log: r.log } : null;
  };
  const trendRate = (c: string, t: { rate: number; log: boolean }) => (t.log ? fmtPct(t.rate) : fmtValue(t.rate, unitOf(c), sym));
  const includeGrowthFix = (): { label: string; patch: SpecPatch } | undefined => {
    if (model.kind !== "variables") return undefined;
    if (ts) return { label: "Include growth", patch: patch("model.timeSeries.trend", "auto") };
    if (!timeColumn || !grain) return undefined;
    const series = inputs.filter((i) => i.column && usedIds.has(i.id)).map((i) => i.id);
    if (!series.length) return undefined;
    return {
      label: "Include growth",
      patch: patch("model.timeSeries", {
        timeColumn,
        granularity: grain,
        series,
        trend: "auto",
        seasonality: "auto",
        residuals: "bootstrap",
        trendUncertainty: true,
      }),
    };
  };

  const paramMode = model.kind === "rows" ? undefined : model.paramUncertainty;

  // ================= C-01 too little data =================
  for (const i of inputs) {
    const f = fitOf(i);
    if (!f || f.source !== "data") continue;
    const name = inputName(i);
    const on = paramMode === "on" || (paramMode === "auto" && f.paramUncertainty);
    const fix = !on && paramMode !== undefined ? [{ label: "Account for limited data", patch: patch("model.paramUncertainty", "on") }] : [];
    if (f.n < 3) {
      add("C-01", i.id, "critical", `${name} has only ${f.n} value${f.n === 1 ? "" : "s"}, which is too few to learn a range from. Enter a low, likely and high value for it instead.`, { inputs: [i.id] });
    } else if (f.n < 8) {
      add("C-01", i.id, "warn", `Only ${f.n} values for ${name}. With this little history, the range shown is probably too narrow.${on ? " We already allow for limited data; more history would help most." : ""}`, { inputs: [i.id], fixes: fix });
    } else if (f.n < 30 && !on && paramMode !== undefined) {
      add("C-01", i.id, "warn", `Only ${f.n} values for ${name}. With this little history, the range shown is probably too narrow.`, { inputs: [i.id], fixes: fix });
    }
  }

  // ================= C-02 too short for trend =================
  if (ts && ts.trend !== "none") {
    const n = historyN();
    if (n < 8) add("C-02", "", "warn", `With only ${plural(n, periodWord)} of history we can't detect growth reliably, so the model assumes none. Add more history if you have it.`);
  }

  // ================= C-03 missing values =================
  for (const c of modelColumns) {
    const excluded = prep.excluded.filter((e) => e.column === c && e.reason === "missing");
    const imputed = prep.changed.filter((e) => e.column === c && /^(imputed|interpolated|zero)/.test(e.reason));
    const blank = prof.get(c)?.missing ?? 0;
    const k = excluded.length + imputed.length + blank;
    if (k === 0) continue;
    const share = k / Math.max(1, prep.rowsIn);
    const impact = excluded.reduce((s, e) => s + (e.expectedImpact ?? 0), 0);
    const fillFix = { label: "Fill with typical value", patch: patch(`prep.columns.${c}.missing`, "impute-median") };
    if (share > 0.3) {
      add("C-03", c, "critical", `${k} of ${prep.rowsIn} rows (${fmtPct(share)}) have no ${c}, so its shape is mostly guesswork. Fill the blanks in your file if you can.`, { inputs: [c], ...(imputed.length ? {} : { fixes: [fillFix] }) });
    } else if (model.kind === "rows" && excluded.length > 0) {
      const worth = impact > 0 ? ` (worth about ${fmtValue(impact, spec.output.unit, sym)} to the result, on average)` : "";
      add("C-03", c, "warn", `${plural(excluded.length, "row")} ${excluded.length === 1 ? "is" : "are"} missing ${c} (${rowsRef(excluded.map((e) => e.row))}); we left ${excluded.length === 1 ? "it" : "them"} out${worth}. Fill ${excluded.length === 1 ? "it" : "them"} with the typical value to keep ${excluded.length === 1 ? "it" : "them"} in.`, { inputs: [c], fixes: [fillFix] });
    } else if (share > 0.05) {
      add("C-03", c, "warn", `${k} of ${prep.rowsIn} values of ${c} are blank (${fmtPct(share)}). ${imputed.length ? "We filled them with the typical value." : "We left them out of its shape."} Check that blanks don't mean something, like zero.`, { inputs: [c], ...(imputed.length ? {} : { fixes: [fillFix] }) });
    }
  }

  // ================= C-05 magnitude typo, C-04 influential outlier =================
  const typoRows = new Set<string>();
  const excludeRowsFix = (c: string, rows: number[], label = "Leave them out") => {
    const current = spec.prep.columns?.[c]?.excludeRows ?? [];
    return { label, patch: patch(`prep.columns.${c}.excludeRows`, [...new Set([...current, ...rows])].sort((a, b) => a - b)) };
  };
  for (const o of prep.outliers) {
    if (!modelColumns.has(o.column) || o.action !== "keep" || Math.abs(o.z) <= 3.5) continue;
    const p95 = prof.get(o.column)?.numeric?.p95;
    if (p95 !== undefined && p95 > 0 && o.value > 10 * p95) {
      typoRows.add(`${o.column}:${o.row}`);
      add("C-05", `${o.column}:${o.row}`, "warn", `${fmtValue(o.value, unitOf(o.column), sym)} in ${o.column} (${rowRef(o.row)}) is over 10 times the typical value. Is there an extra zero, or a different unit? Fix it in your file, or leave it out.`, {
        inputs: [o.column],
        fixes: [excludeRowsFix(o.column, [o.row], "Leave it out")],
      });
    }
  }
  const byCol = new Map<string, PrepReport["outliers"]>();
  for (const o of prep.outliers) {
    if (!modelColumns.has(o.column) || o.action !== "keep" || !(o.extreme || Math.abs(o.z) > 3.5) || typoRows.has(`${o.column}:${o.row}`)) continue;
    byCol.set(o.column, [...(byCol.get(o.column) ?? []), o]);
  }
  for (const [c, os] of byCol) {
    const effect = outlierEffect(c, os);
    if (effect === null || effect <= 0.1) continue;
    const examples = os.slice(0, 3).map((o) => `${fmtValue(o.value, unitOf(c), sym)} on ${rowRef(o.row)}`).join(", ");
    add(
      "C-04",
      c,
      "warn",
      `${c} has ${os.length === 1 ? "an unusual value" : `${os.length} unusual values`} (${examples}) that ${os.length === 1 ? "moves" : "move"} the result by about ${fmtPct(effect)}. Keep ${os.length === 1 ? "it" : "them"} if ${os.length === 1 ? "it" : "they"} could happen again; otherwise leave ${os.length === 1 ? "it" : "them"} out.`,
      { inputs: [c], fixes: [excludeRowsFix(c, os.map((o) => o.row), os.length === 1 ? "Leave it out" : "Leave them out"), { label: os.length === 1 ? "Cap it" : "Cap them", patch: patch(`prep.columns.${c}.outliers`, "cap") }] },
    );
  }
  function outlierEffect(c: string, os: PrepReport["outliers"]): number | null {
    if (model.kind === "rows") {
      const contrib = (r: Record<string, CellValue>): number => {
        const num = (k?: string) => (k && typeof r[k] === "number" ? (r[k] as number) : NaN);
        if (model.lowColumn && model.modeColumn && model.highColumn) {
          const v = (num(model.lowColumn) + 4 * num(model.modeColumn) + num(model.highColumn)) / 6;
          return Number.isFinite(v) ? v : 0;
        }
        const a = num(model.amountColumn);
        const p = model.probabilityColumn ? num(model.probabilityColumn) : 1;
        return Number.isFinite(a) && Number.isFinite(p) ? a * p * model.probabilityMultiplier : 0;
      };
      const total = dataset.rows.reduce((s, r) => s + contrib(r), 0);
      let removed = 0;
      for (const o of os) {
        const pi = preparedOf(o.row) ?? dataset.rows.findIndex((r) => r[c] === o.value);
        if (pi === undefined || pi < 0) continue;
        removed += contrib(dataset.rows[pi]);
      }
      const rest = total - removed;
      return rest !== 0 ? Math.abs(removed / rest) : null;
    }
    const xs = numbersOf(c);
    const left = [...xs];
    for (const o of os) {
      const k = left.indexOf(o.value);
      if (k >= 0) left.splice(k, 1);
    }
    if (left.length === 0 || left.length === xs.length) return null;
    const mAll = mean(xs);
    const mWo = mean(left);
    const using = inputs.filter((i) => i.column === c);
    if (model.kind === "variables" && using.length) {
      const ids = inputs.map((i) => i.id);
      try {
        const f = compileExpression(model.expression, ids);
        const means: Record<string, number> = {};
        for (const i of inputs) means[i.id] = (i.column ? mean(numbersOf(i.column)) : distMean(i.dist, numbersOf)) ?? 0;
        const base = f(means);
        for (const i of using) means[i.id] = mWo;
        const without = f(means);
        return without !== 0 ? Math.abs((base - without) / without) : null;
      } catch {
        /* fall through to the column mean */
      }
    }
    return mWo !== 0 ? Math.abs((mAll - mWo) / mWo) : null;
  }

  // ================= C-06 mixed probability scale =================
  {
    const rescaled = new Map<string, PrepReport["changed"]>();
    for (const e of prep.changed) if (e.reason === "rescaled") rescaled.set(e.column, [...(rescaled.get(e.column) ?? []), e]);
    for (const [c, es] of rescaled) {
      const n = prof.get(c)?.count ?? dataset.rows.length;
      if (es.length / Math.max(1, n) >= 0.5) continue; // a whole-column percent scale is the Data-step flag, not a check
      const e0 = es[0];
      add("C-06", c, "warn", `Some ${c} values look like percentages (${es.length === 1 ? rowRef(e0.row) : rowsRef(es.map((e) => e.row))}), so we read ${e0.from} as ${fmtPct(e0.to)}. Check ${es.length === 1 ? "that value" : "those values"} in your file.`, { inputs: [c] });
    }
    // Defence in depth: the profile's scaleMix says the column mixes scales even when prep recorded no rescale.
    const probCols = new Set<string>();
    if (model.kind === "rows" && model.probabilityColumn) probCols.add(model.probabilityColumn);
    for (const c of modelColumns) if (prof.get(c)?.type === "probability") probCols.add(c);
    for (const c of probCols) {
      if (rescaled.has(c)) continue;
      const mix = prof.get(c)?.scaleMix;
      if (!mix || mix.percents === 0 || mix.fractions === 0 || mix.percents >= mix.fractions) continue; // not mixed, or a whole-column percent scale
      const hits: number[] = [];
      const vals: number[] = [];
      dataset.rows.forEach((r, pi) => {
        const v = r[c];
        if (typeof v === "number" && v > 1 && v <= 100) {
          hits.push(rawIndex ? rawIndex[pi] : pi);
          vals.push(v);
        }
      });
      const where = hits.length ? ` (${hits.length === 1 ? rowRef(hits[0]) : rowsRef(hits)})` : "";
      const one = mix.percents === 1;
      const first = vals.length ? `${vals[0]} should probably be ${fmtPct(vals[0] / 100)}` : "they may be read on the wrong scale";
      add("C-06", c, "warn", `${one ? "One" : `${mix.percents}`} ${c} ${one ? "value looks" : "values look"} like ${one ? "a percentage" : "percentages"}${where} while the rest are between 0 and 1, so ${first}. Check ${one ? "that value" : "those values"} in your file.`, { inputs: [c] });
    }
  }

  // ================= C-07 inconsistent three-point =================
  if (model.kind === "rows" && model.lowColumn && model.modeColumn && model.highColumn) {
    const cols = [model.lowColumn, model.modeColumn, model.highColumn];
    const rows = new Set(prep.changed.filter((e) => e.reason === "swapped" && cols.includes(e.column)).map((e) => e.row));
    if (rawIndex) {
      dataset.rows.forEach((r, pi) => {
        const [l, m, h] = cols.map((c) => r[c]);
        if (typeof l === "number" && typeof m === "number" && typeof h === "number" && !(l <= m && m <= h)) rows.add(rawIndex[pi]);
      });
    }
    if (rows.size) {
      const list = [...rows].sort((a, b) => a - b);
      add("C-07", "", "warn", `${cap1(rowsRef(list))}: the most likely value isn't between the low and high, so we put them in order. Check ${list.length === 1 ? "that row" : "those rows"} in your file.`, { inputs: cols });
    }
  }

  // ================= C-08 impossible sign =================
  for (const c of modelColumns) {
    const p = prof.get(c);
    const ts0 = tokens(c);
    const boundHint = hints.some((h) => h.kind === "bounds" && (h.min ?? -1) >= 0 && (!h.column || h.column === c));
    const nonNeg =
      boundHint ||
      p?.type === "probability" ||
      ((ts0.some((t) => NONNEG_NAME.test(t)) || p?.roles.some((r) => r === "amount" || r === "quantity" || r === "duration" || r === "low" || r === "mode" || r === "high")) &&
        !ts0.some((t) => SIGNED_NAME.test(t)));
    if (!nonNeg) continue;
    const neg: number[] = [];
    dataset.rows.forEach((r, pi) => {
      const v = r[c];
      if (typeof v === "number" && v < 0) neg.push(rawIndex ? rawIndex[pi] : pi);
    });
    if (!neg.length) continue;
    add("C-08", c, "warn", `${c} has negative values (${rowsRef(neg)})${boundHint ? ", which your notes say can't happen" : ""}. Is that right? If not, fix them in your file or leave them out.`, {
      inputs: [c],
      ...(rawIndex ? { fixes: [excludeRowsFix(c, neg, neg.length === 1 ? "Leave it out" : "Leave them out")] } : {}),
    });
  }

  // ================= C-09 duplicates =================
  {
    const exact = prep.duplicates.filter((d) => d.exact);
    const kept = exact.filter((d) => d.action === "keep");
    const dropped = exact.filter((d) => d.action === "drop");
    const noun = rowNoun();
    if (dropped.length) add("C-09", "dropped", "info", `${plural(dropped.length, "row")} ${dropped.length === 1 ? "was an exact duplicate" : "were exact duplicates"} (${rowsRef(dropped.map((d) => d.row))}); we counted each ${noun} once.`);
    if (kept.length) {
      const warn = model.kind === "rows";
      add("C-09", "kept", warn ? "warn" : "info", warn
        ? `${plural(kept.length, "row")} ${kept.length === 1 ? "appears" : "appear"} twice (${rowsRef(kept.map((d) => d.row))}). ${kept.length === 1 ? "If it's" : "If they're"} the same ${noun}, ${kept.length === 1 ? "it's" : "they're"} counted twice.`
        : `${plural(kept.length, "row")} ${kept.length === 1 ? "repeats" : "repeat"} an earlier row exactly (${rowsRef(kept.map((d) => d.row))}). We kept ${kept.length === 1 ? "it" : "them"}, since identical values can be real.`,
      warn ? { fixes: [{ label: "Remove duplicates", patch: patch("prep.duplicates", "drop") }] } : {});
    }
    const keys = prep.duplicates.filter((d) => !d.exact);
    if (keys.length) {
      const first = keys[0];
      const name = labelColumn && preparedOf(first.row) !== undefined ? dataset.rows[preparedOf(first.row)!][labelColumn] : undefined;
      add("C-09", "keys", "warn", `${name ? `There are two different rows for ${name}` : `${cap1(rowRef(first.row))} has the same name as ${rowRef(first.firstRow)} but different values`}${keys.length > 1 ? `, and ${plural(keys.length - 1, "more pair")} like it` : ""}. Check which one is right.`);
    }
  }
  function rowNoun(): string {
    const rm = hints.find((h) => h.kind === "rowMeaning" && h.is === "item") as { noun?: string } | undefined;
    if (rm?.noun) return rm.noun;
    if (spec.template === "weighted-pipeline") return "deal";
    if (spec.template === "three-point-rollup") return "task";
    return "row";
  }

  // ================= C-10 probabilities don't sum =================
  if (model.kind === "variables") {
    const probIds = inputs.filter((i) => usedIds.has(i.id) && (prof.get(i.column ?? "")?.type === "probability" || PROB_NAME.test(i.id.toLowerCase()) || PROB_NAME.test((i.column ?? "").toLowerCase())));
    if (probIds.length >= 2) {
      // mixture form: top-level terms of the sum each contain exactly one probability input as a factor
      const terms = splitTopLevel(model.expression);
      const mixture = terms.length >= 2 && terms.every((t) => probIds.filter((p) => new RegExp(`\\b${p.id}\\b`).test(t)).length === 1);
      if (mixture) {
        const s = probIds.reduce((acc, i) => acc + (distMean(i.dist, numbersOf) ?? NaN), 0);
        if (Number.isFinite(s) && Math.abs(s - 1) > 0.01)
          add("C-10", "", "critical", `The scenario chances (${listWords(probIds.map(inputName))}) add up to ${fmtPct(s)}, not 100%. Adjust them so they add up, or the result will count too much or too little.`, { inputs: probIds.map((i) => i.id) });
      }
    }
  }

  // ================= C-11 poor fit =================
  for (const i of inputs) {
    const f = fitOf(i);
    if (!f || f.gof.verdict !== "poor" || !isKey(i) || i.series) continue;
    const skew = i.column ? prof.get(i.column)?.numeric?.skew : undefined;
    const feature = skew === undefined ? "an unusual shape" : skew > 1 ? "a long tail of large values" : skew < -1 ? "a long tail of small values" : "an unusual shape, perhaps two peaks";
    const fixes = i.column && i.dist.type !== "empirical"
      ? [{ label: "Replay your history instead", patch: [...patch(`${i.path}.dist`, { type: "empirical", column: i.column, ...(prof.get(i.column)?.discrete ? { discrete: true } : {}) }), ...patch(`${i.path}.fitMode`, "empirical")] }]
      : [];
    add("C-11", i.id, "warn", `No standard shape fits ${inputName(i)} well — it has ${feature}. Replaying your history follows the data more closely.`, { inputs: [i.id], fixes });
  }

  // ================= C-12 empirical can't extrapolate =================
  if (model.kind === "variables") {
    for (const i of inputs) {
      if (i.dist.type !== "empirical" || i.dist.smooth || i.dist.discrete || i.series || !usedIds.has(i.id)) continue;
      const xs = numbersOf(i.dist.column);
      if (!xs.length) continue;
      const max = Math.max(...xs);
      const min = Math.min(...xs);
      const single = model.expression.trim() === i.id && model.horizon === 1;
      const beyond = single && spec.target && (spec.target.value > max || spec.target.value < min);
      if (!beyond && !(model.horizon > 1)) continue;
      const smooth = { label: "Allow slightly bigger swings", patch: patch(`${i.path}.dist.smooth`, true) };
      add("C-12", i.id, "info", beyond
        ? `Your target ${fmtValue(spec.target!.value, i.unit, sym)} is outside every ${i.dist.column} in your history, and replaying history never goes beyond ${fmtValue(spec.target!.value > max ? max : min, i.unit, sym)}. We can let it reach a little past your history.`
        : `Replaying history never gives a ${i.dist.column} above ${fmtValue(max, i.unit, sym)} or below ${fmtValue(min, i.unit, sym)} in any ${periodWord}. If bigger swings could happen, allow for them.`,
      { inputs: [i.id], fixes: [smooth] });
    }
  }

  // ================= C-13 irregular time axis =================
  {
    // ADR 0006: "irregular" granularity means "no calendar grain" (e.g. a 1, 2, 3 … period index), not uneven
    // spacing; only `regular === false` is uneven.
    const usesTime = !!ts || (model.kind === "compound" && !!model.timeColumn && model.dailyMethod !== "iid");
    const irregular = timeProfile?.regular === false || (prep.timeColumn === timeColumn && prep.regular === false);
    if (usesTime && irregular && timeColumn) {
      const g = ts?.granularity ?? grain;
      add("C-13", timeColumn, "critical", `The dates in ${timeColumn} are unevenly spaced, so the pattern over time is unreliable.${g ? ` Add up your rows into one per ${g} (with blanks for missing ${g}s) and load the file again.` : " Add up your rows into one per period and load the file again."}`, { inputs: [timeColumn] });
    }
  }

  // ================= C-14 extrapolation =================
  if (isProjection && model.kind === "variables" && model.horizon > 1) {
    const n = historyN();
    const h = model.horizon;
    if (h > n / 2) {
      const k = Math.max(1, Math.floor(n / 2));
      const msg = `You're projecting ${plural(h, periodWord)} from ${plural(n, periodWord)} of history; treat the far end as a rough guide.`;
      add("C-14", "", h > n ? "critical" : "warn", msg, k < h ? { fixes: [{ label: `Project ${plural(k, periodWord)} instead`, patch: patch("model.horizon", k) }] } : {});
    }
  }

  // ================= C-15 seasonality without two cycles =================
  if (ts && grain) {
    const m = SEASON_M[grain];
    const hint = hints.find((h) => h.kind === "seasonality" && h.on);
    const n = historyN();
    if (m && n < 2 * m && (ts.seasonality === "on" || hint)) {
      const fromNotes = !!hint && ts.seasonality !== "on";
      const msg = fromNotes
        ? `Your notes say the business is seasonal, but ${plural(n, grain)} isn't enough to measure the pattern reliably (we need ${2 * m}). Turn seasons off unless you're sure.`
        : `We need two full ${grain === "day" ? "weeks" : "years"} (${2 * m} ${grain}s) to learn a repeating pattern; you have ${n}. Turn seasons off unless you're sure.`;
      add("C-15", "", "warn", msg, { fixes: ts.seasonality !== "off" ? [{ label: "Turn seasons off", patch: patch("model.timeSeries.seasonality", "off") }] : [] });
    }
  }

  // ================= C-17 serial-tasks assumption =================
  if (spec.template === "three-point-rollup") {
    const owner = dataset.columns.find((c) => tokens(c).some((t) => OWNER_NAME.test(t)));
    if (owner) add("C-17", owner, "info", `We add the tasks one after another. Your file has ${owner}, so if different people work in parallel, the total will be shorter.`, { inputs: [owner] });
  }

  // ================= C-18 fragile difference, C-20 correlation ignored, C-31 independent =================
  const pairsOf = (): { a: InputRef; b: InputRef; rho: number; n: number }[] => {
    const cand = inputs.filter((i) => i.column && usedIds.has(i.id));
    const res: { a: InputRef; b: InputRef; rho: number; n: number }[] = [];
    const detrend = isProjection && !!timeColumn;
    for (let x = 0; x < cand.length; x++)
      for (let y = x + 1; y < cand.length; y++) {
        const [a, b] = [cand[x], cand[y]];
        if (a.column === b.column) continue;
        let va: number[] = [];
        let vb: number[] = [];
        if (detrend) {
          const sa = seriesOf(a.column!);
          const sb = seriesOf(b.column!);
          if (sa.length !== sb.length) continue;
          const ta = trendTest(sa);
          const tb = trendTest(sb);
          va = ta ? ta.residuals : sa;
          vb = tb ? tb.residuals : sb;
        } else {
          for (const r of dataset.rows) {
            const u = r[a.column!];
            const v = r[b.column!];
            if (typeof u === "number" && typeof v === "number") {
              va.push(u);
              vb.push(v);
            }
          }
        }
        if (va.length < 10) continue;
        const matrix = model.kind === "variables" ? model.dependence.matrix : undefined;
        const ia = matrix?.ids.indexOf(a.id) ?? -1;
        const ib = matrix?.ids.indexOf(b.id) ?? -1;
        const rho = matrix && ia >= 0 && ib >= 0 && model.kind === "variables" && model.dependence.source === "data" ? matrix.spearman[ia][ib] : spearman(va, vb);
        res.push({ a, b, rho, n: va.length });
      }
    return res;
  };
  const pairs = model.kind === "variables" ? pairsOf() : [];

  if (model.kind === "variables") {
    const m = /^\s*([a-z_][a-z0-9_]*)\s*([-/])\s*([a-z_][a-z0-9_]*)\s*$/.exec(model.expression);
    if (m) {
      const pr = pairs.find((p) => (p.a.id === m[1] && p.b.id === m[3]) || (p.a.id === m[3] && p.b.id === m[1]));
      if (pr && pr.rho > 0.8)
        add("C-18", "", "info", `${spec.output.label} is a ${m[2] === "-" ? "small difference" : "ratio"} of two closely linked numbers (${inputName(pr.a)} and ${inputName(pr.b)}), so small errors in either swing it a lot. If your file has ${spec.output.label} as its own column, modelling that directly may be steadier.`, { inputs: [pr.a.id, pr.b.id] });
    }
    const indep = model.dependence.method === "independent" && model.dependence.source !== "user";
    const stated = spec.assumptions.find((a) => INDEPENDENT_RE.test(a));
    for (const pr of pairs) {
      if (!indep || !material(pr.rho, pr.n)) continue;
      const link = { label: "Keep them linked", patch: patch("model.dependence", { method: "copula", source: "user" } as unknown as JsonValue) };
      const apart = { label: "Treat as independent", patch: patch("model.dependence", { ...model.dependence, method: "independent", source: "user" } as unknown as JsonValue) };
      const what = `${inputName(pr.a)} and ${inputName(pr.b)} move together in your history (when one is high, the other usually is too)`;
      if (stated)
        add("C-31", `independent:${pr.a.id}:${pr.b.id}`, "warn", `We said "${trimQuote(stated)}", but ${inputName(pr.a)} and ${inputName(pr.b)} move together in your history. Treating them as separate makes the range look narrower than it is.`, { inputs: [pr.a.id, pr.b.id], fixes: [link, apart] });
      else add("C-20", `${pr.a.id}:${pr.b.id}`, "warn", `${cap1(what)}, but they're drawn separately. That makes the range look narrower than it is.`, { inputs: [pr.a.id, pr.b.id], fixes: [link, apart] });
    }
  }
  if (model.kind === "rows") {
    const dep = model.dependence;
    const rho = dep.method === "independent" ? 0 : dep.strength ?? 0;
    if (rho === 0 && dep.source !== "user") {
      const noun = rowNoun();
      const def = V2_DEFAULTS.correlation[spec.template] ?? V2_DEFAULTS.correlationPresets.low;
      const linked: Dependence = { ...dep, method: "factor", strength: def, source: "user" };
      add("C-20", "rows", "warn", `Every ${noun} is treated as fully independent, so good and bad luck cancel out and the range looks narrower than it is. ${cap1(noun)}s in the same market or team usually move together a little.`, {
        fixes: [
          { label: "Link them a little", patch: patch("model.dependence", linked as unknown as JsonValue) },
          { label: "Keep them independent", patch: patch("model.dependence", { ...dep, method: "independent", strength: 0, source: "user" } as unknown as JsonValue) },
        ],
      });
    }
  }

  // ================= C-19 stock summed as flow =================
  if (model.kind === "variables" && model.aggregate === "sum" && model.horizon > 1) {
    for (const i of inputs) {
      if (!i.column || !usedIds.has(i.id)) continue;
      const ts0 = tokens(i.column);
      const hinted = hints.some((h) => h.kind === "meaning" && h.value === "stock" && h.column === i.column);
      const flowHinted = hints.some((h) => h.kind === "meaning" && h.value === "flow" && h.column === i.column);
      const stock = hinted || (!flowHinted && ts0.some((t) => STOCK_NAME.test(t)) && !ts0.some((t) => FLOW_NAME.test(t)));
      if (!stock) continue;
      add("C-19", i.id, "warn", `${i.column} is a running balance, like cash or stock on hand, so adding it up over ${plural(model.horizon, periodWord)} counts the same amount again and again. Use the value at the end instead?`, {
        inputs: [i.id],
        fixes: [{ label: "Use the value at the end", patch: patch("model.aggregate", "last") }],
      });
    }
  }

  // ================= C-21 matrix repaired =================
  {
    const dep = model.kind === "variables" ? model.dependence : model.kind === "compound" ? model.dependence : undefined;
    const mx = dep?.matrix;
    if (mx && mx.spearman.length >= 2) {
      const { maxChange } = nearestCorrelation(mx.spearman);
      if (maxChange > 0.05)
        add("C-21", "", "info", `Some of the links between inputs can't all be true at once, so we adjusted them as little as possible. Check them under "How inputs behave".`, { inputs: mx.ids });
    }
  }

  // ================= C-22 block length, C-23 repeated per-order field =================
  if (model.kind === "compound") {
    const cm = model as CompoundModel;
    const nD = cm.demand.column ? numbersOf(cm.demand.column).length : 0;
    const leadVals = cm.leadTime.column ? numbersOf(cm.leadTime.column) : [];
    const lMax = leadVals.length ? Math.max(...leadVals) : cm.leadTime.dist.type === "constant" ? cm.leadTime.dist.value : cm.leadTime.range.max;
    if (cm.dailyMethod === "block" && nD > 0 && lMax > nD / 4)
      add("C-22", "", "warn", `Lead times (up to ${fmtNumber(lMax)} days) are long compared with your ${nD} days of demand history, so the same stretches of history repeat. Add more history, or let us learn a day-to-day pattern from it.`, {
        fixes: [{ label: "Learn a day-to-day pattern", patch: patch("model.dailyMethod", "ar1") }],
      });
    if (cm.leadTime.column && cm.demand.column && dataset.columns.includes(cm.demand.column) && leadVals.length >= 10) {
      const seq = seriesOf(cm.leadTime.column);
      let runs = 1;
      for (let k = 1; k < seq.length; k++) if (seq[k] !== seq[k - 1]) runs++;
      if (seq.length / runs >= 3)
        add("C-23", cm.leadTime.column, "info", `${cm.leadTime.column} looks like one value per order, repeated on every day until the next order. That counts long orders more often; one row per order would be more accurate.`, { inputs: [cm.leadTime.column] });
    }
  }

  // ================= C-24 window but no date column =================
  if (model.kind === "rows" && question) {
    const w = resolveWindow(question, asOf);
    const dateCol = profiles.find((p) => p.type === "date")?.name ?? profiles.find((p) => p.roles.includes("period"))?.name;
    const noun = rowNoun();
    if (w && !model.window) {
      if (dateCol)
        add("C-24", "window", "warn", `You asked about ${w.phrase}, but the model counts every ${noun}, whatever its ${dateCol}. Count only ${noun}s dated up to ${formatPeriod(w.end)}?`, {
          inputs: [dateCol],
          fixes: [{ label: `Count only ${w.phrase}`, patch: patch("model.window", { dateColumn: dateCol, end: w.end, ...(w.start ? { start: w.start } : {}) }) }],
        });
      else add("C-24", "window", "warn", `You asked about ${w.phrase}, but there's no date column, so we counted every ${noun}. Add a date column to your file to count only that window.`);
    } else if (!w && !model.window && dateCol && spec.template === "weighted-pipeline") {
      add("C-24", "all", "info", `We're counting every ${noun} regardless of ${dateCol}. Ask about a window, like "this quarter", to count only those.`, { inputs: [dateCol] });
    }
  }

  // ================= C-25 assumed spread =================
  if (model.kind === "rows" && spec.template === "uncertain-amount-rollup" && model.amountNoise.source === "assumed" && model.amountNoise.cv > 0) {
    add("C-25", "", "warn", `The ±${fmtPct(model.amountNoise.cv)} swing on each ${model.amountColumn ?? "amount"} is our assumption, not learned from your data, so the range is a rough guide. Add a column of actual values, or set "Amount variability" to what you've seen.`, {
      caps: "C",
      ...(model.amountColumn ? { inputs: [model.amountColumn] } : {}),
    });
  }

  // ================= C-27 units mismatch =================
  if (model.kind === "variables") {
    const dims: Record<string, { dim: Dim; label: string }> = {};
    for (const i of inputs) dims[i.id] = { dim: dimOf(i.unit, i.timeUnit), label: inputName(i) };
    const c = unitClash(model.expression, dims);
    if (c) add("C-27", "expr", "critical", `${c.a} is in ${c.ua} but ${c.b} is in ${c.ub}, so they can't be added or compared. Convert one of them, or change the formula.`);
  }
  if (spec.target && question) {
    const tu = targetUnit(question, spec.target.value);
    const ou = spec.output.unit;
    if (tu && ou !== "number" && tu !== ou)
      add("C-27", "target", "critical", `Your target (${fmtValue(spec.target.value, tu, sym)}) is in ${UNIT_NAME[tu]}, but the model's result is in ${UNIT_NAME[ou]}. Check the question or the result's unit.`);
  }

  // ================= C-28 granularity mismatch =================
  if (model.kind === "variables" && question && grain) {
    const qg = questionGrain(question);
    if (qg && RANK[qg] < RANK[grain])
      add("C-28", qg, "warn", `Your data is ${PERIOD_ADJ[grain]}, so we can't answer ${qg} by ${qg}. We used ${plural(model.horizon, grain)} instead; load ${PERIOD_ADJ[qg]} data for a finer answer.`);
  }

  // ================= C-29 trend ignored, C-31 no-trend assumption =================
  if (isProjection && model.kind === "variables") {
    const ignored = ts ? ts.trend === "none" : !!timeColumn;
    const noTrendStated = spec.assumptions.find((a) => NO_TREND_RE.test(a));
    const growthHint = hints.find((h) => h.kind === "trend" && h.expect === "growth");
    let anyTrend = false;
    for (const i of inputs) {
      if (!i.column || !usedIds.has(i.id)) continue;
      const t = trendOf(i.column);
      if (!t) continue;
      if (t.significant) anyTrend = true;
      if (!t.significant || !ignored) continue;
      const fix = includeGrowthFix();
      const dir = t.rate >= 0 ? "grows" : "falls";
      const rate = `${trendRate(i.column, { rate: Math.abs(t.rate), log: t.log })} per ${grain ?? periodWord}`;
      if (noTrendStated)
        add("C-31", `trend:${i.column}`, "warn", `We said "${trimQuote(noTrendStated)}", but your data shows ${i.column} ${dir === "grows" ? "growing" : "falling"} by about ${rate}. Ignoring that will make the forecast too ${dir === "grows" ? "low" : "high"}.`, { inputs: [i.id], ...(fix ? { fixes: [fix] } : {}) });
      else add("C-29", i.column, "warn", `${i.column} ${dir} by about ${rate}, but the model ignores growth, so the forecast will likely come out too ${dir === "grows" ? "low" : "high"}.`, { inputs: [i.id], ...(fix ? { fixes: [fix] } : {}) });
    }
    if (growthHint && ts && !anyTrend && inputs.some((i) => i.column && usedIds.has(i.id) && trendOf(i.column) !== null)) {
      const col = inputs.find((i) => i.column && usedIds.has(i.id))!.column!;
      const hi = spec.context.hints.findIndex((h) => h.id === growthHint.id);
      const fixes = [
        ...(hi >= 0 && getAtPath(raw, `context.hints.${hi}`) !== undefined ? [{ label: "Follow the data", patch: patch(`context.hints.${hi}.dismissed`, true) }] : []),
        { label: "Include growth anyway", patch: patch("model.timeSeries.trend", "loglinear") },
      ];
      add("C-31", "trendHint", "warn", `Your notes say values grow, but we don't see clear growth in ${col}.`, { fixes });
    }
  }

  // ================= C-31 bell curve =================
  {
    const bell = spec.assumptions.find((a) => BELL_RE.test(a));
    const replay = inputs.some((i) => i.dist.type === "empirical") || (model.kind === "variables" && model.dependence.method === "bootstrapRows");
    if (bell && replay)
      add("C-31", "bell", "warn", `We said "${trimQuote(bell)}", but the model replays your history instead of using a bell curve. Update the assumption, or choose the shape you meant.`);
  }

  // ================= C-32 probability clamped at 1 =================
  if (model.kind === "rows" && model.probabilityColumn && model.probabilityMultiplier > 1) {
    const pc = model.probabilityColumn;
    const hit: number[] = [];
    dataset.rows.forEach((r, pi) => {
      const p = r[pc];
      if (typeof p === "number" && p * model.probabilityMultiplier > 1 && p <= 1) hit.push(rawIndex ? rawIndex[pi] : pi);
    });
    if (hit.length) {
      const noun = rowNoun();
      add("C-32", "", "info", `With the ×${model.probabilityMultiplier} win-chance adjustment, ${plural(hit.length, noun)} (${rowsRef(hit)}) would go above 100%, so we count ${hit.length === 1 ? "it" : "them"} as certain. A smaller adjustment keeps the differences between ${noun}s.`, {
        inputs: [pc],
      });
    }
  }

  // ================= result checks: C-16, C-26, C-30 =================
  const result = input.result;
  if (result) {
    // C-16 clipping: > 1% of an input's draws hit a bound (truncated, rejected or clamped)
    for (const [id, share] of Object.entries(result.clipped ?? {})) {
      if (!(share > 0.01)) continue;
      const i = inputs.find((x) => x.id === id);
      const name = i ? inputName(i) : id;
      const lower = i ? truncLower(i.dist) : undefined;
      const where = lower === 0 ? "hit zero" : "hit a limit";
      const fixes =
        i?.column && i.dist.type !== "empirical"
          ? [{ label: "Replay your history instead", patch: [...patch(`${i.path}.dist`, { type: "empirical", column: i.column, ...(prof.get(i.column)?.discrete ? { discrete: true } : {}) }), ...patch(`${i.path}.fitMode`, "empirical")] }]
          : [];
      add("C-16", id, "warn", `${fmtPct(share)} of simulated ${name} values ${where}, so the chosen shape may not suit it. Replaying your history, or ${lower === 0 ? "a shape that can't go below zero" : "a shape that stays inside the limit"}, may fit better.`, {
        inputs: [id],
        fixes,
        needsResult: true,
      });
    }
    // C-26 target outside [P0.1, P99.9] of the simulated output
    if (spec.target && result.samples && result.samples.length >= 100) {
      const sorted = Float64Array.from(result.samples).sort();
      const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
      const lo = q(0.001);
      const hi = q(0.999);
      const v = spec.target.value;
      if (v < lo || v > hi) {
        const ou = spec.output.unit;
        const above = spec.target.direction === "above";
        const near = (v > hi) === above ? "0%" : "100%";
        add("C-26", "", "warn", `Your target ${fmtValue(v, ou, sym)} is ${v > hi ? "above" : "below"} almost every simulated future (all but 1 in 500 fall between ${fmtValue(lo, ou, sym)} and ${fmtValue(hi, ou, sym)}), so the chance is near ${near} and rests on rare extremes. Check the target, or read the answer as "${near === "100%" ? "almost certain" : "very unlikely"}" rather than an exact figure.`, {
          needsResult: true,
        });
      }
    }
    // C-30 convergence: the P(target) half-width is still > 1 point
    const conv = result.convergence;
    const ci = result.probabilityCI;
    const half = ci ? (ci[1] - ci[0]) / 2 : conv?.seP !== undefined ? 1.96 * conv.seP : undefined;
    if (spec.target && result.probability !== undefined && ((conv && !conv.converged) || (half !== undefined && half > V2_DEFAULTS.convergenceHalfWidth + 1e-12))) {
      const need = Math.min(V2_DEFAULTS.maxTrials, Math.max(result.trials + 1000, conv?.trialsForOnePt ?? Math.ceil((1.96 ** 2 * result.probability * (1 - result.probability)) / V2_DEFAULTS.convergenceHalfWidth ** 2)));
      const trials = Math.ceil(need / 1000) * 1000;
      const capped = trials >= V2_DEFAULTS.maxTrials && result.trials >= V2_DEFAULTS.maxTrials;
      add("C-30", "", "info", capped
        ? `The chance of your target could still shift by about ±${fmtPct(half ?? 0.01)}, even with ${fmtInt(result.trials)} simulated futures. That's the most we run, so read it as a close estimate.`
        : `The chance of your target could still shift by about ±${fmtPct(half ?? 0.01)} with ${fmtInt(result.trials)} simulated futures. Run ${fmtInt(trials)} for ±1 point.`, {
        ...(capped ? {} : { fixes: [{ label: `Run ${fmtInt(trials)} futures`, patch: [...patch("trials", Math.min(V2_DEFAULTS.maxTrials, trials)), ...patch("autoTrials", true)] }] }),
        needsResult: true,
      });
    }
  }

  const order: Record<Level, number> = { critical: 0, warn: 1, info: 2 };
  return out
    .sort((a, b) => order[a.level] - order[b.level] || a.id.localeCompare(b.id))
    .map(({ level: _level, ...f }) => f);
}

// ---------- helpers ----------

const UNIT_NAME: Record<Unit, string> = { currency: "money", number: "plain numbers", percent: "percent", days: "days", units: "units" };

const cap1 = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");

function truncLower(d: Distribution): number | undefined {
  if ("truncate" in d && d.truncate?.lower !== undefined) return d.truncate.lower;
  if (d.type === "lognormal" || d.type === "gamma" || (d.type === "studentT" && d.logScale)) return 0;
  return undefined;
}
const trimQuote = (s: string) => s.replace(/[.\s]+$/, "");

function splitTopLevel(expr: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of expr) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && (ch === "+" || ch === "-") && cur.trim() !== "") {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/** The unit written next to the target number in the question ("$400,000" → currency, "120 days" → days). */
function targetUnit(question: string, target: number): Unit | null {
  const re = /([$€£¥])?\s?(\d[\d,]*(?:\.\d+)?)\s?(k|m|bn|million|thousand)?\b\s*(dollars|euros|pounds|usd|eur|gbp|working days|days?|units?|items?|percent|%)?/gi;
  for (const m of question.matchAll(re)) {
    const n = Number(m[2].replace(/,/g, ""));
    const mult = m[3] ? ({ k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9 } as Record<string, number>)[m[3].toLowerCase()] : 1;
    if (Math.abs(n * mult - target) > 1e-9 * Math.max(1, Math.abs(target))) continue;
    const w = (m[4] ?? "").toLowerCase();
    if (m[1] || /^(dollars|euros|pounds|usd|eur|gbp)$/.test(w)) return "currency";
    if (/days?$/.test(w)) return "days";
    if (/^(units?|items?)$/.test(w)) return "units";
    if (w === "percent" || w === "%") return "percent";
    return null;
  }
  return null;
}

/** The time step a question asks about: "next 6 weeks", "per week", "weekly", "tomorrow". */
function questionGrain(question: string): Period | null {
  const t = question.toLowerCase();
  const m =
    /\b(?:next|over|in|for|coming|per|each|every|by|this)\s+(?:the\s+)?(?:next\s+)?(?:\d+\s+|few\s+|couple of\s+)?(day|week|month|quarter|year)s?\b/.exec(t) ??
    /\b(daily|weekly|monthly|quarterly|yearly|annually)\b/.exec(t);
  if (m) {
    const w = m[1];
    if (/^dai|^day/.test(w)) return "day";
    if (/^week/.test(w)) return "week";
    if (/^month/.test(w)) return "month";
    if (/^quarter/.test(w)) return "quarter";
    return "year";
  }
  if (/\b(tomorrow|today)\b/.test(t)) return "day";
  return null;
}
