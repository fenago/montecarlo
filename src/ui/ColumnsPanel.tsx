import { useState } from "react";
import type { ColumnProfile, ColumnSetting, ColumnType, RoleHint, Unit } from "../engine/types";
import { Button, Icon, Switch } from "./components";

/** Presentational "Your columns" table/cards (copy.md §3.1, data-context.md §3.2, a11y A53/A54). */

export type RoleChoice = RoleHint | "ignore";
export type ColumnFix = "fillMedian" | "dropRows" | "cap" | "exclude" | "keep" | "plainNumbers" | "dontUse" | "showValues";

const ROLE_LABEL: Record<RoleChoice, string> = {
  amount: "Amount (money or value)",
  probability: "Chance it happens (0–1 or %)",
  low: "Low estimate",
  mode: "Likely estimate",
  high: "High estimate",
  period: "Date or period",
  quantity: "Count or quantity",
  duration: "Time it takes",
  label: "Name of each row",
  group: "Group (rows in a group move together)",
  outcome: "Won or lost (history)",
  actual: "Actual value (what really happened)",
  ignore: "Don't use this column",
};
const ROLE_ORDER: RoleChoice[] = ["amount", "probability", "low", "mode", "high", "period", "quantity", "duration", "label", "group", "outcome", "actual", "ignore"];
const ROLE_SHORT: Partial<Record<RoleChoice, string>> = { amount: "Amount (money)", probability: "Chance (0–1)", period: "Date", ignore: "Not used" };

const NUMERIC: ColumnType[] = ["number", "currency", "percent", "probability"];
const ROLE_NEEDS: Partial<Record<RoleChoice, { types: ColumnType[]; kind: string }>> = {
  amount: { types: NUMERIC, kind: "numbers" },
  probability: { types: ["probability", "percent", "number"], kind: "chances" },
  low: { types: NUMERIC, kind: "numbers" },
  mode: { types: NUMERIC, kind: "numbers" },
  high: { types: NUMERIC, kind: "numbers" },
  quantity: { types: NUMERIC, kind: "numbers" },
  duration: { types: NUMERIC, kind: "numbers" },
  actual: { types: NUMERIC, kind: "numbers" },
  period: { types: ["date", "text", "id", "number"], kind: "dates" },
  group: { types: ["category", "text", "id"], kind: "categories" },
};
export function roleAllowed(type: ColumnType, role: RoleChoice): boolean {
  const need = ROLE_NEEDS[role];
  return !need || need.types.includes(type);
}

const TYPE_LABEL: Record<ColumnType, string> = {
  currency: "Amount (money)",
  number: "Number",
  percent: "Percent",
  probability: "Chance (0–1)",
  date: "Date",
  category: "Category",
  text: "Text",
  id: "ID (row name)",
};

const UNITS: { value: Unit; label: (sym: string) => string }[] = [
  { value: "currency", label: (s) => `Currency (${s})` },
  { value: "percent", label: () => "Percent" },
  { value: "days", label: () => "Days" },
  { value: "units", label: () => "Units" },
  { value: "number", label: () => "Number" },
];

export interface ColumnFlag {
  key: "missing" | "outliers" | "mixed" | "percentScale" | "constant";
  text: string;
  fixes: { fix: ColumnFix; label: string }[];
}

