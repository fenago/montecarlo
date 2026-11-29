const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * "2025-11-29" or "2025-11-29T14:03:00Z" → "Nov 29, 2025" (UTC calendar date, copy.md §8.3).
 * Date-only strings are read as UTC so the day never shifts with the viewer's time zone.
 * Anything unparseable is returned unchanged.
 */
export function formatAsOfDate(iso: string): string {
  const s = (iso ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) {
    const t = Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s);
    if (Number.isFinite(t)) {
      const d = new Date(t);
      return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
    }
    return `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}, ${m[1]}`;
  }
  return s;
}
