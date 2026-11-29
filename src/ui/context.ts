/**
 * Pure helpers for the Data-step context (notes, chips, hints, cleaning fixes). No React, no DOM. The reducer in
 * state.ts calls these so every change is one predictable transition.
 */
import { applyColumnSettings, defaultColumnSettings } from "../data/profile";
import { chipHint, chipSentence, interpretNotes, resolveHints } from "../engine/hints";
import { defaultPrep, defaultTimePrefs } from "../engine/migrate";
import type { ColumnPrepOverride, ColumnProfile, ContextChipId, DataContext, Dataset, HintEntry, PrepOptions, PrepReport } from "../engine/types";
import type { ColumnFix } from "./ColumnsPanel";
import { fmtValue, fullNumber } from "./format";

export const today = (): string => new Date().toISOString().slice(0, 10);

export function emptyContext(): DataContext {
  return { notes: "", hints: [], columns: [], prep: defaultPrep(), time: defaultTimePrefs() };
}

/** A fresh context for a newly loaded dataset: the user's notes are kept, everything tied to the old columns is reset. */
export function newContext(ds: Dataset, profiles: ColumnProfile[], notes = ""): DataContext {
  const base: DataContext = { ...emptyContext(), notes, columns: defaultColumnSettings(profiles), asOf: today() };
  return rederive(base, notes, ds, profiles);
}

const META = new Set(["id", "text", "source", "chip", "evidence", "dismissed", "applied", "note"]);
/** What a hint means, ignoring where it came from: two hints with the same key say the same thing. */
export function coreKey(h: HintEntry): string {
  return JSON.stringify(Object.fromEntries(Object.entries(h).filter(([k]) => !META.has(k)).sort(([a], [b]) => a.localeCompare(b))));
}

/** Profiles as the user has configured them (excluded columns removed, chosen roles first). */
export const effectiveProfiles = (profiles: ColumnProfile[], ctx: DataContext): ColumnProfile[] => applyColumnSettings(profiles, ctx.columns);

/**
 * Re-read the notes: chip, Claude and data hints stay; hints read from the notes are rebuilt (a line the user removed stays
 * removed while its sentence is unchanged); every hint is checked against the data (`applied` / `note`).
 */
export function rederive(ctx: DataContext, notes: string, ds: Dataset, profiles: ColumnProfile[]): DataContext {
  const eff = effectiveProfiles(profiles, ctx);
  const old = new Map(ctx.hints.map((h) => [h.id, h]));
  const keep = ctx.hints.filter((h) => h.source !== "notes");
  const taken = new Set(keep.filter((h) => !h.dismissed).map(coreKey));
  const fromNotes = interpretNotes(notes, eff, ctx.asOf ?? today())
    .filter((h) => !taken.has(coreKey(h)))
    .map((h) => (old.get(h.id)?.dismissed ? { ...h, dismissed: true } : h));
  return { ...ctx, notes, hints: resolveHints([...keep, ...fromNotes], ds, eff) };
}

/** Press or release a quick-pick chip: records (or drops) its hint and adds (or takes back) its sentence in the notes. */
export function toggleChip(
  ctx: DataContext,
  chipText: Record<string, string>,
  id: ContextChipId,
  on: boolean,
  value: string | undefined,
  ds: Dataset,
  profiles: ColumnProfile[],
): { ctx: DataContext; chipText: Record<string, string> } {
  const eff = effectiveProfiles(profiles, ctx);
  const without = ctx.hints.filter((h) => h.chip !== id);
  const texts = { ...chipText };
  let notes = ctx.notes;
  const prior = texts[id];
  // A sentence we added is taken back only if the user hasn't edited it (we never delete their words).
  if (prior && notes.includes(prior)) notes = notes.replace(`\n${prior}`, "").replace(prior, "").replace(/^\n+/, "");
  delete texts[id];
  if (!on) return { ctx: rederive({ ...ctx, hints: without }, notes, ds, profiles), chipText: texts };
  const sentence = chipSentence(id, value);
  notes = notes.trim() === "" ? sentence : `${notes.replace(/\s+$/, "")}\n${sentence}`;
  texts[id] = sentence;
  return { ctx: rederive({ ...ctx, hints: [...without, chipHint(id, value, eff)] }, notes, ds, profiles), chipText: texts };
}

export function removeHint(ctx: DataContext, id: string): DataContext {
  return { ...ctx, hints: ctx.hints.map((h) => (h.id === id ? { ...h, dismissed: true } : h)) };
}

