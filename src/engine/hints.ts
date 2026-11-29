/**
 * Data context hints (owner: ai-model-proposer). Pure; no React, no DOM, no src/data imports.
 *
 *  CHIPS          the quick-pick chip vocabulary (docs/ux/data-context.md §3.3.1, labels from copy.md §3.3)
 *  chipHint       chip (+ follow-up value) → one HintEntry ("We'll use this" line)
 *  interpretNotes free-form notes → HintEntry[] by deterministic keyword / regex rules (robust-modeling.md §11,
 *                 data-context-capture skill §3). Unrecognised text yields nothing (no echo, no error).
 *  resolveHints   validates hints against the data: fixes column-name case, sets `applied` / `note`, and resolves
 *                 duplicates and conflicts by precedence (chip > notes > claude > data).
 *  resolveWindow  "this quarter", "by March", "end of year", "in Q1 2027" → { start?, end } against asOf.
 *  matchesCond    the Cond semantics shared with src/data/prepare.ts (partial ISO dates match by prefix).
 *
 * Hints change data or structure, never results directly (§11 rule 1).
 */
import type { CellValue, ColumnProfile, Cond, ContextChipId, ContextHint, Dataset, Granularity, HintEntry } from "./types";

// ---------- chips ----------

export interface ChipDef {
  id: ContextChipId;
  label: string; // copy: context.chip.{id}
  sentence: string; // copy: context.chipText.{id}; {period} / {rowNoun} filled by chipSentence
  more: boolean; // behind "More"
  asks?: "rowNoun" | "period"; // inline follow-up choice
  /** The follow-up choices (copy: context.ask.{asks}.options). `other: true` means "let the user type their own word". */
  options?: ChipOption[];
}

export interface ChipOption {
  value: string;
  label: string;
  other?: true;
}

/** The value the UI passes for "Other…" before the user has typed a word; chipHint falls back to the data's own noun. */
export const OTHER_OPTION = "other";

const opts = (labels: string[]): ChipOption[] => labels.map((l) => ({ value: l.toLowerCase(), label: l }));

export const CHIPS: ChipDef[] = [
  { id: "rowIsPeriod", label: "Each row is a period", sentence: "Each row is one {period}.", more: false, asks: "period", options: opts(["Day", "Week", "Month", "Quarter", "Year"]) },
  { id: "rowIsItem", label: "Each row is a deal / task / item", sentence: "Each row is one {rowNoun}.", more: false, asks: "rowNoun", options: [...opts(["Deal", "Task", "Project", "Item"]), { value: OTHER_OPTION, label: "Other…", other: true }] },
  { id: "oneOffSpike", label: "Contains a one-off spike", sentence: "There's a one-off spike that won't repeat.", more: false },
  { id: "growsOverTime", label: "Values grow over time", sentence: "Values tend to grow over time.", more: false },
  { id: "seasonal", label: "Seasonal business", sentence: "The business is seasonal.", more: false },
  { id: "cantBeNegative", label: "Can't go below zero", sentence: "These values can't be negative.", more: true },
  { id: "moveTogether", label: "Things move together", sentence: "Some of these tend to move together.", more: true },
  { id: "optimistic", label: "Estimates run optimistic", sentence: "Our estimates tend to be optimistic.", more: true },
  { id: "recentMatters", label: "Recent data matters most", sentence: "Recent periods matter more than old ones.", more: true },
];

type Period = Exclude<Granularity, "irregular">;
const PERIODS: Period[] = ["day", "week", "month", "quarter", "year"];

/** The sentence a chip inserts into the notes box, with its follow-up value filled in. */
export function chipSentence(id: ContextChipId, value?: string): string {
  const chip = CHIPS.find((c) => c.id === id);
  if (!chip) throw new Error(`Unknown chip "${id}".`);
  return chip.sentence.replace("{period}", (value ?? "month").toLowerCase()).replace("{rowNoun}", (value && value.trim().toLowerCase() !== OTHER_OPTION ? value : "item").toLowerCase());
}

// ---------- profile helpers (shared with the critic) ----------

export function timeColumnOf(profiles: ColumnProfile[]): ColumnProfile | undefined {
  return profiles.find((p) => p.type === "date") ?? profiles.find((p) => p.roles.includes("period"));
}

export function granularityOf(profiles: ColumnProfile[]): Period | undefined {
  const g = timeColumnOf(profiles)?.granularity;
  return g && g !== "irregular" ? g : undefined;
}

function groupColumnOf(profiles: ColumnProfile[]): ColumnProfile | undefined {
  return profiles.find((p) => p.roles.includes("group")) ?? profiles.find((p) => p.type === "category");
}

const NOUN_RE = /^(deal|task|project|item|order|customer|account|opportunity|product|risk|game|invoice|claim|policy|loan|line)s?$/;

/** A singular row noun guessed from the label column ("deal", "task"), else "item". */
export function rowNounOf(profiles: ColumnProfile[]): string {
  for (const p of profiles) {
    if (!p.roles.includes("label") && p.type !== "id" && p.type !== "text") continue;
    const t = tokens(p.name).find((x) => NOUN_RE.test(x));
    if (t) return singular(t);
  }
  return "item";
}