/** Derives the badges of data-context.md §3.2.2 from a v2 profile. */
export function flagsFor(p: ColumnProfile, rows: number): ColumnFlag[] {
  const out: ColumnFlag[] = [];
  if (p.missing > 0) {
    const pct = rows > 0 ? `${Math.round((p.missing / rows) * 100)}%` : "";
    out.push({ key: "missing", text: `${p.missing} blank (${pct})`, fixes: [{ fix: "fillMedian", label: "Fill with typical value" }, { fix: "dropRows", label: "Remove those rows" }] });
  }
  if ((p.robustOutliers ?? 0) > 0) {
    out.push({ key: "outliers", text: `${p.robustOutliers} unusual value${p.robustOutliers === 1 ? "" : "s"}`, fixes: [{ fix: "cap", label: p.robustOutliers === 1 ? "Cap it" : "Cap them" }, { fix: "exclude", label: p.robustOutliers === 1 ? "Leave it out" : "Leave them out" }, { fix: "keep", label: "Keep" }] });
  }
  if ((p.nonNumeric ?? 0) > 0) {
    out.push({ key: "mixed", text: `${p.nonNumeric} values aren't numbers`, fixes: [{ fix: "showValues", label: "Show them" }] });
  }
  if (p.scaleMix && p.scaleMix.percents > 0 && p.scaleMix.fractions === 0) {
    out.push({ key: "percentScale", text: "Read as percent", fixes: [{ fix: "plainNumbers", label: "They're plain numbers" }] });
  }
  if (p.distinct === 1 && p.count > 1) {
    out.push({ key: "constant", text: "Same value in every row", fixes: [{ fix: "dontUse", label: "Don't use" }] });
  }
  return out;
}

export function DataHealth({ flagCount, fixesApplied, duplicates, onFixAll, showingOriginal, onToggleOriginal }: {
  flagCount: number;
  fixesApplied?: number;
  duplicates?: number;
  onFixAll?: () => void;
  showingOriginal?: boolean;
  onToggleOriginal?: (v: boolean) => void;
}) {
  const n = flagCount + (duplicates ? 1 : 0);
  if (fixesApplied && fixesApplied > 0) {
    return (
      <p className="health" role="status">
        <Icon name="check" />
        <span>{fixesApplied} fixes applied to a working copy. Your file is unchanged.</span>
        {onToggleOriginal && (
          <Button variant="quiet" size="sm" aria-pressed={!!showingOriginal} onClick={() => onToggleOriginal(!showingOriginal)}>
            Show original values
          </Button>
        )}
      </p>
    );
  }
  if (n === 0) {
    return (
      <p className="health">
        <Icon name="check" />
        <span>Looks clean — no blanks, unusual values or duplicates.</span>
      </p>
    );
  }
  return (
    <p className="health">
      <Icon name="info" />
      <span>{n} {n === 1 ? "thing" : "things"} to check below. The defaults already handle them.</span>
      {onFixAll && (
        <Button variant="quiet" size="sm" onClick={onFixAll}>
          Fix all with recommended settings
        </Button>
      )}
    </p>
  );
}

export interface ColumnsPanelProps {
  profiles: ColumnProfile[];
  settings: ColumnSetting[];
  rows: number;
  onChange: (name: string, patch: Partial<ColumnSetting>) => void;
  onFix: (name: string, fix: ColumnFix) => void;
  /** Result lines shown in place after a fix, by column name ("Filled 3 blanks with 18,400"). */
  fixNotes?: Record<string, string>;
  onUndoFix?: (name: string) => void;
  /** Columns whose flags have been dealt with: the flag badges give way to the result line. */
  settled?: Set<string>;
  maxVisible?: number;
}

function fmtSample(v: unknown): string {
  return v === null || v === undefined ? "" : String(v);
}

