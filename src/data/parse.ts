/**
 * Data ingestion: CSV/TSV/TXT (PapaParse), XLSX/XLS (SheetJS), JSON → clean Dataset.
 * Pure functions except `parseFile`, which reads a browser `File`. Nothing leaves the device.
 */
import Papa from "papaparse";
import type { CellValue, Dataset } from "../engine/types";

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_ROWS = 200_000;

/** Fraction of non-empty cells that must parse as numbers for a column to be stored numerically. */
const NUMERIC_THRESHOLD = 0.9;

/** Per-column formatting seen in the raw input (lost once values become numbers). */
export interface ColumnFormat {
  currency: boolean; // a currency symbol/code appeared in raw values
  percent: boolean; // a trailing % appeared in raw values
}

const formats = new WeakMap<Dataset, Record<string, ColumnFormat>>();

/** Raw formatting flags recorded at parse time. Returns undefined for datasets not built by this module. */
export function columnFormat(ds: Dataset, column: string): ColumnFormat | undefined {
  return formats.get(ds)?.[column];
}

/** Carry raw formatting flags over to a derived dataset (prepare's cleaned copy) so profiling it keeps currency/percent. */
export function inheritFormats(from: Dataset, to: Dataset): void {
  const f = formats.get(from);
  if (f) formats.set(to, { ...f });
}

const CURRENCY_RE = /[$€£¥₹₩₽₪฿]|\b(?:USD|EUR|GBP|JPY|CAD|AUD|CHF|INR|NZD)\b/i;

interface NumberParse {
  value: number;
  currency: boolean;
  percent: boolean;
}

function parseNumberDetailed(v: unknown): NumberParse | null {
  if (typeof v === "number") return Number.isFinite(v) ? { value: v, currency: false, percent: false } : null;
  if (typeof v !== "string") return null;
  let s = v.trim();
  if (!s) return null;
  const currency = CURRENCY_RE.test(s);
  s = s.replace(/[$€£¥₹₩₽₪฿]/g, "").replace(/\b(?:USD|EUR|GBP|JPY|CAD|AUD|CHF|INR|NZD)\b/gi, "");
  s = s.replace(/[\s  ']/g, "").replace(/−/g, "-");
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  let percent = false;
  if (s.endsWith("%")) {
    percent = true;
    s = s.slice(0, -1);
  }
  // sign may sit before or after a stripped currency symbol: "-$5" → "-5", "$-5" → "-5"
  if (/^[+-]/.test(s)) {
    if (s[0] === "-") negative = !negative;
    s = s.slice(1);
  }
  if (!s) return null;
  const hasDot = s.includes(".");
  const hasComma = s.includes(",");
  if (hasDot && hasComma) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      // European: 1.234,56
      if (!/^\d{1,3}(\.\d{3})*,\d+$/.test(s)) return null;
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      if (!/^\d{1,3}(,\d{3})*\.\d*$/.test(s)) return null;
      s = s.replace(/,/g, "");
    }
  } else if (hasComma) {
    if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, ""); // 1,234 / 1,234,567 → thousands
    else if (/^\d+,\d+$/.test(s)) s = s.replace(",", "."); // 1,5 / 12,75 → European decimal (unambiguous)
    else return null;
  } else if (hasDot && /^\d{1,3}(\.\d{3}){2,}$/.test(s)) {
    s = s.replace(/\./g, ""); // 1.234.567 → European thousands
  }
  if (!/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  let value = Number(s);
  if (!Number.isFinite(value)) return null;
  if (negative) value = -value;
  if (percent) value = value / 100;
  return { value, currency, percent };
}

/**
 * Parse a loosely formatted number. "$1,234.50" → 1234.5, "(500)" → -500, "12%" → 0.12,
 * "1.234,56" → 1234.56, "1,5" → 1.5. Returns null for anything that is not a single number
 * (dates such as "2024-01" included).
 */
export function parseNumber(v: unknown): number | null {
  return parseNumberDetailed(v)?.value ?? null;
}

// ---------- shared builder ----------

function normaliseHeaders(raw: unknown[]): string[] {
  const used = new Set<string>();
  const out: string[] = [];
  raw.forEach((h, i) => {
    let base = h == null ? "" : String(h).replace(/^﻿/, "").trim();
    if (!base) base = `column_${i + 1}`;
    let name = base;
    let k = 2;
    while (used.has(name)) name = `${base}_${k++}`;
    used.add(name);
    out.push(name);
  });
  return out;
}

function cellToString(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : formatDate(v);
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v).trim();
  return s === "" ? null : s;
}

