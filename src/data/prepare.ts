/**
 * Data preparation (docs/research/robust-modeling.md §2): the raw Dataset is never mutated; `prepare` returns a cleaned
 * copy plus a PrepReport in which every change is recorded (row indices are 0-based into the RAW rows). Pure; no React.
 *
 * Conventions the critic / UI can rely on:
 *  - `excluded` with a `column` on a rows model's required column means the whole row was dropped for that cell;
 *    on other columns it means that one cell was left out of the fit (the cell is blank in the prepared copy).
 *  - `outliers[].action` is the rule in force ("keep" = flagged only).
 *  - Duplicate periods in a time series are reported in `duplicates` (exact = false, action keep). When `foldSeries` is set
 *    (prepareForSpec, series inputs) they are folded into the first row: flow = sum, stock = last (reason "aggregated").
 */
import type {
  CanonicalSpec,
  CellValue,
  Cond,
  Dataset,
  Granularity,
  HintEntry,
  OutlierRule,
  PrepOptions,
  PrepReport,
  RoleHint,
  RowsModel,
} from "../engine/types";
import { flowOrStock } from "../engine/timeseries";
import { dateOrdinal, detectGrain, isoKey, parseDateParts } from "./dates";
import { inheritFormats, parseNumber } from "./parse";
import { profileDataset } from "./profile";
import { fitSeries, median, quantileSorted, robustZ, scanOutliers, tukeyFences } from "./robust";

export { robustZ, tukeyFences };

export type PrepRole = "amount" | "probability" | "low" | "mode" | "high";

export interface PrepUse {
  kind: "rows" | "variables" | "compound";
  /** Every column the model reads. */
  columns: string[];
  /** Columns whose blank makes a rows-model row unusable (amount, probability, low/mode/high). */
  required: string[];
  groupColumn?: string;
  window?: RowsModel["window"];
  /** Which column plays which rows role (extension of the contract; absent = take the profile's role hints). */
  roles?: Partial<Record<PrepRole, string>>;
}

export interface PrepareOptions {
  prep: PrepOptions;
  hints?: HintEntry[];
  /** undefined = auto-detect (not for rows models); null = rows are not a time series. */
  timeColumn?: string | null;
  granularity?: Granularity;
  /** Absent (Data step): dataset-level actions only; the rest is detected, not applied. */
  use?: PrepUse;
  /** Series columns whose duplicate periods are folded into the first row of the period (flow: sum, stock: last). */
  foldSeries?: { column: string; kind: "flow" | "stock" }[];
}

type Row = Record<string, CellValue>;

const isBlank = (v: CellValue | undefined) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
const toNum = (v: CellValue | undefined): number | null => {
  if (isBlank(v)) return null;
  const n = typeof v === "number" ? v : parseNumber(v);
  return n !== null && Number.isFinite(n) ? n : null;
};
const NUMERIC_TYPES = new Set(["number", "currency", "percent", "probability"]);
const SEASON: Partial<Record<Granularity, number>> = { month: 12, quarter: 4, day: 7 };

// ---------- conditions (hints) ----------
function normKey(v: unknown): { key: string; len: number } | null {
  if (typeof v === "string") {
    const s = v.trim();
    if (/^\d{4}$/.test(s)) return { key: s, len: 4 };
    const p = parseDateParts(s);
    if (p) return { key: isoKey(p), len: p.grain === "day" ? 10 : 7 };
  }
  return null;
}
function cmpCell(cell: CellValue, v: string | number): number | null {
  const vk = normKey(v);
  if (vk && typeof cell === "string") {
    const ck = normKey(cell);
    if (ck) {
      const c = ck.key.slice(0, vk.len);
      const v0 = vk.key.slice(0, vk.len);
      return c < v0 ? -1 : c > v0 ? 1 : 0;
    }
  }
  const a = toNum(cell);
  const b = typeof v === "number" ? v : parseNumber(v);
  if (a !== null && b !== null) return a < b ? -1 : a > b ? 1 : 0;
  if (typeof cell === "string" && typeof v === "string") return cell.trim().toLowerCase() === v.trim().toLowerCase() ? 0 : null;
  return null;
}
function condMatch(row: Row, c: Cond): boolean {
  const cell = row[c.column];
  if (isBlank(cell)) return false;
  if (c.op === "between") {
    const [lo, hi] = c.value as [string | number, string | number];
    const a = cmpCell(cell, lo);
    const b = cmpCell(cell, hi);
    return a !== null && b !== null && a >= 0 && b <= 0;
  }
  const r = cmpCell(cell, c.value as string | number);
  if (r === null) return false;
  switch (c.op) {
    case "=": return r === 0;
    case "<": return r < 0;
    case "<=": return r <= 0;
    case ">": return r > 0;
    default: return r >= 0;
  }
}

