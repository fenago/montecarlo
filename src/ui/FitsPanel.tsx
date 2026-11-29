import type { Distribution, FitReport, FitVerdict } from "../engine/types";
import { DIST_LABELS } from "./dist";
import { Button } from "./components";

/** "How we fit each input" (copy.md §5.4, data-context.md §4.3, a11y A58: sparklines are decorative). */

const EXTRA: Record<string, string> = {
  gamma: "Skewed, never negative (Gamma)",
  studentT: "Bell curve with heavy tails (Student-t)",
};
export function shapeLabel(d: Distribution): string {
  if (d.type === "empirical" && d.smooth) return "Replay your history, smoothed (Historical)";
  return EXTRA[d.type] ?? DIST_LABELS[d.type as keyof typeof DIST_LABELS] ?? d.type;
}
const WORD: Record<FitVerdict, string> = { good: "Good fit", fair: "Fair fit", poor: "Rough fit", untested: "Not tested" };

/** 120×32 sparkline: bars = data histogram; the fitted line is drawn when `curve` is given. */
export function Sparkline({ hist }: { hist: { edges: number[]; counts: number[] } }) {
  const W = 120;
  const H = 32;
  const max = Math.max(1, ...hist.counts);
  const bw = W / hist.counts.length;
  return (
    <svg className="spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
      {hist.counts.map((c, i) => {
        const h = (c / max) * (H - 2);
        return <rect key={i} className="spark__bar" x={i * bw + 0.5} y={H - h} width={Math.max(1, bw - 1)} height={h} rx={1} />;
      })}
    </svg>
  );
}

export interface FitsPanelProps {
  fits: FitReport[];
  onUseShape?: (fitId: string, dist: Distribution) => void;
  /** Only inputs that have a distribution in the spec can switch shape (not the per-role fits of a rows model). */
  canUse?: (fitId: string) => boolean;
}

export function FitsPanel({ fits, onUseShape, canUse }: FitsPanelProps) {
  const rough = fits.filter((f) => f.gof.verdict === "poor").length;
  const summary = rough === 0 ? `${fits.length} ${fits.length === 1 ? "input" : "inputs"} · all fit well` : `${fits.length} ${fits.length === 1 ? "input" : "inputs"} · ${rough} fit only roughly`;
  return (
    <details className="disclosure fits">
      <summary className="disclosure__summary">
        How we fit each input<span className="prep__summary"> — {summary}</span>
      </summary>
      <div className="disclosure__body">
        <ul className="fits__list">
          {fits.map((f) => (
            <li key={f.id} className="fits__item">
              <div className="fits__main">
                <p className="fits__label">
                  <strong>{f.label}</strong> {f.column && <code className="code-chip">{f.column}</code>}
                </p>
                <p>
                  {f.dist && <span>{shapeLabel(f.dist)} · </span>}
                  <strong>{WORD[f.gof.verdict]}</strong>
                </p>
                <p className="text-secondary">{f.chosenBecause}</p>
                {f.warnings.map((w, i) => (
                  <p key={i} className="field__hint">{w}</p>
                ))}
                {f.alternatives.length > 0 && onUseShape && (canUse?.(f.id) ?? true) && (
                  <details className="disclosure">
                    <summary className="disclosure__summary">Also considered</summary>
                    <ul className="fits__alts">
                      {f.alternatives.slice(0, 2).map((a, i) => (
                        <li key={i} className="row row--sm row--wrap">
                          <span>{shapeLabel(a.dist)} · {WORD[a.verdict]}</span>
                          <Button variant="quiet" size="sm" aria-label={`Use this shape for ${f.label}: ${shapeLabel(a.dist)}`} onClick={() => onUseShape(f.id, a.dist)}>
                            Use this shape
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
              {f.histogram && <Sparkline hist={f.histogram} />}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