function formatDate(d: Date): string {
  const iso = d.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.slice(0, 19).replace("T", " ");
}

function isBlankRow(r: unknown[]): boolean {
  return r.every((c) => cellToString(c) === null);
}

function looksLikeHeader(first: unknown[]): boolean {
  const nonEmpty = first.filter((c) => cellToString(c) !== null);
  if (nonEmpty.length === 0) return false;
  // a header row is one where not every cell is a number
  return !nonEmpty.every((c) => !(c instanceof Date) && parseNumber(c) !== null);
}

/** Build a Dataset from a header row + data rows (arrays). */
function buildDataset(
  name: string,
  headerRaw: unknown[] | null,
  body: unknown[][],
  warnings: string[],
  extraFormats?: Record<number, Partial<ColumnFormat>>,
): Dataset {
  body = body.filter((r) => !isBlankRow(r));
  const width = Math.max(headerRaw?.length ?? 0, ...body.map((r) => r.length), 0);
  // drop trailing columns that are blank in the header and every row
  let usedWidth = width;
  while (
    usedWidth > 0 &&
    cellToString(headerRaw?.[usedWidth - 1]) === null &&
    body.every((r) => cellToString(r[usedWidth - 1]) === null)
  )
    usedWidth--;
  if (usedWidth === 0) throw new Error(`${name}: no columns found`);
  if (body.length === 0) throw new Error(`${name}: no data rows found`);
  if (body.length > MAX_ROWS) {
    warnings.push(`Only the first ${MAX_ROWS.toLocaleString("en-US")} of ${body.length.toLocaleString("en-US")} rows were loaded.`);
    body = body.slice(0, MAX_ROWS);
  }
  const rawHeaders = Array.from({ length: usedWidth }, (_, i) => headerRaw?.[i] ?? "");
  if (headerRaw && rawHeaders.some((h) => cellToString(h) === null))
    warnings.push("Some columns had no header and were named column_N.");
  const columns = normaliseHeaders(rawHeaders);
  if (headerRaw && new Set(rawHeaders.map((h) => cellToString(h))).size < rawHeaders.length)
    warnings.push("Duplicate column names were made unique.");

  const fmt: Record<string, ColumnFormat> = {};
  const colValues: CellValue[][] = columns.map((col, ci) => {
    let nonEmpty = 0;
    let numeric = 0;
    let currency = !!extraFormats?.[ci]?.currency;
    let percent = !!extraFormats?.[ci]?.percent;
    const parsed: (NumberParse | null)[] = [];
    for (const r of body) {
      const raw = r[ci];
      const s = typeof raw === "number" ? raw : cellToString(raw);
      if (s === null) {
        parsed.push(null);
        continue;
      }
      nonEmpty++;
      const p = parseNumberDetailed(s);
      parsed.push(p);
      if (p) {
        numeric++;
        if (p.currency) currency = true;
        if (p.percent) percent = true;
      }
    }
    const isNumeric = nonEmpty > 0 && numeric / nonEmpty >= NUMERIC_THRESHOLD;
    fmt[col] = { currency: isNumeric && currency, percent: isNumeric && percent };
    if (isNumeric && numeric < nonEmpty)
      warnings.push(`Column "${col}": ${nonEmpty - numeric} non-numeric value(s) kept as text.`);
    return body.map((r, ri) => {
      const p = parsed[ri];
      if (isNumeric && p) return p.value;
      return cellToString(r[ci]);
    });
  });

  const rows = body.map((_, ri) => {
    const o: Record<string, CellValue> = {};
    columns.forEach((c, ci) => (o[c] = colValues[ci][ri]));
    return o;
  });
  const ds: Dataset = { name, columns, rows, warnings };
  formats.set(ds, fmt);
  return ds;
}

// ---------- CSV / TSV ----------

/** Parse delimited text (CSV/TSV/semicolon/pipe; delimiter auto-detected). */
export function parseText(text: string, name: string): Dataset {
  const warnings: string[] = [];
  const res = Papa.parse<string[]>(text.replace(/^﻿/, ""), {
    header: false,
    skipEmptyLines: "greedy",
    dynamicTyping: false,
    delimitersToGuess: [",", "\t", ";", "|"],
  });
  const fatal = res.errors.filter((e) => e.type !== "FieldMismatch" && e.code !== "UndetectableDelimiter");
  if (fatal.length) warnings.push(`Parser: ${fatal[0].message}${fatal.length > 1 ? ` (+${fatal.length - 1} more)` : ""}`);
  const data = res.data.filter((r) => Array.isArray(r) && !isBlankRow(r));
  if (data.length === 0) throw new Error(`${name}: file is empty`);
  if (looksLikeHeader(data[0])) return buildDataset(name, data[0], data.slice(1), warnings);
  warnings.push("No header row detected; columns were named column_N.");
  return buildDataset(name, null, data, warnings);
}