// ---------- prepare ----------
export function prepare(ds: Dataset, opts: PrepareOptions): { dataset: Dataset; report: PrepReport } {
  const { prep, use } = opts;
  const hints = (opts.hints ?? []).filter((h) => !h.dismissed);
  const rows: Row[] = ds.rows.map((r) => ({ ...r }));
  const alive: boolean[] = rows.map(() => true);
  const profiles = profileDataset(ds);
  const prof = new Map(profiles.map((p) => [p.name, p]));
  const report: PrepReport = { rowsIn: rows.length, rowsUsed: rows.length, excluded: [], changed: [], outliers: [], duplicates: [], discrete: [] };
  const isRows = use?.kind === "rows";
  const required = new Set(use?.required ?? []);
  const override = (c: string) => prep.columns?.[c];

  const firstWithRole = (role: RoleHint): string | undefined =>
    profiles.find((p) => p.roles[0] === role && (!use || use.columns.includes(p.name)))?.name ??
    profiles.find((p) => p.roles.includes(role) && (!use || use.columns.includes(p.name)))?.name;
  const roleCol = (role: PrepRole): string | undefined => (use?.roles ? use.roles[role] : firstWithRole(role));
  const ampCol = roleCol("amount");
  const probCol = roleCol("probability");
  const lowCol = roleCol("low");
  const modeCol = roleCol("mode");
  const highCol = roleCol("high");
  const groupCol = use?.groupColumn ?? profiles.find((p) => p.roles[0] === "group" && p.type === "category")?.name;

  const modelCols = profiles
    .filter((p) => NUMERIC_TYPES.has(p.type) && (!use || use.columns.includes(p.name)) && !p.roles.includes("period") && !p.roles.includes("outcome"))
    .map((p) => p.name);

  const drop = (row: number, column: string | undefined, reason: PrepReport["excluded"][number]["reason"], impact?: number) => {
    if (!alive[row]) return;
    alive[row] = false;
    const e: PrepReport["excluded"][number] = { row, reason };
    if (column !== undefined) e.column = column;
    if (impact !== undefined && Number.isFinite(impact)) e.expectedImpact = impact;
    report.excluded.push(e);
  };
  const change = (row: number, column: string, to: number, reason: PrepReport["changed"][number]["reason"], hint?: string) => {
    const e: PrepReport["changed"][number] = { row, column, from: ds.rows[row][column] ?? null, to, reason };
    if (hint) e.hint = hint;
    report.changed.push(e);
    rows[row][column] = to;
  };

  // ----- time axis -----
  const dateKey = (row: Row, col: string): number => {
    const v = row[col];
    if (typeof v === "number") return v;
    const p = parseDateParts(v);
    if (p) return dateOrdinal(p);
    const n = toNum(v);
    return n ?? NaN;
  };
  let timeCol: string | null = null;
  if (typeof opts.timeColumn === "string" && prof.has(opts.timeColumn)) timeCol = opts.timeColumn;
  else if (opts.timeColumn === undefined && !isRows) {
    const cand = profiles.find((p) => p.type === "date" && p.count === rows.length && p.distinct === p.count && p.count >= 8);
    timeCol = cand?.name ?? null;
  }
  const granularity = opts.granularity ?? (timeCol ? prof.get(timeCol)?.granularity : undefined);
  const period = granularity ? SEASON[granularity] : undefined;
  /** Alive row indices ordered by time; null if there is no usable series (no time column, duplicates, < 3 points). */
  const seriesOrder = (): number[] | null => {
    if (!timeCol) return null;
    const pts = rows.map((r, i) => ({ i, k: dateKey(r, timeCol!) })).filter((x) => alive[x.i] && Number.isFinite(x.k));
    if (pts.length < 3 || new Set(pts.map((x) => x.k)).size !== pts.length) return null;
    return pts.sort((a, b) => a.k - b.k).map((x) => x.i);
  };

  // ----- 1. duplicates -----
  {
    const keyProf = profiles.find((p) => p.type === "id") ?? profiles.find((p) => p.roles.includes("label") && p.type === "text");
    const keyCol = timeCol ?? keyProf?.name;
    const mode = prep.duplicates;
    const dropExact = mode === "drop" || (mode === "auto" && !!keyCol);
    const bySig = new Map<string, number>();
    const byKey = new Map<string, number>();
    rows.forEach((r, i) => {
      const sig = JSON.stringify(ds.columns.map((c) => (typeof r[c] === "string" ? (r[c] as string).trim() : r[c])));
      const first = bySig.get(sig);
      if (first !== undefined) {
        const action = dropExact ? "drop" : "keep";
        report.duplicates.push({ row: i, firstRow: first, exact: true, action });
        if (action === "drop") drop(i, undefined, "duplicate");
        return;
      }
      bySig.set(sig, i);
      if (keyCol && !isBlank(r[keyCol])) {
        const k = String(r[keyCol]).trim().toLowerCase();
        const f = byKey.get(k);
        if (f === undefined) byKey.set(k, i);
        else report.duplicates.push({ row: i, firstRow: f, exact: false, action: "keep" });
      }
    });
  }

  // ----- 1b. fold duplicate periods of series inputs -----
  if (timeCol && !isRows && opts.foldSeries?.length) {
    const groups = new Map<number, number[]>();
    rows.forEach((r, i) => {
      if (!alive[i]) return;
      const k = dateKey(r, timeCol!);
      if (Number.isFinite(k)) groups.set(k, [...(groups.get(k) ?? []), i]);
    });
    for (const idx of groups.values()) {
      if (idx.length < 2) continue;
      const [first, ...rest] = idx;
      for (const { column, kind } of opts.foldSeries) {
        const vals = idx.map((i) => toNum(rows[i][column])).filter((v): v is number => v !== null);
        if (vals.length === 0) continue;
        const to = kind === "flow" ? vals.reduce((a, b) => a + b, 0) : vals[vals.length - 1];
        if (toNum(rows[first][column]) !== to) change(first, column, to, "aggregated");
      }
      for (const i of rest) drop(i, undefined, "aggregated");
    }
  }

  // ----- 2. rows window -----
  if (isRows && use?.window) {
    const { dateColumn, start, end } = use.window;
    const L = (s: string) => s.length;
    rows.forEach((r, i) => {
      if (!alive[i]) return;
      const nk = normKey(r[dateColumn]);
      if (!nk) return;
      const afterEnd = nk.key.slice(0, L(end)) > end;
      const beforeStart = start ? nk.key.slice(0, L(start)) < start : false;
      if (afterEnd || beforeStart) drop(i, dateColumn, "window");
    });
  }

  // cells left blank by a decision of ours (hint, user, invalid, outlier): resolved in step 9
  const forced: { row: number; column: string; reason: "hint" | "user" | "invalid" | "outlier" }[] = [];
  const blankOut = (row: number, column: string, reason: "hint" | "user" | "invalid" | "outlier") => {
    rows[row][column] = null;
    forced.push({ row, column, reason });
  };

  // ----- 3. hint exclude / 4. user excludeRows -----
  for (const h of hints) {
    if (h.kind !== "exclude") continue;
    rows.forEach((_, i) => {
      if (!alive[i] || !condMatch(ds.rows[i], h.where)) return;
      if (h.column) blankOut(i, h.column, "hint");
      else drop(i, undefined, "hint");
    });
  }
  for (const c of Object.keys(prep.columns ?? {})) {
    for (const i of override(c)?.excludeRows ?? []) if (alive[i]) blankOut(i, c, "user");
  }

  // ----- 5. hint adjust -----
  for (const h of hints) {
    if (h.kind !== "adjust") continue;
    rows.forEach((r, i) => {
      if (!alive[i] || !condMatch(ds.rows[i], h.where)) return;
      const v = toNum(r[h.column]);
      if (v !== null) change(i, h.column, v + h.delta, "adjusted", h.id);
    });
  }

  // ----- 6. probability scale (per value) -----
  const probCols = use
    ? probCol
      ? [probCol]
      : []
    : profiles.filter((p) => p.roles.includes("probability")).map((p) => p.name);
  for (const c of probCols) {
    const idx = rows.map((_, i) => i).filter((i) => alive[i] && toNum(rows[i][c]) !== null);
    const vals = idx.map((i) => toNum(rows[i][c]) as number);
    const n = vals.length;
    if (n === 0) continue;
    const scale = override(c)?.scale ?? "auto";
    const fr = vals.filter((v) => v >= 0 && v <= 1).length;
    const pc = vals.filter((v) => v > 1 && v <= 100).length;
    if (scale === "fraction") continue;
    if (scale === "percent" || (scale === "auto" && pc / n >= 0.9)) {
      idx.forEach((i, k) => (vals[k] >= 0 && vals[k] <= 100 ? change(i, c, vals[k] / 100, "rescaled") : blankOut(i, c, "invalid")));
    } else if (fr / n >= 0.9) {
      idx.forEach((i, k) => {
        if (vals[k] > 1 && vals[k] <= 100) change(i, c, vals[k] / 100, "rescaled");
        else if (vals[k] < 0 || vals[k] > 100) blankOut(i, c, "invalid");
      });
    }
    // otherwise ambiguous: left as is; ColumnProfile.scaleMix tells the critic to ask the user
  }

  // ----- 7. three-point: swap low/high, clamp mode -----
  if (lowCol && highCol) {
    rows.forEach((r, i) => {
      if (!alive[i]) return;
      let lo = toNum(r[lowCol]);
      let hi = toNum(r[highCol]);
      if (lo !== null && hi !== null && lo > hi) {
        change(i, lowCol, hi, "swapped");
        change(i, highCol, lo, "swapped");
        [lo, hi] = [hi, lo];
      }
      if (modeCol && lo !== null && hi !== null) {
        const m = toNum(r[modeCol]);
        if (m !== null && (m < lo || m > hi)) change(i, modeCol, Math.min(hi, Math.max(lo, m)), "swapped");
      }
    });
  }

  // ----- 8. outliers -----
  const hintOutliers = (c: string): OutlierRule | undefined => {
    let a: OutlierRule | undefined;
    for (const h of hints) if (h.kind === "outliers" && (!h.column || h.column === c)) a = h.action;
    return a;
  };
  for (const c of modelCols) {
    if (prof.get(c)?.roles.includes("probability")) continue;
    const action: OutlierRule = override(c)?.outliers ?? hintOutliers(c) ?? prep.outliers;
    const order = seriesOrder();
    const series = !!order && !isRows;
    if (series) {
      const y = order!.map((i) => toNum(rows[i][c]));
      const { fitted, residuals } = fitSeries(y, period);
      const pos = residuals.map((r, k) => (r === null ? -1 : k)).filter((k) => k >= 0);
      const scan = scanOutliers(pos.map((k) => residuals[k] as number));
      for (const f of scan.flags) {
        const k = pos[f.index];
        const i = order![k];
        report.outliers.push({ row: i, column: c, value: y[k] as number, z: f.z, extreme: f.extreme, action });
        if (action === "cap") {
          const r = residuals[k] as number;
          const to = fitted[k] + Math.min(scan.fence[1], Math.max(scan.fence[0], r));
          change(i, c, to, "capped");
        } else if (action === "exclude") change(i, c, fitted[k], "interpolated");
      }
      continue;
    }
    const idx = rows.map((_, i) => i).filter((i) => alive[i] && toNum(rows[i][c]) !== null);
    const vals = idx.map((i) => toNum(rows[i][c]) as number);
    const scan = scanOutliers(vals);
    for (const f of scan.flags) report.outliers.push({ row: idx[f.index], column: c, value: vals[f.index], z: f.z, extreme: f.extreme, action });
    if (action === "cap" && vals.length) {
      let [lo, hi] = scan.fence;
      if (prep.capPercentiles) {
        const s = [...vals].sort((a, b) => a - b);
        lo = quantileSorted(s, prep.capPercentiles[0] / 100);
        hi = quantileSorted(s, prep.capPercentiles[1] / 100);
      }
      const flagged = new Set(scan.flags.map((f) => f.index));
      vals.forEach((v, k) => {
        if (!prep.capPercentiles && !flagged.has(k)) return;
        const to = Math.min(hi, Math.max(lo, v));
        if (to !== v) change(idx[k], c, to, "capped");
      });
    } else if (action === "exclude") {
      for (const f of scan.flags) blankOut(idx[f.index], c, "outlier");
    }
  }

  // ----- 9. missing values and forced blanks -----
  const colMedian = (c: string, row: number, useGroup: boolean): number | null => {
    const all = rows.map((_, i) => i).filter((i) => alive[i] && i !== row && toNum(rows[i][c]) !== null);
    if (useGroup && groupCol) {
      const g = rows[row][groupCol];
      if (!isBlank(g)) {
        const same = all.filter((i) => rows[i][groupCol] === g).map((i) => toNum(rows[i][c]) as number);
        if (same.length >= 3) return median(same);
      }
    }
    return all.length ? median(all.map((i) => toNum(rows[i][c]) as number)) : null;
  };
  const rowValue = (i: number, subCol: string, subVal: number): number | undefined => {
    const get = (c: string | undefined) => (c === undefined ? null : c === subCol ? subVal : toNum(rows[i][c]));
    const lo = get(lowCol);
    const md = get(modeCol);
    const hi = get(highCol);
    let base: number | null = null;
    if (lo !== null && md !== null && hi !== null) base = (lo + 4 * md + hi) / 6;
    else if (ampCol) base = get(ampCol);
    else if (md !== null) base = md;
    if (base === null) return undefined;
    const p = probCol ? get(probCol) : 1;
    return p === null ? undefined : base * Math.min(1, Math.max(0, p));
  };
  const impactOf = (row: number, col: string): number | undefined => {
    if (!isRows) return undefined;
    const sub = colMedian(col, row, true);
    return sub === null ? undefined : rowValue(row, col, sub);
  };

  for (const f of forced) {
    if (!alive[f.row]) continue;
    if (isRows && required.has(f.column)) drop(f.row, f.column, f.reason, impactOf(f.row, f.column));
    else report.excluded.push({ row: f.row, column: f.column, reason: f.reason });
  }

  const hintZero = (c: string) => hints.some((h) => h.kind === "meaning" && h.value === "missing-is-zero" && (!h.column || h.column === c));
  const forcedKeys = new Set(forced.map((f) => `${f.row}|${f.column}`));
  const missCols = use ? use.columns.filter((c) => prof.has(c) && NUMERIC_TYPES.has(prof.get(c)!.type)) : modelCols;
  const interpolate = (c: string, maxGap: number) => {
    const order = seriesOrder();
    if (!order) return;
    const vals = order.map((i) => toNum(rows[i][c]));
    let k = 0;
    while (k < vals.length) {
      if (vals[k] !== null) {
        k++;
        continue;
      }
      let e = k;
      while (e < vals.length && vals[e] === null) e++;
      if (k > 0 && e < vals.length && e - k <= maxGap) {
        const a = vals[k - 1] as number;
        const b = vals[e] as number;
        for (let j = k; j < e; j++) {
          const to = a + ((b - a) * (j - k + 1)) / (e - k + 1);
          if (!forcedKeys.has(`${order[j]}|${c}`)) change(order[j], c, to, "interpolated");
          vals[j] = to;
        }
      }
      k = e;
    }
  };
  const keepLatestSegment = (c: string) => {
    const order = seriesOrder();
    if (!order) return;
    const vals = order.map((i) => toNum(rows[i][c]));
    let lastGapEnd = -1;
    let k = 0;
    while (k < vals.length) {
      if (vals[k] !== null) {
        k++;
        continue;
      }
      let e = k;
      while (e < vals.length && vals[e] === null) e++;
      if (k > 0 && e < vals.length) lastGapEnd = e;
      k = e;
    }
    if (lastGapEnd > 0 && (vals.length - lastGapEnd) / vals.length >= 0.7)
      for (let j = 0; j < lastGapEnd; j++) drop(order[j], undefined, "missing");
  };

  for (const c of missCols) {
    let rule = override(c)?.missing ?? (hintZero(c) ? "zero" : prep.missing);
    const cells = rows.map((_, i) => i).filter((i) => alive[i] && !forcedKeys.has(`${i}|${c}`) && toNum(rows[i][c]) === null);
    const series = !!seriesOrder() && !isRows;
    let maxGap = Infinity;
    if (rule === "auto") {
      if (!use) rule = "exclude-from-fit";
      else if (isRows) {
        if (!required.has(c)) rule = "exclude-from-fit";
        else if (c === probCol && groupCol && cells.length / Math.max(1, rows.length) <= 0.1) rule = "impute-median";
        else rule = "drop-row";
      } else if (series) {
        rule = "interpolate";
        maxGap = 2;
      } else rule = "exclude-from-fit";
    }
    if (cells.length === 0) continue;
    switch (rule) {
      case "drop-row":
        for (const i of cells) drop(i, c, isBlank(rows[i][c]) ? "missing" : "invalid", impactOf(i, c));
        break;
      case "impute-median":
        for (const i of cells) {
          const g = groupCol && !isBlank(rows[i][groupCol]) && rows.filter((r, j) => alive[j] && j !== i && r[groupCol] === rows[i][groupCol] && toNum(r[c]) !== null).length >= 3;
          const m = colMedian(c, i, true);
          if (m !== null) change(i, c, m, g ? "imputed-group-median" : "imputed-median");
        }
        break;
      case "zero":
        for (const i of cells) change(i, c, 0, "zero");
        break;
      case "interpolate":
        interpolate(c, maxGap);
        if (prep.missing === "auto" && !override(c)?.missing) keepLatestSegment(c);
        break;
      default:
        break; // exclude-from-fit: the cell stays blank; ColumnProfile.missing carries the count
    }
  }

  // ----- 10. output -----
  report.discrete = profiles.filter((p) => p.discrete && (!use || use.columns.includes(p.name))).map((p) => p.name);
  if (timeCol) report.timeColumn = timeCol;
  if (granularity) report.granularity = granularity;
  if (timeCol) {
    const tp = prof.get(timeCol);
    const keys = rows.map((r, i) => (alive[i] ? dateKey(r, timeCol!) : NaN)).filter(Number.isFinite).sort((a, b) => a - b);
    if (tp?.calendar !== undefined) report.calendar = tp.calendar;
    if (tp?.calendar === false) {
      const step = keys.length > 1 ? keys[1] - keys[0] : 0;
      report.regular = keys.length >= 3 && step > 0 && keys.every((x, i) => i === 0 || x - keys[i - 1] === step);
    } else if (tp?.type === "date" && keys.length >= 3) {
      const g = detectGrain(keys);
      report.regular = g.regular;
    } else if (tp?.regular !== undefined) report.regular = tp.regular;
  }
  const out: Dataset = { name: ds.name, columns: [...ds.columns], rows: rows.filter((_, i) => alive[i]), warnings: [...ds.warnings] };
  if (ds.meta !== undefined) out.meta = ds.meta;
  inheritFormats(ds, out);
  report.rowsUsed = out.rows.length;
  report.excluded.sort((a, b) => a.row - b.row);
  report.changed.sort((a, b) => a.row - b.row);
  return { dataset: out, report };
}