/** Take back the Claude / resolved hints of a proposal into the context (never marks anything out of date). */
export function mergeHints(ctx: DataContext, incoming: HintEntry[] | undefined): DataContext {
  if (!incoming?.length) return ctx;
  const by = new Map(incoming.map((h) => [h.id, h]));
  const known = new Set(ctx.hints.map((h) => h.id));
  const hints = ctx.hints.map((h) => {
    const r = by.get(h.id);
    if (!r || h.dismissed) return h;
    const { applied, note, ...rest } = h;
    void applied;
    void note;
    return { ...rest, ...(r.applied !== undefined ? { applied: r.applied } : {}), ...(r.note ? { note: r.note } : {}) } as HintEntry;
  });
  for (const h of incoming) if (!known.has(h.id) && h.source === "claude") hints.push(h);
  return { ...ctx, hints };
}

// ---------- cleaning fixes (Your columns) ----------

const overrideOf = (p: PrepOptions, c: string): ColumnPrepOverride => p.columns?.[c] ?? {};
function withOverride(p: PrepOptions, c: string, o: ColumnPrepOverride | undefined): PrepOptions {
  const columns = { ...(p.columns ?? {}) };
  if (o && Object.keys(o).length) columns[c] = o;
  else delete columns[c];
  const next: PrepOptions = { ...p };
  if (Object.keys(columns).length) next.columns = columns;
  else delete next.columns;
  return next;
}

/** The setting each one-click fix writes. "Don't use" and "Show them" are not cleaning settings (see App / state). */
export function applyColumnFix(p: PrepOptions, column: string, fix: ColumnFix): PrepOptions {
  const o = overrideOf(p, column);
  switch (fix) {
    case "fillMedian":
      return withOverride(p, column, { ...o, missing: "impute-median" });
    case "dropRows":
      return withOverride(p, column, { ...o, missing: "drop-row" });
    case "cap":
      return withOverride(p, column, { ...o, outliers: "cap" });
    case "exclude":
      return withOverride(p, column, { ...o, outliers: "exclude" });
    case "keep":
      return withOverride(p, column, { ...o, outliers: "keep" });
    case "plainNumbers":
      return withOverride(p, column, { ...o, scale: "fraction" });
    default:
      return p;
  }
}

export function clearColumnFix(p: PrepOptions, column: string): PrepOptions {
  const { missing, outliers, scale, ...rest } = overrideOf(p, column);
  void missing;
  void outliers;
  void scale;
  return withOverride(p, column, rest);
}

/** How many cleaning fixes are in force (a "Keep" is a decision, not a fix). */
export function fixCount(p: PrepOptions): number {
  let n = p.duplicates === "drop" ? 1 : 0;
  for (const o of Object.values(p.columns ?? {})) n += (o.missing && o.missing !== "auto" ? 1 : 0) + (o.outliers && o.outliers !== "keep" ? 1 : 0) + (o.scale && o.scale !== "auto" ? 1 : 0);
  return n;
}

/** Columns that carry a cleaning decision (their flags give way to a result line with Undo). */
export function fixedColumns(p: PrepOptions): Set<string> {
  return new Set(Object.entries(p.columns ?? {}).filter(([, o]) => o.missing || o.outliers || o.scale).map(([c]) => c));
}

const plural = (n: number, one: string, many = `${one}s`) => `${fullNumber(n, 0)} ${n === 1 ? one : many}`;

/** The result line shown in place after a fix, read from the working copy ("Filled 3 blanks with 18,400."). */
export function fixNotes(p: PrepOptions, report: PrepReport, profiles: ColumnProfile[]): Record<string, string> {
  const out: Record<string, string> = {};
  const prof = new Map(profiles.map((c) => [c.name, c]));
  for (const [c, o] of Object.entries(p.columns ?? {})) {
    const parts: string[] = [];
    const unit = prof.get(c)?.type === "currency" ? "currency" : undefined;
    if (o.missing === "impute-median") {
      const ch = report.changed.filter((x) => x.column === c && x.reason.startsWith("imputed"));
      parts.push(ch.length ? `Filled ${plural(ch.length, "blank")} with ${fmtValue(ch[0].to, unit, true)}.` : "Blanks will be filled with the typical value.");
    } else if (o.missing === "drop-row") {
      const n = report.excluded.filter((x) => x.reason === "missing" && (x.column === c || x.column === undefined)).length;
      parts.push(`Removed ${plural(n, "row")}.`);
    }
    if (o.outliers === "cap") {
      const n = report.changed.filter((x) => x.column === c && x.reason === "capped").length;
      parts.push(`Capped ${plural(n, "value")}.`);
    } else if (o.outliers === "exclude") {
      const n = report.excluded.filter((x) => x.column === c && x.reason === "outlier").length;
      parts.push(`Left out ${plural(n, "unusual value")}.`);
    } else if (o.outliers === "keep") parts.push("Keeping the unusual values as they are.");
    if (o.scale === "fraction") parts.push("Reading these as plain numbers, not percents.");
    if (parts.length) out[c] = parts.join(" ");
  }
  return out;
}