// ---------- JSON ----------

/** Parse a JSON array of objects, or an object holding one under data/rows/records/items. */
export function parseJson(text: string, name: string): Dataset {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`${name}: invalid JSON (${(e as Error).message})`);
  }
  let arr: unknown = json;
  if (json && typeof json === "object" && !Array.isArray(json)) {
    const o = json as Record<string, unknown>;
    const key = ["data", "rows", "records", "items", "results"].find((k) => Array.isArray(o[k]));
    arr = key ? o[key] : Object.values(o).find(Array.isArray);
  }
  if (!Array.isArray(arr)) throw new Error(`${name}: expected an array of objects or {"data": [...]}`);
  const warnings: string[] = [];
  if (arr.length > 0 && arr.every(Array.isArray)) {
    const a = arr as unknown[][];
    return looksLikeHeader(a[0]) ? buildDataset(name, a[0], a.slice(1), warnings) : buildDataset(name, null, a, warnings);
  }
  const objs = arr.filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r));
  if (objs.length < arr.length) warnings.push(`${arr.length - objs.length} non-object item(s) were skipped.`);
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const o of objs.slice(0, MAX_ROWS))
    for (const k of Object.keys(o))
      if (!seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
  const body = objs.map((o) => keys.map((k) => (typeof o[k] === "boolean" ? String(o[k]) : o[k])));
  return buildDataset(name, keys, body, warnings);
}

// ---------- Excel ----------

async function parseWorkbook(buf: ArrayBuffer, name: string): Promise<Dataset> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(new Uint8Array(buf), { type: "array", cellDates: true, cellNF: true });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error(`${name}: workbook has no sheets`);
  const sheet = wb.Sheets[sheetName];
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, raw: true, blankrows: false });
  const warnings: string[] = [];
  if (wb.SheetNames.length > 1) warnings.push(`Loaded the first sheet ("${sheetName}") of ${wb.SheetNames.length}.`);
  const data = aoa.filter((r) => Array.isArray(r) && !isBlankRow(r));
  if (data.length === 0) throw new Error(`${name}: first sheet is empty`);
  const hasHeader = looksLikeHeader(data[0]);
  // currency / percent number formats from the cells (raw values drop them)
  const extra: Record<number, Partial<ColumnFormat>> = {};
  const ref = sheet["!ref"];
  if (ref) {
    const range = XLSX.utils.decode_range(ref);
    const firstDataRow = range.s.r + (hasHeader ? 1 : 0);
    for (let c = range.s.c; c <= range.e.c; c++) {
      for (let r = firstDataRow; r <= Math.min(range.e.r, firstDataRow + 50); r++) {
        const cell = sheet[XLSX.utils.encode_cell({ r, c })] as { t?: string; z?: string } | undefined;
        if (!cell || cell.t !== "n" || typeof cell.z !== "string") continue;
        const e = (extra[c - range.s.c] ??= {});
        if (/[$€£¥₹]|\[\$/.test(cell.z)) e.currency = true;
        if (cell.z.includes("%")) e.percent = true;
      }
    }
  }
  if (!hasHeader) warnings.push("No header row detected; columns were named column_N.");
  return hasHeader
    ? buildDataset(name, data[0], data.slice(1), warnings, extra)
    : buildDataset(name, null, data, warnings, extra);
}

/** Parse a user-selected file by extension / MIME type. */
export async function parseFile(file: File): Promise<Dataset> {
  if (file.size > MAX_FILE_BYTES)
    throw new Error(`${file.name} is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit is ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  const lower = file.name.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  const name = file.name.replace(/\.[^.]+$/, "") || file.name;
  if (ext === "xlsx" || ext === "xls" || ext === "xlsm" || /spreadsheetml|ms-excel/.test(file.type))
    return parseWorkbook(await file.arrayBuffer(), name);
  const text = await file.text();
  if (ext === "json" || file.type === "application/json") return parseJson(text, name);
  if (ext === "csv" || ext === "tsv" || ext === "txt" || file.type.startsWith("text/") || !ext) return parseText(text, name);
  // unknown extension: sniff
  const t = text.trimStart();
  if (t.startsWith("[") || t.startsWith("{")) return parseJson(text, name);
  return parseText(text, name);
}