// ---------- from a spec ----------

/** What a spec reads from the dataset, for the per-use rules of §2.1. */
export function prepUseOf(spec: CanonicalSpec): PrepUse {
  const m = spec.model;
  const defined = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
  if (m.kind === "rows") {
    const roles: PrepUse["roles"] = {};
    if (m.amountColumn) roles.amount = m.amountColumn;
    if (m.probabilityColumn) roles.probability = m.probabilityColumn;
    if (m.lowColumn) roles.low = m.lowColumn;
    if (m.modeColumn) roles.mode = m.modeColumn;
    if (m.highColumn) roles.high = m.highColumn;
    const req = defined([m.amountColumn, m.probabilityColumn, m.lowColumn, m.modeColumn, m.highColumn]);
    return {
      kind: "rows",
      columns: defined([...req, m.labelColumn, m.actualColumn, m.dependence.groupColumn, m.window?.dateColumn]),
      required: req,
      groupColumn: m.dependence.groupColumn,
      window: m.window,
      roles,
    };
  }
  if (m.kind === "variables")
    return { kind: "variables", columns: defined([...m.inputs.map((i) => i.column), m.timeSeries?.timeColumn]), required: [] };
  return { kind: "compound", columns: defined([m.demand.column, m.leadTime.column, m.timeColumn]), required: [] };
}

/** raw → prepared for one spec: the spec's prep options + applied hints + the per-use rules. */
export function prepareForSpec(ds: Dataset, spec: CanonicalSpec): { dataset: Dataset; report: PrepReport } {
  const m = spec.model;
  const timeColumn = m.kind === "variables" ? (m.timeSeries?.timeColumn ?? null) : m.kind === "compound" ? (m.timeColumn ?? null) : null;
  const ts = m.kind === "variables" ? m.timeSeries : undefined;
  const foldSeries =
    m.kind === "variables" && ts
      ? m.inputs
          .filter((i) => i.column && ts.series.includes(i.id))
          .map((i) => ({ column: i.column as string, kind: flowOrStock(i.column as string, "") }))
      : undefined;
  return prepare(ds, {
    foldSeries,
    prep: spec.prep,
    hints: spec.context.hints.filter((h) => !h.dismissed),
    timeColumn,
    granularity: m.kind === "variables" ? m.timeSeries?.granularity : undefined,
    use: prepUseOf(spec),
  });
}