/** Lowercase name tokens: "lead_time_days" → ["lead", "time", "days"]; "mostLikely" → ["most", "likely"]. */
export function tokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function singular(w: string): string {
  if (/ies$/.test(w)) return w.slice(0, -3) + "y";
  if (/(ss|us)$/.test(w)) return w;
  if (/(ches|shes|xes|ses)$/.test(w)) return w.slice(0, -2);
  return w.replace(/s$/, "");
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const plural = (w: string) => (/(s|x|ch|sh)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);

const SYNONYMS: [RegExp, RegExp][] = [
  [/^(price|prices|sales|income|turnover|takings|revenue|revenues)$/, /^(revenue|revenues|sales|income|turnover)$/],
  [/^(cost|costs|spend|spending|expense|expenses|outgoings)$/, /^(cost|costs|expense|expenses|spend)$/],
  [/^(demand|orders)$/, /^(demand|demanded|orders|units)$/],
  [/^(lead|delivery|supplier)$/, /^(lead|leadtime|delivery)$/],
];

/**
 * Columns a sentence mentions: every significant token of the column name appears in the text (plural-tolerant),
 * or a synonym ("prices" → revenue, "costs" → expenses). Longest names first.
 */
export function mentionedColumns(text: string, profiles: ColumnProfile[]): ColumnProfile[] {
  const words = new Set(tokens(text).map(singular));
  const raw = new Set(tokens(text));
  const hit = (p: ColumnProfile) => {
    const ts = tokens(p.name).filter((t) => t.length > 1 && !/^(of|the|and|per|in|on|id|no|num|nr|total)$/.test(t));
    if (ts.length === 0) return false;
    if (ts.every((t) => words.has(singular(t)))) return true;
    // a two-token name like lead_time_days is mentioned by "lead time"
    if (ts.length >= 2 && ts.slice(0, 2).every((t) => words.has(singular(t)))) return true;
    return SYNONYMS.some(([said, col]) => [...raw].some((w) => said.test(w)) && ts.some((t) => col.test(t)));
  };
  return profiles.filter(hit).sort((a, b) => b.name.length - a.name.length);
}

/** The main value column when a note doesn't name one: a revenue-like amount, else the only amount/quantity. */
function defaultValueColumn(profiles: ColumnProfile[]): ColumnProfile | undefined {
  const amounts = profiles.filter((p) => p.numeric && (p.roles.includes("amount") || p.type === "currency"));
  const rev = amounts.find((p) => tokens(p.name).some((t) => /^(revenue|revenues|sales|income|amount)$/.test(t)));
  if (rev) return rev;
  if (amounts.length === 1) return amounts[0];
  const qty = profiles.filter((p) => p.numeric && p.roles.includes("quantity"));
  if (amounts.length === 0 && qty.length === 1) return qty[0];
  return undefined;
}

// ---------- numbers and dates in text ----------

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

function monthIndex(word: string): number {
  const w = word.toLowerCase().slice(0, 3);
  return MONTH_NAMES.findIndex((m) => m.startsWith(w));
}

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
const isoDay = (y: number, m0: number, d: number) => `${y}-${pad(m0 + 1)}-${pad(d)}`;
const endOfMonth = (y: number, m0: number) => isoDay(y, m0, lastDay(y, m0));

function parseAsOf(asOf: string | undefined): { y: number; m0: number; d: number } {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(asOf ?? "");
  if (m) return { y: +m[1], m0: +m[2] - 1, d: m[3] ? +m[3] : 1 };
  const t = new Date();
  return { y: t.getUTCFullYear(), m0: t.getUTCMonth(), d: t.getUTCDate() };
}

/** "Sep 2024", "2020", "Dec 31, 2026" for an ISO prefix. */
export function formatPeriod(iso: string): string {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(iso);
  if (!m) return iso;
  if (!m[2]) return m[1];
  const mon = MONTH_SHORT[+m[2] - 1];
  return m[3] ? `${mon} ${+m[3]}, ${m[1]}` : `${mon} ${m[1]}`;
}

/** First amount in a text: "$50k", "50,000", "€1.2m", "20k". Returns the value and the text as written. */
function findAmount(text: string): { value: number; raw: string } | undefined {
  const re = /([$€£¥])?\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(k|m|bn|million|thousand)?\b(?!\s*%)/gi;
  for (const m of text.matchAll(re)) {
    const [raw, sym, num, suffix] = m;
    const n = Number(num.replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    // skip bare years and ISO date pieces
    if (!sym && !suffix && /^(19|20)\d{2}$/.test(num)) continue;
    const before = text.slice(Math.max(0, (m.index ?? 0) - 1), m.index ?? 0);
    if (before === "-" && /\d$/.test(text.slice(0, Math.max(0, (m.index ?? 0) - 1)))) continue;
    if (!sym && !suffix && n < 100) continue; // small bare numbers are rarely money ("weeks 4–6")
    const mult = suffix ? ({ k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9 } as Record<string, number>)[suffix.toLowerCase()] : 1;
    return { value: n * mult, raw: raw.trim() };
  }
  return undefined;
}

/** A month or year mentioned in a text, as an ISO prefix ("2024-09", "2020"). Month without a year: past or next. */
function findPeriod(text: string, asOf: string, prefer: "past" | "future"): { iso: string; label: string } | undefined {
  const iso = /\b(\d{4})-(\d{2})(?:-(\d{2}))?\b/.exec(text);
  if (iso) {
    const v = iso[3] ? `${iso[1]}-${iso[2]}-${iso[3]}` : `${iso[1]}-${iso[2]}`;
    return { iso: v, label: formatPeriod(v) };
  }
  const my = new RegExp(`\\b${MONTH_RE}\\.?\\s+(?:of\\s+)?((?:19|20)\\d{2})\\b`, "i").exec(text);
  if (my) {
    const v = `${my[2]}-${pad(monthIndex(my[1]) + 1)}`;
    return { iso: v, label: formatPeriod(v) };
  }
  // a month on its own; "may" only after a preposition, because it is also a verb
  const mo = new RegExp(`\\b(?:(in|from|since|by|until|after|before|during|starting)\\s+)?${MONTH_RE}\\b`, "gi");
  for (const m of text.matchAll(mo)) {
    if (/^may$/i.test(m[2]) && !m[1]) continue;
    const idx = monthIndex(m[2]);
    const a = parseAsOf(asOf);
    let y = a.y;
    if (prefer === "past" && idx > a.m0) y -= 1;
    if (prefer === "future" && idx < a.m0) y += 1;
    const v = `${y}-${pad(idx + 1)}`;
    return { iso: v, label: formatPeriod(v) };
  }
  const yr = /\b((?:19|20)\d{2})\b/.exec(text);
  if (yr) return { iso: yr[1], label: yr[1] };
  return undefined;
}

/**
 * A time window named in a question or a note, resolved against asOf (robust-modeling.md §7.1).
 * Rows with a date ≤ end count; `start` is set only when the phrase names a later period ("next quarter", "in Q1").
 */
export function resolveWindow(text: string, asOf: string): { start?: string; end: string; phrase: string } | null {
  const t = text.toLowerCase();
  const a = parseAsOf(asOf);
  const qEnd = (y: number, q: number) => endOfMonth(y, q * 3 + 2);
  const qStart = (y: number, q: number) => isoDay(y, q * 3, 1);
  let m: RegExpExecArray | null;

  if ((m = /\b(this|current|next)\s+(month|quarter|year)\b/.exec(t))) {
    const next = m[1] === "next";
    const phrase = m[0];
    if (m[2] === "month") {
      const y = a.y + (next && a.m0 === 11 ? 1 : 0);
      const m0 = next ? (a.m0 + 1) % 12 : a.m0;
      return { ...(next ? { start: isoDay(y, m0, 1) } : {}), end: endOfMonth(y, m0), phrase };
    }
    if (m[2] === "quarter") {
      let q = Math.floor(a.m0 / 3);
      let y = a.y;
      if (next) {
        q += 1;
        if (q === 4) [q, y] = [0, y + 1];
      }
      return { ...(next ? { start: qStart(y, q) } : {}), end: qEnd(y, q), phrase };
    }
    const y = a.y + (next ? 1 : 0);
    return { ...(next ? { start: `${y}-01-01` } : {}), end: `${y}-12-31`, phrase };
  }
  if ((m = /\b(?:by|before|at)\s+(?:the\s+)?end\s+of\s+(?:the\s+)?(month|quarter|year)\b/.exec(t)) || (m = /\bend\s+of\s+(?:the\s+)?(month|quarter|year)\b/.exec(t))) {
    if (m[1] === "month") return { end: endOfMonth(a.y, a.m0), phrase: m[0] };
    if (m[1] === "quarter") return { end: qEnd(a.y, Math.floor(a.m0 / 3)), phrase: m[0] };
    return { end: `${a.y}-12-31`, phrase: m[0] };
  }
  if ((m = /\b(in|by|during|this|for)\s+q([1-4])(?:\s+((?:19|20)\d{2}))?\b/.exec(t))) {
    const q = +m[2] - 1;
    let y = m[3] ? +m[3] : a.y;
    if (!m[3] && qEnd(y, q) < isoDay(a.y, a.m0, a.d)) y += 1;
    return { ...(m[1] === "by" ? {} : { start: qStart(y, q) }), end: qEnd(y, q), phrase: m[0] };
  }
  if ((m = /\b(by|before|until|through|till)\s+(\d{4}-\d{2}-\d{2})\b/.exec(t))) return { end: m[2], phrase: m[0] };
  if ((m = new RegExp(`\\b(by|before|until|through|till)\\s+(?:the\\s+end\\s+of\\s+)?${MONTH_RE}(?:\\s+((?:19|20)\\d{2}))?\\b`).exec(t))) {
    let idx = monthIndex(m[2]);
    let y = m[3] ? +m[3] : a.y;
    if (!m[3] && idx < a.m0) y += 1;
    if (m[1] === "before") {
      idx -= 1;
      if (idx < 0) [idx, y] = [11, y - 1];
    }
    return { end: endOfMonth(y, idx), phrase: m[0] };
  }
  return null;
}

// ---------- Cond (same semantics as src/data/prepare.ts) ----------

function dateKey(v: unknown): { key: string; len: number } | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (/^\d{4}$/.test(s)) return { key: s, len: 4 };
  const iso = /^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?/.exec(s);
  if (iso) return iso[3] ? { key: `${iso[1]}-${pad(+iso[2])}-${pad(+iso[3])}`, len: 10 } : { key: `${iso[1]}-${pad(+iso[2])}`, len: 7 };
  const my = new RegExp(`^${MONTH_RE}\\.?[ -](?:(\\d{1,2}),?\\s+)?((?:19|20)\\d{2})$`, "i").exec(s);
  if (my) {
    const base = `${my[3]}-${pad(monthIndex(my[1]) + 1)}`;
    return my[2] ? { key: `${base}-${pad(+my[2])}`, len: 10 } : { key: base, len: 7 };
  }
  return null;
}

/** A sortable ISO key for a date-like cell ("2024-09", "2024-09-15", "Sep 2024", "2020"), else null. */
export function timeKey(v: CellValue): string | null {
  return dateKey(v)?.key ?? null;
}

function cmp(cell: CellValue, v: string | number): number | null {
  const vk = dateKey(v);
  const ck = dateKey(cell);
  if (vk && ck) {
    const c = ck.key.slice(0, vk.len);
    const w = vk.key.slice(0, vk.len);
    return c < w ? -1 : c > w ? 1 : 0;
  }
  const a = typeof cell === "number" ? cell : typeof cell === "string" && cell.trim() !== "" ? Number(cell.replace(/[$€£¥,\s]/g, "")) : NaN;
  const b = typeof v === "number" ? v : Number(String(v).replace(/[$€£¥,\s]/g, ""));
  if (Number.isFinite(a) && Number.isFinite(b)) return a < b ? -1 : a > b ? 1 : 0;
  if (typeof cell === "string" && typeof v === "string") return cell.trim().toLowerCase() === v.trim().toLowerCase() ? 0 : null;
  return null;
}

/** Does a row satisfy a hint condition? Partial ISO values ("2020", "2024-09") match every date inside that period. */
export function matchesCond(row: Record<string, CellValue>, c: Cond): boolean {
  const cell = row[c.column];
  if (cell === null || cell === undefined || cell === "") return false;
  if (c.op === "between") {
    const [lo, hi] = c.value as [string | number, string | number];
    const x = cmp(cell, lo);
    const y = cmp(cell, hi);
    return x !== null && y !== null && x >= 0 && y <= 0;
  }
  const r = cmp(cell, c.value as string | number);
  if (r === null) return false;
  return c.op === "=" ? r === 0 : c.op === "<" ? r < 0 : c.op === "<=" ? r <= 0 : c.op === ">" ? r > 0 : r >= 0;
}

// ---------- entries ----------

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

type Core = ContextHint;

function entry(core: Core, text: string, source: HintEntry["source"], extra: Partial<HintEntry> = {}): HintEntry {
  const id = extra.id ?? `${source}:${core.kind}:${hash(JSON.stringify(core) + (extra.evidence ?? ""))}`;
  return { ...core, id, text, source, ...extra } as HintEntry;
}

/** A HintEntry with a stable id (`{source}:{kind}:{hash}`), e.g. for hints Claude returns. */
export function hintEntry(core: ContextHint, text: string, source: HintEntry["source"], extra: Partial<HintEntry> = {}): HintEntry {
  return entry(core, text, source, extra);
}

function cycleWord(g: Period | undefined): string {
  return g === "day" ? "week" : "year";
}

function thingsText(cols: string[]): string {
  if (cols.length === 0) return "these values";
  if (cols.length === 1) return cols[0];
  return `${cols.slice(0, -1).join(", ")} and ${cols[cols.length - 1]}`;
}

// ---------- chipHint ----------

/** One chip (+ its follow-up value: a period or a row noun) → its structured hint and "We'll use this" line. */
export function chipHint(id: ContextChipId, value: string | undefined, profiles: ColumnProfile[]): HintEntry {
  const time = timeColumnOf(profiles);
  const g = granularityOf(profiles);
  const base = { chip: id, id: `chip:${id}` };
  switch (id) {
    case "rowIsPeriod": {
      const v = value?.toLowerCase();
      const period: Period = (PERIODS as string[]).includes(v ?? "") ? (v as Period) : (g ?? "month");
      const text = time ? `Each row is one ${period}, in order of ${time.name}.` : `Each row is one ${period}.`;
      return entry({ kind: "rowMeaning", is: "period", period }, text, "chip", base);
    }
    case "rowIsItem": {
      const typed = value && value.trim().toLowerCase() !== OTHER_OPTION ? value : undefined;
      const noun = singular((typed ?? rowNounOf(profiles)).trim().toLowerCase()) || "item";
      return entry({ kind: "rowMeaning", is: "item", noun }, `Each row is a ${noun}.`, "chip", base);
    }
    case "oneOffSpike":
      return entry({ kind: "outliers", action: "exclude" }, "Look for one-off spikes and suggest leaving them out.", "chip", base);
    case "growsOverTime":
      return entry({ kind: "trend", expect: "growth" }, "Check for growth over time.", "chip", base);
    case "seasonal":
      return entry({ kind: "seasonality", on: true }, `Look for a pattern that repeats every ${cycleWord(g)}.`, "chip", base);
    case "cantBeNegative":
      return entry({ kind: "bounds", min: 0 }, "Never go below zero.", "chip", base);
    case "moveTogether": {
      const group = groupColumnOf(profiles);
      const rowsModel = profiles.some((p) => p.roles.some((r) => r === "probability" || r === "low" || r === "high"));
      if (group && rowsModel)
        return entry(
          { kind: "correlate", group: group.name, strength: "medium" },
          `${cap(plural(rowNounOf(profiles)))} in the same ${group.name} move together.`,
          "chip",
          base,
        );
      return entry({ kind: "correlate", strength: "medium" }, "Keep these values linked so they move together.", "chip", base);
    }
    case "optimistic":
      return entry({ kind: "bias", factor: 1.1 }, "Start from slightly less optimistic estimates (you can change this).", "chip", base);
    case "recentMatters":
      return entry({ kind: "recency" }, `Give recent ${plural(g ?? "row")} more weight.`, "chip", base);
  }
}

// ---------- interpretNotes ----------

function sentences(notes: string): string[] {
  return notes
    .split(/(?<=[.!?])\s+|\n+|;\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const PERIOD_WORD: Record<string, Period> = {
  day: "day", days: "day", daily: "day",
  week: "week", weeks: "week", weekly: "week",
  month: "month", months: "month", monthly: "month",
  quarter: "quarter", quarters: "quarter", quarterly: "quarter",
  year: "year", years: "year", yearly: "year", annual: "year",
};

const PER_YEAR: Record<Period, number> = { day: 365, week: 52, month: 12, quarter: 4, year: 1 };

/**
 * Free-form notes → hints, deterministically, in the browser. Each hint quotes its sentence as `evidence`.
 * One sentence can produce several hints of different kinds. Anything unrecognised is ignored.
 */
export function interpretNotes(notes: string, profiles: ColumnProfile[], asOf: string): HintEntry[] {
  const out: HintEntry[] = [];
  const time = timeColumnOf(profiles);
  const g = granularityOf(profiles);
  let noun = rowNounOf(profiles);
  const groups = profiles.filter((p) => p.type === "category" || p.roles.includes("group"));
  const hasThreePoint = profiles.some((p) => p.roles.includes("low")) && profiles.some((p) => p.roles.includes("high"));
  const push = (core: Core, text: string, evidence: string) => {
    const key = JSON.stringify(core);
    if (out.some((h) => JSON.stringify(stripMeta(h)) === key)) return;
    out.push(entry(core, text, "notes", { evidence }));
  };

  for (const s of sentences(notes)) {
    const t = s.toLowerCase();
    const cols = mentionedColumns(s, profiles).filter((p) => p !== time);
    const numCols = cols.filter((p) => p.numeric);
    const valueCol = numCols[0] ?? defaultValueColumn(profiles);
    let m: RegExpExecArray | null;

    // as of
    if ((m = /\bas of\s+(\d{4}-\d{2}-\d{2})\b/i.exec(s)) || (m = new RegExp(`\\bas of\\s+(${MONTH_RE}\\s+\\d{1,2},?\\s+\\d{4})`, "i").exec(s))) {
      const k = dateKey(m[1].replace(/(\d),/, "$1"));
      if (k && k.len === 10) push({ kind: "asOf", date: k.key }, `Treat ${formatPeriod(k.key)} as today when reading dates like "this quarter".`, s);
    }

    // row meaning
    if ((m = /\b(?:each|every|one)\s+row\s+(?:is|=|represents|covers|shows|holds)\s+(?:a|an|one)?\s*(?:single\s+)?([a-z]+)/i.exec(s)) || (m = /\brows\s+are\s+([a-z]+)/i.exec(s))) {
      const w = m[1].toLowerCase();
      const period = PERIOD_WORD[w];
      if (period) {
        push({ kind: "rowMeaning", is: "period", period }, time ? `Each row is one ${period}, in order of ${time.name}.` : `Each row is one ${period}.`, s);
      } else if (!/^(the|of|in|for|our|my|your|data|record|line|entry)$/.test(w)) {
        noun = singular(w);
        push({ kind: "rowMeaning", is: "item", noun }, `Each row is a ${noun}.`, s);
      }
    }

    const recurring = /\b(holidays?|weekends?|christmas|every|always|each year|usually|mondays?|fridays?)\b/.test(t);

    // seasonality
    if (/\b(not|isn'?t|no)\s+(?:very\s+)?seasonal|\bno seasonality\b/.test(t)) {
      push({ kind: "seasonality", on: false }, "Don't look for a seasonal pattern.", s);
    } else if (
      /\b(seasonal\w*|busiest|quietest|slowest|peak season|high season|low season|holidays?|christmas)\b/.test(t) ||
      (new RegExp(`\\b${MONTH_RE}\\b`).test(t) && /\b(always|every year|each year|usually)\b/.test(t))
    ) {
      push({ kind: "seasonality", on: true }, `Look for a pattern that repeats every ${cycleWord(g)}.`, s);
    }

    // one-off spike / adjust / exclude
    const oneOff = /\b(one[- ]off|one[- ]time|spikes?|outliers?|unusual|bulk order|won'?t repeat|will not repeat|exceptional|freak|anomal\w*)\b/.test(t);
    const excludeVerb = /\b(ignore|exclude|leave out|drop|skip|disregard|don'?t (?:use|count))\b/.test(t);
    if (oneOff && !(recurring && /\bspikes?\b/.test(t) && !/one[- ]off/.test(t))) {
      const period = findPeriod(s, asOf, "past");
      const amount = findAmount(s);
      if (period && amount && valueCol && time) {
        push(
          { kind: "adjust", column: valueCol.name, where: { column: time.name, op: "=", value: period.iso }, delta: -amount.value },
          `Take ${amount.raw} off ${valueCol.name} in ${period.label}: it was a one-off.`,
          s,
        );
      } else if (period && time) {
        push(
          { kind: "exclude", where: { column: time.name, op: "=", value: period.iso }, ...(numCols[0] ? { column: numCols[0].name } : {}) },
          `Leave out ${period.label}${numCols[0] ? ` from ${numCols[0].name}` : ""}: it was a one-off.`,
          s,
        );
      } else {
        push(
          { kind: "outliers", action: "exclude", ...(numCols[0] ? { column: numCols[0].name } : {}) },
          numCols[0] ? `Look for one-off spikes in ${numCols[0].name} and suggest leaving them out.` : "Look for one-off spikes and suggest leaving them out.",
          s,
        );
      }
    } else if (excludeVerb) {
      const period = findPeriod(s, asOf, "past");
      if (period) push({ kind: "exclude", where: { column: time?.name ?? "", op: "=", value: period.iso } }, `Leave out ${period.label}.`, s);
    }

    // level change: "we lose Acme (−$20k/month) from March"
    let levelDone = false;
    const levelVerb = /\b(lose|losing|lost|drop(?:ping)?|gain|gaining|win|winning|add|adding|sign|signing|land|landing)\b/.exec(t);
    const perPeriod = /(?:\/|\bper\s+|\ba\s+|\beach\s+)(day|week|month|quarter|year)\b/.exec(t);
    if (levelVerb && (perPeriod || /%/.test(t)) && valueCol) {
      const down = /^(lose|losing|lost|drop|dropping)$/.test(levelVerb[1]);
      const from = /\b(from|starting|after|in|since)\b/.test(t) ? findPeriod(s, asOf, "future") : undefined;
      const pct = /(\d+(?:\.\d+)?)\s*%/.exec(t);
      const amount = findAmount(s);
      if (pct && !perPeriod) {
        const f = Number(pct[1]) / 100;
        const factor = down ? 1 - f : 1 + f;
        push(
          { kind: "level", column: valueCol.name, factor: round(factor, 4), ...(from ? { from: from.iso } : {}) },
          `${down ? "Lower" : "Raise"} ${valueCol.name} by ${pct[1]}%${from ? ` from ${from.label}` : ""}.`,
          s,
        );
        levelDone = true;
      } else if (amount && perPeriod) {
        const said = perPeriod[1] as Period;
        const per = g && g !== said ? PER_YEAR[g] : PER_YEAR[said];
        const delta = round(((down ? -1 : 1) * amount.value * PER_YEAR[said]) / per, 2);
        push(
          { kind: "level", column: valueCol.name, delta, ...(from ? { from: from.iso } : {}) },
          `${down ? "Lower" : "Raise"} ${valueCol.name} by ${amount.raw} a ${said}${from ? ` from ${from.label}` : ""}.`,
          s,
        );
        levelDone = true;
      }
    }

    // trend, drift
    const rate = /(\d+(?:\.\d+)?)\s*%/.exec(t);
    const up = /\b(grow\w*|rise|rises|rising|increas\w*|go(?:es)? up|climb\w*|up)\b/.test(t);
    const downWord = /\b(declin\w*|shrink\w*|fall|falls|falling|decreas\w*|go(?:es)? down|drop\w*|down)\b/.test(t);
    const yearly = /\b(a|per|each|every|next|this)\s+year\b|\bannual\w*|\byearly\b|\bper annum\b|\byoy\b/.test(t);
    if (!levelDone && rate && (up || downWord) && (yearly || /\b(a|per|each)\s+(month|quarter|week)\b/.test(t)) && !/\b(optimistic|pessimistic|over|under)\b/.test(t)) {
      const r = Number(rate[1]) / 100;
      const per = /\b(a|per|each)\s+(month|quarter|week)\b/.exec(t);
      const perYear = per ? Math.pow(1 + r, PER_YEAR[per[2] as Period]) - 1 : r;
      const signed = downWord && !up ? -perYear : perYear;
      const from = /\bnext year\b/.test(t) ? { iso: `${parseAsOf(asOf).y + 1}-01`, label: formatPeriod(`${parseAsOf(asOf).y + 1}-01`) } : undefined;
      const col = valueCol;
      levelDone = true; // a rate of change, so "next year" below is not a counting window
      push(
        { kind: "drift", ...(col ? { column: col.name } : {}), ratePerYear: round(signed, 4), ...(from ? { from: from.iso } : {}) },
        `${signed >= 0 ? "Grow" : "Shrink"} ${col?.name ?? "your values"} by ${fmtPct(Math.abs(signed))} a year${from ? ` from ${from.label}` : ""}.`,
        s,
      );
    } else if (/\b(no (?:real |clear )?(?:growth|trend)|(?:is|are|stays?|been) (?:flat|stable|steady)|doesn'?t grow|don'?t grow|not grow\w*|isn'?t growing)\b/.test(t)) {
      push({ kind: "trend", expect: "none" }, "Don't expect growth over time.", s);
    } else if (!levelDone && /\b(grow|grows|grown|growing|growth|increas\w*|rising|rises|upward|climb\w*)\b/.test(t) && !/\b(optimistic|estimates?)\b/.test(t)) {
      push({ kind: "trend", expect: "growth" }, "Check for growth over time.", s);
    } else if (!levelDone && /\b(declin\w*|shrink\w*|falling|decreas\w*|downward)\b/.test(t)) {
      push({ kind: "trend", expect: "decline" }, "Check for a decline over time.", s);
    }

    // move together / independent
    if (/\b(independent\w*|unrelated|don'?t affect each other|no connection|(?:don'?t|do not|never) move together|separately)\b/.test(t)) {
      push(
        { kind: "independent", ...(numCols.length >= 2 ? { columns: numCols.map((c) => c.name) } : {}) },
        `Treat ${numCols.length >= 2 ? thingsText(numCols.map((c) => c.name)) : "these values"} as independent of each other.`,
        s,
      );
    } else if (/\b(together|correlated|correlate[sd]?|move with|moves with|in step|in lockstep|linked)\b/.test(t)) {
      const strength = /\b(strongly|closely|very|tightly|always)\b/.test(t) ? "high" : /\b(slightly|a little|somewhat|a bit|loosely)\b/.test(t) ? "low" : "medium";
      const same = /\bsame\s+([a-z_]+)/.exec(t);
      const named = same ? groups.find((p) => tokens(p.name).some((x) => singular(x) === singular(same[1]))) : undefined;
      const group = named ?? groups.find((p) => cols.includes(p));
      if (group) {
        push({ kind: "correlate", group: group.name, strength }, `${cap(plural(noun))} in the same ${group.name} move together.`, s);
      } else if (same) {
        // the column may not exist; resolveHints will say so
        push({ kind: "correlate", group: same[1], strength }, `${cap(plural(noun))} in the same ${same[1]} move together.`, s);
      } else {
        const names = numCols.map((c) => c.name);
        push(
          { kind: "correlate", ...(names.length >= 2 ? { columns: names } : {}), strength },
          `Keep ${thingsText(names.length >= 2 ? names : [])} linked so they move together.`,
          s,
        );
      }
    }

    // bounds
    if (/\b(?:can'?t|cannot|can not|never|won'?t|shouldn'?t)\s+(?:be|go|fall|drop)\s+(?:negative|below zero|under zero|less than zero|below 0|under 0)\b|\bnever negative\b|\bnon-?negative\b/.test(t)) {
      const col = numCols[0];
      push({ kind: "bounds", ...(col ? { column: col.name } : {}), min: 0 }, col ? `${col.name} never goes below zero.` : "Never go below zero.", s);
    } else if ((m = /\b(?:never|not|no)\s+(?:goes?\s+|is\s+)?(under|below|less than|fewer than|over|above|more than)\s+([$€£¥]?\d[\d,.]*\s?[km]?)/.exec(t)) || (m = /\b(at most|at least|minimum of|maximum of)\s+([$€£¥]?\d[\d,.]*\s?[km]?)/.exec(t))) {
      const isMin = /^(under|below|less than|fewer than|at least|minimum of)$/.test(m[1]);
      const raw = m[2].trim();
      const v = findAmount(raw) ?? { value: Number(raw.replace(/[^\d.]/g, "")), raw };
      const col = numCols[0];
      if (col && Number.isFinite(v.value)) {
        const unit = /\bdays?\b/.test(t.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 6)) ? " days" : "";
        push(
          { kind: "bounds", column: col.name, ...(isMin ? { min: v.value } : { max: v.value }) },
          `${col.name} is never ${isMin ? "under" : "over"} ${raw}${unit}.`,
          s,
        );
      }
    }

    // estimate bias
    if ((m = /(\d+(?:\.\d+)?)\s*%\s*(?:too\s+)?(optimistic|over-?optimistic|over|low|short|pessimistic|conservative|padded|high)\b/.exec(t)) && /\b(estimate\w*|optimistic|pessimistic|conservative|padded|run|forecast\w*|guess\w*)\b/.test(t)) {
      const f = Number(m[1]) / 100;
      const optimistic = /^(optimistic|over-?optimistic|over|low|short)$/.test(m[2]);
      const factor = round(optimistic ? 1 + f : Math.max(0.5, 1 - f), 4);
      push(
        { kind: "bias", ...(numCols.length === 1 ? { column: numCols[0].name } : {}), factor },
        optimistic
          ? `Your estimates run about ${m[1]}% optimistic, so we'll allow for that (you can change this).`
          : `Your estimates run about ${m[1]}% cautious, so we'll allow for that (you can change this).`,
        s,
      );
    } else if (/\b(optimistic|over-?optimistic|rose-tinted|too hopeful)\b/.test(t)) {
      push({ kind: "bias", factor: 1.1 }, "Start from slightly less optimistic estimates (you can change this).", s);
    } else if (/\b(sandbag\w*|pessimistic|conservative|padded|cautious)\b/.test(t)) {
      push({ kind: "bias", factor: 0.9 }, "Start from slightly less cautious estimates (you can change this).", s);
    }

    // recency
    if (/\b(recent\w*|lately|latest|older|early[- ]season|old (?:data|months|years|weeks))\b/.test(t) && /\b(matter\w*|count\w*|weigh\w*|important|relevant|reflect\w*|more|less)\b/.test(t)) {
      push({ kind: "recency" }, `Give recent ${plural(g ?? "row")} more weight.`, s);
    }

    // window (not when the sentence describes a change over time: "prices rise 5% next year")
    const w = levelDone ? null : resolveWindow(s, asOf);
    if (w && !/\b(each row|pipeline is|every row)\b/.test(t)) {
      push({ kind: "window", end: w.end, ...(w.start ? { start: w.start } : {}) }, `Count only ${plural(noun)} dated ${w.start ? `${formatPeriod(w.start)} to ` : "up to "}${formatPeriod(w.end)}.`, s);
    }

    // meanings
    if (hasThreePoint || /\b(low|high|optimistic|pessimistic|best|worst)\b/.test(t)) {
      if (/\b(hard limits?|absolute (?:limits?|min|max)|can'?t be (?:beaten|exceeded)|never (?:beaten|exceeded)|true (?:min|max)\w*)\b/.test(t)) {
        push({ kind: "meaning", value: "absolute" }, "Treat low and high as hard limits.", s);
      } else if (/\b(1 in 10|one in ten|p10|10th)\b/.test(t)) {
        push({ kind: "meaning", value: "p10-p90" }, "Read low and high as: about 1 in 10 lands below the low, and 1 in 10 above the high.", s);
      } else if (/\b(1 in 20|one in twenty|p5|5th)\b/.test(t)) {
        push({ kind: "meaning", value: "p5-p95" }, "Read low and high as: about 1 in 20 lands below the low, and 1 in 20 above the high.", s);
      }
    }
    if (/\b(blanks?|empty|missing)\b.*\b(means?|is|are|=)\s+(?:zero|0|none|nothing|no sales)\b/.test(t)) {
      const col = numCols[0];
      push({ kind: "meaning", ...(col ? { column: col.name } : {}), value: "missing-is-zero" }, `Treat blanks${col ? ` in ${col.name}` : ""} as zero.`, s);
    }
    if (numCols[0] && /\b(?:is|are)\s+(?:a\s+|an\s+|the\s+)?(balance|level|snapshot|running total|end[- ]of[- ](?:day|week|month) (?:value|balance|level)|stock level)\b/.test(t)) {
      push({ kind: "meaning", column: numCols[0].name, value: "stock" }, `${numCols[0].name} is a running balance, like cash or stock on hand: use the value at the end, not a total.`, s);
    }

    // units (contract §7.5): "amounts are in USD", "durations are in days", "units_demanded is in units"
    if ((m = /\b(?:in|into)\s+(usd|us dollars?|dollars?|eur|euros?|gbp|pounds?(?: sterling)?|jpy|yen|\$|€|£|¥)(?![a-z0-9])(?!\s*\d)/i.exec(s))) {
      const w = m[1].toLowerCase();
      const sym = /usd|dollar|\$/.test(w) ? "$" : /eur|€/.test(w) ? "€" : /gbp|pound|£/.test(w) ? "£" : "¥";
      const generic = /\b(amounts|values|figures|numbers|money|everything|all)\b/i.test(s);
      const col = numCols.length === 1 && !generic ? numCols[0] : undefined;
      push({ kind: "unit", ...(col ? { column: col.name } : {}), unit: "currency", currencySymbol: sym }, `${col ? `${col.name} is` : "Amounts are"} in ${CURRENCY_NAME[sym]} (${sym}).`, s);
    } else if ((m = /\b(?:is|are)\s+(?:in|measured in|counted in)\s+(days|units|items|pieces)\b/i.exec(s)) && numCols.length <= 1) {
      const unit = /days/i.test(m[1]) ? "days" : "units";
      const col = numCols[0];
      push({ kind: "unit", ...(col ? { column: col.name } : {}), unit }, `${col ? col.name : "Values"} ${col ? "is" : "are"} in ${unit}.`, s);
    }
  }
  return out;
}

const CURRENCY_NAME: Record<string, string> = { $: "dollars", "€": "euros", "£": "pounds", "¥": "yen" };

function stripMeta(h: HintEntry): Core {
  const { id: _id, text: _t, source: _s, chip: _c, evidence: _e, dismissed: _d, applied: _a, note: _n, ...core } = h;
  return core as Core;
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
const fmtPct = (x: number) => `${round(x * 100, x * 100 < 10 ? 1 : 0)}%`;

// ---------- resolveHints ----------

const PRECEDENCE: Record<HintEntry["source"], number> = { chip: 0, notes: 1, claude: 2, data: 3 };

/** Hints of these kinds can only hold one value (per column, where they have one); the higher precedence wins. */
function slot(h: HintEntry): string | null {
  switch (h.kind) {
    case "rowMeaning":
    case "trend":
    case "seasonality":
    case "asOf":
    case "window":
    case "recency":
      return h.kind;
    case "correlate":
    case "independent":
      return `dependence:${(h.kind === "correlate" ? h.group ?? (h.columns ?? []).join(",") : (h.columns ?? []).join(",")) || "*"}`;
    case "bias":
    case "drift":
      return `${h.kind}:${h.column ?? "*"}`;
    case "meaning":
      return `meaning:${h.value === "missing-is-zero" ? "missing" : h.value === "flow" || h.value === "stock" ? "flowstock" : "bounds"}:${h.column ?? "*"}`;
    default:
      return null;
  }
}

/**
 * Validate hints against the data (robust-modeling.md §11 rule 2). Returns new entries (never mutates):
 *  - column names are matched case-insensitively and rewritten to the data's spelling;
 *  - a missing column, a period with no rows, or a hint that needs a date column when there is none →
 *    `applied: false` + a plain-words `note`;
 *  - exact duplicates and conflicting hints for the same setting: the higher-precedence source wins
 *    (chip > notes > claude > data), the other gets `applied: false` + `note`;
 *  - dismissed entries pass through unchanged.
 */
export function resolveHints(hints: HintEntry[], dataset: Dataset, profiles: ColumnProfile[]): HintEntry[] {
  const byLower = new Map(dataset.columns.map((c) => [c.toLowerCase(), c]));
  for (const p of profiles) byLower.set(p.name.toLowerCase(), p.name);
  const prof = new Map(profiles.map((p) => [p.name, p]));
  const time = timeColumnOf(profiles);
  const fix = (c: string | undefined): string | undefined => (c === undefined ? undefined : byLower.get(c.trim().toLowerCase()));
  const isNumeric = (c: string) => {
    const p = prof.get(c);
    if (p) return !!p.numeric;
    return dataset.rows.some((r) => typeof r[c] === "number");
  };
  const noCol = (c: string) => `We couldn't find a column called "${c}".`;

  const checked = hints.map((h0): HintEntry => {
    if (h0.dismissed) return h0;
    const h = { ...h0 } as HintEntry & Record<string, unknown>;
    delete h.applied;
    delete h.note;
    const fail = (note: string): HintEntry => ({ ...h, applied: false, note }) as HintEntry;

    // column fields
    if ("column" in h && typeof h.column === "string") {
      const c = fix(h.column);
      if (!c) return fail(noCol(h.column));
      h.column = c;
      if (["adjust", "drift", "level", "bounds", "bias"].includes(h.kind) && !isNumeric(c)) return fail(`${c} isn't a column of numbers.`);
    }
    if (h.kind === "correlate" || h.kind === "independent") {
      if (h.columns) {
        const fixed = h.columns.map(fix);
        const bad = h.columns.find((_, i) => !fixed[i]);
        if (bad !== undefined) return fail(noCol(bad));
        h.columns = fixed as string[];
      }
    }
    if (h.kind === "correlate" && h.group !== undefined) {
      const c = fix(h.group);
      if (!c) return fail(`We couldn't find a column called "${h.group}" to group the rows by.`);
      h.group = c;
      const values = new Set(dataset.rows.map((r) => r[c]).filter((v) => v !== null && v !== ""));
      if (values.size < 2 || values.size >= dataset.rows.length) return fail(`${c} can't group the rows: it's the same in every row, or different in every row.`);
    }
    if (h.kind === "exclude" || h.kind === "adjust") {
      const wc = h.where.column ? fix(h.where.column) : time?.name;
      if (!wc) return fail(`There's no date column, so we can't find ${formatPeriod(String(h.where.value))}.`);
      h.where = { ...h.where, column: wc };
      if (!dataset.rows.some((r) => matchesCond(r, h.where))) {
        const v = Array.isArray(h.where.value) ? h.where.value.join("–") : String(h.where.value);
        return fail(`No rows in ${wc} fall in ${formatPeriod(v)}.`);
      }
    }

    // kinds that need a time axis
    if ((h.kind === "trend" || h.kind === "seasonality" || h.kind === "drift" || h.kind === "level") && !time) {
      return fail("There's no date column, so we can't look at change over time.");
    }
    if (h.kind === "window" && !time) return fail("There's no date column, so we can't count only some dates.");
    if (h.kind === "window" && !/^\d{4}-\d{2}(-\d{2})?$/.test(h.end)) return fail(`We couldn't read "${h.end}" as a date.`);
    if (h.kind === "asOf" && !/^\d{4}-\d{2}-\d{2}$/.test(h.date)) return fail(`We couldn't read "${h.date}" as a date.`);
    if (h.kind === "meaning" && (h.value === "absolute" || h.value === "p5-p95" || h.value === "p10-p90")) {
      const three = profiles.some((p) => p.roles.includes("low")) && profiles.some((p) => p.roles.includes("high"));
      if (!three) return fail("This needs low and high estimate columns, and we didn't find any.");
    }
    if (h.kind === "recency") return fail("We can't give recent data more weight yet, so every row counts the same.");
    if (h.kind === "bias" && !(h.factor > 0)) return fail("The adjustment must be above zero.");
    return { ...h, applied: true } as HintEntry;
  });

  // duplicates and conflicts: walk in precedence order; the first live entry per slot wins
  const order = checked.map((h, i) => ({ h, i })).sort((a, b) => PRECEDENCE[a.h.source] - PRECEDENCE[b.h.source] || a.i - b.i);
  const taken = new Map<string, HintEntry>();
  const seen = new Map<string, HintEntry>();
  const result = [...checked];
  for (const { h, i } of order) {
    if (h.dismissed || h.applied === false) continue;
    const sig = JSON.stringify(stripMeta(h));
    const dup = seen.get(sig);
    if (dup) {
      result[i] = { ...h, applied: false, note: `Already covered by "${dup.text}".` };
      continue;
    }
    seen.set(sig, h);
    const k = slot(h);
    if (k === null) continue;
    const winner = taken.get(k);
    if (winner) {
      result[i] = { ...h, applied: false, note: `We're using "${winner.text}" instead.` };
      continue;
    }
    taken.set(k, h);
  }
  return result;
}
