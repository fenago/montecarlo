import { useId } from "react";
import type { ParamUncertainty, TimePrefs } from "../engine/types";
import { Slider, Switch, Segmented } from "./components";
import { RadioList } from "./RadioList";

/** "How inputs behave" Controls group (copy.md §6.1a, data-context.md §5, a11y A55/A58). */

export type CorrMode = "auto" | "independent" | "linked";

export function strengthWord(v: number): "Slightly" | "Moderately" | "Strongly" {
  return v <= 0.3 ? "Slightly" : v <= 0.6 ? "Moderately" : "Strongly";
}
export const strengthSpoken = (v: number) => `${strengthWord(v).toLowerCase()} linked, ${Number(v.toFixed(2))}`;

export interface BehavePanelProps {
  /** Which knobs are relevant. */
  showCorr: boolean; // >= 2 inputs, or a rows model with a group column
  showGroup: boolean; // rows model and corr != independent
  showParamUnc: boolean;
  showTime: boolean;

  corrMode: CorrMode;
  strength: number;
  autoReadout?: string; // "Auto — moderately (Revenue and Expenses)"
  groupColumn: string | null;
  groupOptions: string[];
  rowNoun?: string;
  paramUnc: ParamUncertainty;
  smallestN?: number;
  trend: TimePrefs["trend"];
  trendReadout?: string; // "about 1.8% per month"
  seasonality: TimePrefs["seasonality"];

  onCorrMode: (m: CorrMode) => void;
  onStrength: (v: number) => void;
  onGroup: (c: string | null) => void;
  onParamUnc: (on: boolean) => void;
  onTrend: (t: TimePrefs["trend"]) => void;
  onSeasonality: (s: TimePrefs["seasonality"]) => void;
}

export function behaveSummary(p: BehavePanelProps): string {
  const parts: string[] = [];
  if (p.showCorr) parts.push(`Linked: ${p.corrMode === "auto" ? "auto" : p.corrMode === "independent" ? "independent" : strengthWord(p.strength).toLowerCase()}`);
  if (p.showParamUnc) parts.push(`Limited data: ${p.paramUnc === "off" ? "ignored" : "accounted for"}`);
  if (p.showTime) {
    parts.push(`Growth: ${p.trend === "auto" ? p.trendReadout ?? "auto" : p.trend === "none" ? "none" : p.trend === "linear" ? "steady amount" : "steady percentage"}`);
    parts.push(`Seasonal: ${p.seasonality}`);
  }
  return parts.join(" · ");
}

export function BehavePanel(p: BehavePanelProps) {
  const id = useId();
  const noun = p.rowNoun ?? "row";
  return (
    <details className="disclosure behave">
      <summary className="disclosure__summary">
        <span>
          How inputs behave<span className="prep__summary"> — {behaveSummary(p)}</span>
        </span>
      </summary>
      <div className="disclosure__body stack stack--md">
        {p.showCorr && (
          <div className="control">
            <span className="control__label" id={`${id}-corr`}>Inputs move together</span>
            <Segmented
              label="Inputs move together"
              value={p.corrMode}
              onChange={(v) => p.onCorrMode(v as CorrMode)}
              options={[
                { value: "auto", label: "Auto (from your data)" },
                { value: "independent", label: "Independent" },
                { value: "linked", label: "Linked" },
              ]}
            />
            <span className="control__hint">Linked inputs rise and fall together, which widens the range. Auto measures this from your history.</span>
            {p.corrMode === "auto" && p.autoReadout && <span className="control__hint" role="status">{p.autoReadout}</span>}
            {p.corrMode === "linked" && (
              <Slider
                id={`${id}-strength`}
                label="How strongly"
                min={0}
                max={0.95}
                step={0.05}
                value={p.strength}
                display={strengthWord(p.strength)}
                spoken={strengthSpoken(p.strength)}
                onChange={p.onStrength}
                help="Stronger links mean good and bad outcomes bunch together."
              />
            )}
          </div>
        )}

        {p.showGroup && (
          <div className="field">
            <label className="field__label" htmlFor={`${id}-group`}>Group that moves together</label>
            <select id={`${id}-group`} className="input input--select" aria-describedby={`${id}-group-h`} value={p.groupColumn ?? ""} onChange={(e) => p.onGroup(e.target.value || null)}>
              <option value="">None</option>
              {p.groupOptions.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <span className="field__hint" id={`${id}-group-h`}>
              {noun[0].toUpperCase()}{noun.slice(1)}s in the same group tend to win or lose together, like deals in one industry.
            </span>
          </div>
        )}

        {p.showParamUnc && (
          <div className="control">
            <Switch label="Account for limited data" checked={p.paramUnc !== "off"} onChange={p.onParamUnc} />
            <span className="control__hint">
              {p.smallestN !== undefined ? `With only ${p.smallestN} values, even the average is uncertain.` : "With few values, even the average is uncertain."} On widens the range to reflect that. Recommended under 30 values.
            </span>
          </div>
        )}

        {p.showTime && (
          <>
            <div className="control">
              <span className="control__label">Growth over time</span>
              <RadioList
                label="Growth over time"
                value={p.trend}
                onChange={(v) => p.onTrend(v as TimePrefs["trend"])}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "none", label: "None" },
                  { value: "linear", label: "Steady amount" },
                  { value: "loglinear", label: "Steady percentage" },
                ]}
              />
              <span className="control__hint">Same setting as in Data preparation.{p.trendReadout ? ` Found: ${p.trendReadout}.` : ""}</span>
            </div>
            <div className="control">
              <span className="control__label">Seasonal pattern</span>
              <RadioList
                label="Seasonal pattern"
                value={p.seasonality}
                onChange={(v) => p.onSeasonality(v as TimePrefs["seasonality"])}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "off", label: "Off" },
                  { value: "on", label: "On" },
                ]}
              />
              <span className="control__hint">Same setting as in Data preparation.</span>
            </div>
          </>
        )}
      </div>
    </details>
  );
}
