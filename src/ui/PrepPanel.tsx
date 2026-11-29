import { useId } from "react";
import type { Granularity, MissingRule, OutlierRule, PrepOptions, TimePrefs, Trend } from "../engine/types";
import { Button } from "./components";
import { RadioList } from "./RadioList";

/** "Data preparation" collapsed disclosure (copy.md §3.4, data-context.md §3.4, a11y A55). */

const MISSING_SHORT: Record<string, string> = { omit: "skipped", median: "filled", dropRows: "rows removed" };
type MissingChoice = "omit" | "median" | "dropRows";
export const missingChoice = (r: MissingRule): MissingChoice => (r === "impute-median" ? "median" : r === "drop-row" ? "dropRows" : "omit");
const toMissing = (c: string): MissingRule => (c === "median" ? "impute-median" : c === "dropRows" ? "drop-row" : "auto");

const OUTLIER_SHORT: Record<OutlierRule, string> = { keep: "kept", cap: "capped", exclude: "left out" };
const GRAN: { value: Exclude<Granularity, "irregular">; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
  { value: "year", label: "Year" },
];
const ADV: Record<string, string> = { day: "daily", week: "weekly", month: "monthly", quarter: "quarterly", year: "yearly" };
const TREND_LABEL: Record<"auto" | Trend, string> = { auto: "auto", none: "none", linear: "steady amount", loglinear: "steady percentage" };

export interface PrepDetected {
  granularity?: Exclude<Granularity, "irregular">;
  timeColumn?: string;
  trendNote?: string; // "We see growth of about 1.8% per month."
  seasonNote?: string;
  periodWord?: string; // "month"
  cycleWord?: string; // "year"
  timeUnreadable?: string; // column that could not be read as dates
}

export interface PrepPanelProps {
  prep: PrepOptions;
  time: TimePrefs;
  dateColumns: string[];
  /** Time / growth / seasonal rows render only when a time column exists or "each row is a period" is on. */
  showTime: boolean;
  detected?: PrepDetected;
  onPrep: (patch: Partial<PrepOptions>) => void;
  onTime: (patch: Partial<TimePrefs>) => void;
  onReset: () => void;
}

export function prepSummary(prep: PrepOptions, time: TimePrefs, showTime: boolean, d?: PrepDetected): string {
  let s = `Blanks: ${MISSING_SHORT[missingChoice(prep.missing)]} · Unusual values: ${OUTLIER_SHORT[prep.outliers]}`;
  if (showTime) {
    const col = time.timeColumn === undefined ? d?.timeColumn : time.timeColumn;
    const g = time.granularity === "auto" ? d?.granularity : time.granularity;
    if (col && g) s += ` · Time: ${ADV[g] ?? g} (from ${col})`;
    s += ` · Growth: ${TREND_LABEL[time.trend]} · Seasonal: ${time.seasonality}`;
  }
  return s;
}

