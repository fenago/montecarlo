/** Date parsing and grain detection for profile.ts / prepare.ts. Pure; no React, no DOM. */
import type { Granularity } from "../engine/types";

export interface DateParts {
  y: number;
  m: number;
  d: number;
  /** Precision the text carried ("2024-03" is month; "2024-Q1" is quarter). */
  grain: "day" | "week" | "month" | "quarter";
}

const MON: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};
const yr = (s: string) => (s.length === 2 ? 2000 + +s : +s);

export function parseDateParts(v: unknown): DateParts | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?(?:[ T].*)?$/.exec(s))) {
    const mo = +m[2];
    const d = m[3] ? +m[3] : 1;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return { y: +m[1], m: mo, d, grain: m[3] ? "day" : "month" };
  }
  if ((m = /^(\d{4})[- ]?Q([1-4])$/i.exec(s)) || (m = /^Q([1-4])[ -]?(\d{4})$/i.exec(s))) {
    const first = /^\d/.test(s);
    const y = first ? +m[1] : +m[2];
    const q = first ? +m[2] : +m[1];
    return { y, m: (q - 1) * 3 + 1, d: 1, grain: "quarter" };
  }
  if ((m = /^(\d{4})[- ]?W(\d{1,2})$/i.exec(s))) {
    const jan4 = Date.UTC(+m[1], 0, 4);
    const dow = (new Date(jan4).getUTCDay() + 6) % 7;
    const monday = jan4 - dow * 86400000 + (+m[2] - 1) * 7 * 86400000;
    const dt = new Date(monday);
    return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), grain: "week" };
  }
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s))) {
    let a = +m[1];
    let b = +m[2];
    if (a > 12) [a, b] = [b, a]; // D/M/Y
    if (a < 1 || a > 12 || b < 1 || b > 31) return null;
    return { y: yr(m[3]), m: a, d: b, grain: "day" };
  }
  if ((m = /^([a-z]+)\.?[ -]?(?:(\d{1,2}),? )?(\d{2,4})$/i.exec(s)) && MON[m[1].toLowerCase()]) {
    return { y: yr(m[3]), m: MON[m[1].toLowerCase()], d: m[2] ? +m[2] : 1, grain: m[2] ? "day" : "month" };
  }
  if ((m = /^(\d{1,2})[ -]([a-z]+)\.?[ -](\d{2,4})$/i.exec(s)) && MON[m[2].toLowerCase()]) {
    return { y: yr(m[3]), m: MON[m[2].toLowerCase()], d: +m[1], grain: "day" };
  }
  return null;
}

export const dateOrdinal = (p: DateParts): number => Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86400000);
const pad = (n: number) => String(n).padStart(2, "0");
export const isoKey = (p: DateParts): string => `${p.y}-${pad(p.m)}-${pad(p.d)}`;

/** Grain and regularity of a set of day ordinals (any order; duplicates make it irregular). */
export function detectGrain(ordinals: number[]): { granularity: Granularity; regular: boolean } {
  const s = [...ordinals].sort((a, b) => a - b);
  if (s.length < 3) return { granularity: "irregular", regular: false };
  const diffs: number[] = [];
  for (let i = 1; i < s.length; i++) diffs.push(s[i] - s[i - 1]);
  const md = [...diffs].sort((a, b) => a - b)[Math.floor(diffs.length / 2)];
  const all = (lo: number, hi: number) => diffs.every((d) => d >= lo && d <= hi);
  if (md >= 1 && md <= 1.5) return { granularity: "day", regular: all(1, 1) };
  if (md >= 6 && md <= 8) return { granularity: "week", regular: all(7, 7) };
  if (md >= 27 && md <= 32) return { granularity: "month", regular: all(28, 31) };
  if (md >= 87 && md <= 93) return { granularity: "quarter", regular: all(89, 92) };
  if (md >= 360 && md <= 370) return { granularity: "year", regular: all(365, 366) };
  return { granularity: "irregular", regular: false };
}

/** Sortable ISO prefix of a date-like cell ("2026", "2026-10", "2026-10-01"), or null when unparseable. */
export function dateKeyOf(v: unknown): string | null {
  if (typeof v === "number" && Number.isInteger(v) && v >= 1000 && v <= 9999) return String(v);
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (/^\d{4}$/.test(s)) return s;
  const p = parseDateParts(s);
  if (!p) return null;
  return p.grain === "day" ? isoKey(p) : isoKey(p).slice(0, 7);
}

/**
 * Is a date-like cell inside [start, end] (both inclusive, start optional)? Each bound is compared at the
 * coarser of the two precisions ("2026-10" vs start "2026-10-01" is inside). Unparseable or missing cells are outside.
 */
export function inWindow(cell: unknown, window: { start?: string; end: string }): boolean {
  const k = dateKeyOf(cell);
  if (!k) return false;
  const le = (x: string, y: string) => {
    const n = Math.min(x.length, y.length);
    return x.slice(0, n) <= y.slice(0, n);
  };
  const end = dateKeyOf(window.end) ?? window.end;
  const start = window.start === undefined ? undefined : dateKeyOf(window.start) ?? window.start;
  return le(k, end) && (start === undefined || le(start, k));
}