export function ColumnsPanel({ profiles, settings, rows, onChange, onFix, fixNotes, onUndoFix, settled, maxVisible = 8 }: ColumnsPanelProps) {
  const [all, setAll] = useState(false);
  const byName = new Map(settings.map((s) => [s.name, s]));
  const ordered = [...profiles].sort((a, b) => rank(a) - rank(b));
  const visible = all ? ordered : ordered.slice(0, maxVisible);
  const hidden = ordered.length - visible.length;

  return (
    <div className="stack stack--sm columns-panel">
      <div>
        <h3 className="card__title" id="columns-h">Your columns</h3>
        <p className="text-secondary">We guessed how to use each one. Change anything that's wrong.</p>
      </div>
      <div className="table-wrap columns-wrap">
        <table className="table columns-table" aria-labelledby="columns-h">
          <caption className="visually-hidden">Your columns</caption>
          <thead>
            <tr>
              <th scope="col">Column</th>
              <th scope="col">What it looks like</th>
              <th scope="col">Use as</th>
              <th scope="col">Unit</th>
              <th scope="col">Use</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((p) => {
              const s = byName.get(p.name) ?? { name: p.name, include: true };
              const role: RoleChoice = !s.include ? "ignore" : s.role ?? p.roles[0] ?? ("" as RoleChoice);
              const unit: Unit = s.unit ?? p.unit ?? defaultUnit(p.type);
              const sym = s.currencySymbol ?? "$";
              const flags = settled?.has(p.name) || !s.include ? [] : flagsFor(p, rows);
              const note = fixNotes?.[p.name];
              return (
                <tr key={p.name} className={s.include ? "" : "columns-row--off"}>
                  <th scope="row" data-label="Column">
                    <code className="code-chip">{p.name}</code>
                  </th>
                  <td data-label="What it looks like">
                    <strong>{ROLE_SHORT[role as RoleChoice] ?? TYPE_LABEL[p.type]}</strong>
                    <span className="table__type">{p.sample.slice(0, 3).map(fmtSample).filter(Boolean).join(", ")}</span>
                    {flags.length > 0 && (
                      <ul className="flags" aria-label={`Things to check in ${p.name}`}>
                        {flags.map((f) => (
                          <li key={f.key} className="flag">
                            <span className="badge badge--info">
                              <Icon name="info" />
                              {f.text}
                            </span>
                            {f.fixes.map((x, i) => (
                              <Button key={x.fix} variant={i === 0 ? "secondary" : "quiet"} size="sm" aria-label={`${x.label}: ${p.name}`} onClick={() => onFix(p.name, x.fix)}>
                                {x.label}
                              </Button>
                            ))}
                          </li>
                        ))}
                      </ul>
                    )}
                    {note && (
                      <p className="flag__done" role="status">
                        {note}{" "}
                        {onUndoFix && (
                          <Button variant="quiet" size="sm" aria-label={`Undo fix for ${p.name}`} onClick={() => onUndoFix(p.name)}>
                            Undo
                          </Button>
                        )}
                      </p>
                    )}
                  </td>
                  <td data-label="Use as">
                    <select
                      className="input input--select"
                      aria-label={`How to use ${p.name}`}
                      value={role}
                      onChange={(e) => {
                        const v = e.target.value as RoleChoice;
                        onChange(p.name, v === "ignore" ? { include: false, role: undefined } : { include: true, role: v });
                      }}
                    >
                      {role === ("" as RoleChoice) && <option value="">No role</option>}
                      {ROLE_ORDER.map((r) => {
                        const ok = roleAllowed(p.type, r);
                        return (
                          <option key={r} value={r} disabled={!ok}>
                            {ROLE_LABEL[r]}
                            {ok ? "" : ` — not available, ${p.name} doesn't contain ${ROLE_NEEDS[r]?.kind}`}
                          </option>
                        );
                      })}
                    </select>
                  </td>
                  <td data-label="Unit">
                    <select className="input input--select" aria-label={`Unit for ${p.name}`} value={unit} onChange={(e) => onChange(p.name, { unit: e.target.value as Unit })}>
                      {UNITS.map((u) => (
                        <option key={u.value} value={u.value}>
                          {u.label(sym)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td data-label="Use">
                    <Switch checked={s.include} onChange={(v) => onChange(p.name, { include: v })} label={`Use ${p.name} in the model`} hideLabel />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {ordered.length > maxVisible && (
        <div>
          <Button variant="quiet" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer columns" : `Show all ${ordered.length} columns`}
          </Button>
          {!all && hidden > 0 && <span className="visually-hidden">{hidden} more columns hidden</span>}
        </div>
      )}
    </div>
  );
}

function rank(p: ColumnProfile): number {
  if (NUMERIC.includes(p.type) || p.type === "date") return 0;
  if (p.type === "category") return 1;
  return 2;
}
function defaultUnit(t: ColumnType): Unit {
  return t === "currency" ? "currency" : t === "percent" || t === "probability" ? "percent" : "number";
}