export function PrepPanel(p: PrepPanelProps) {
  const id = useId();
  const summary = prepSummary(p.prep, p.time, p.showTime, p.detected);
  const d = p.detected ?? {};
  const timeVal = p.time.timeColumn === null ? "__none" : p.time.timeColumn ?? d.timeColumn ?? "__none";
  return (
    <details className="disclosure prep">
      <summary className="disclosure__summary">
        <span>
          Data preparation<span className="prep__summary"> — {summary}</span>
        </span>
      </summary>
      <div className="disclosure__body stack stack--md">
        <fieldset className="prep__group">
          <legend className="field__label">Blank cells</legend>
          <RadioList
            stacked
            label="Blank cells"
            describedBy={`${id}-miss`}
            value={missingChoice(p.prep.missing)}
            onChange={(v) => p.onPrep({ missing: toMissing(v) })}
            options={[
              { value: "omit", label: "Skip just the blank cells" },
              { value: "median", label: "Fill with the typical value" },
              { value: "dropRows", label: "Remove the whole row" },
            ]}
          />
          <span className="field__hint" id={`${id}-miss`}>Skipping uses every value you have. Removing whole rows keeps rows consistent across columns.</span>
        </fieldset>

        <fieldset className="prep__group">
          <legend className="field__label">Unusual values</legend>
          <RadioList
            stacked
            label="Unusual values"
            describedBy={`${id}-out`}
            value={p.prep.outliers}
            onChange={(v) => p.onPrep({ outliers: v as OutlierRule })}
            options={[
              { value: "keep", label: "Keep them" },
              { value: "cap", label: "Cap them at a sensible limit" },
              { value: "exclude", label: "Leave them out" },
            ]}
          />
          <span className="field__hint" id={`${id}-out`}>Capping keeps the row but pulls extreme values in. Leave them out only if they really won't happen again.</span>
        </fieldset>

        {p.showTime && (
          <>
            <div className="field">
              <label className="field__label" htmlFor={`${id}-time`}>Time column</label>
              <select
                id={`${id}-time`}
                className="input input--select"
                aria-describedby={`${id}-time-h`}
                value={timeVal}
                onChange={(e) => p.onTime({ timeColumn: e.target.value === "__none" ? null : e.target.value })}
              >
                {p.dateColumns.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
                <option value="__none">None — rows aren't in time order</option>
              </select>
              <span className="field__hint" id={`${id}-time-h`}>Tells us the order of your rows, so we can spot growth and seasons.</span>
              {d.timeUnreadable && (
                <span className="field__error" role="status">We couldn't read {d.timeUnreadable} as dates, so we'll use the row order instead.</span>
              )}
            </div>

            <div className="field">
              <label className="field__label" htmlFor={`${id}-gran`}>Each row covers</label>
              <select
                id={`${id}-gran`}
                className="input input--select"
                aria-describedby={`${id}-gran-h`}
                value={p.time.granularity}
                onChange={(e) => p.onTime({ granularity: e.target.value as TimePrefs["granularity"] })}
              >
                <option value="auto">Auto{d.granularity ? ` (${ADV[d.granularity][0].toUpperCase()}${ADV[d.granularity].slice(1)})` : ""}</option>
                {GRAN.map((g) => (
                  <option key={g.value} value={g.value}>{g.label}</option>
                ))}
              </select>
              <span className="field__hint" id={`${id}-gran-h`}>Detected from the gaps between your dates.</span>
            </div>

            <fieldset className="prep__group">
              <legend className="field__label">Values grow over time</legend>
              <RadioList
                stacked
                label="Values grow over time"
                describedBy={`${id}-trend`}
                value={p.time.trend}
                onChange={(v) => p.onTime({ trend: v as TimePrefs["trend"] })}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "none", label: "No growth" },
                  { value: "linear", label: "By a steady amount" },
                  { value: "loglinear", label: "By a steady percentage" },
                ]}
              />
              <span className="field__hint" id={`${id}-trend`}>
                Auto checks your history and only adds growth if it's clearly there.{d.trendNote ? ` ${d.trendNote}` : ""}
              </span>
            </fieldset>

            <fieldset className="prep__group">
              <legend className="field__label">Seasonal pattern</legend>
              <RadioList
                label="Seasonal pattern"
                describedBy={`${id}-season`}
                value={p.time.seasonality}
                onChange={(v) => p.onTime({ seasonality: v as TimePrefs["seasonality"] })}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "off", label: "Off" },
                  { value: "on", label: "On" },
                ]}
              />
              <span className="field__hint" id={`${id}-season`}>
                A pattern that repeats every {d.cycleWord ?? "year"}. We need at least two full cycles of history to spot one.{d.seasonNote ? ` ${d.seasonNote}` : ""}
              </span>
            </fieldset>
          </>
        )}

        <div>
          <Button variant="quiet" size="sm" onClick={p.onReset}>
            Reset preparation
          </Button>
        </div>
      </div>
    </details>
  );
}
