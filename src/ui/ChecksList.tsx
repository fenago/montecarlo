import { useEffect, useRef, useState } from "react";
import type { CriticFinding } from "../engine/types";
import { Button, Icon } from "./components";

/** "Checks" (copy.md §5.3, data-context.md §4.2, a11y A57). Accept is never disabled by anything here. */

export interface ChecksListProps {
  findings: CriticFinding[]; // active (not dismissed)
  dismissed: CriticFinding[];
  passed: number;
  onApply: (key: string, fixIndex: number) => void;
  onDismiss: (key: string) => void;
  onRestore: (key: string) => void;
  maxVisible?: number;
  heading?: string;
}

export function ChecksList({ findings, dismissed, passed, onApply, onDismiss, onRestore, maxVisible = 5, heading = "Checks" }: ChecksListProps) {
  const [all, setAll] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const itemRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const pending = useRef<number | null>(null);

  const visible = all ? findings : findings.slice(0, maxVisible);

  // A57: after a fix or dismiss, focus the next check, else the heading.
  useEffect(() => {
    const at = pending.current;
    if (at === null) return;
    pending.current = null;
    const next = findings[Math.min(at, findings.length - 1)];
    const el = next ? itemRefs.current[next.key] : null;
    (el ?? headingRef.current)?.focus();
  }, [findings.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = (i: number, fn: () => void) => {
    pending.current = i;
    fn();
  };

  if (findings.length === 0 && dismissed.length === 0 && passed === 0) return null;

  return (
    <section className="card card--glass checks" aria-labelledby="checks-h">
      <h3 className="card__title" id="checks-h" tabIndex={-1} ref={headingRef}>{heading}</h3>
      {findings.length > 0 ? (
        <ul className="checks__list">
          {visible.map((f, i) => (
            <li key={f.key} className="checks__item" tabIndex={-1} ref={(el) => { itemRefs.current[f.key] = el; }}>
              <div className="checks__body">
                <span className={`badge badge--${f.severity === "fix" ? "warning" : "info"}`}>
                  <Icon name={f.severity === "fix" ? "alert" : "info"} />
                  {f.severity === "fix" ? "Worth fixing" : "Good to know"}
                </span>
                <p className="checks__msg">{f.message}</p>
                {f.fixes && f.fixes.length > 0 && (
                  <div className="row row--sm row--wrap">
                    {f.fixes.slice(0, 2).map((fx, j) => (
                      <Button key={j} variant={j === 0 ? "secondary" : "quiet"} size="sm" onClick={() => act(i, () => onApply(f.key, j))}>
                        {fx.label}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Dismiss this check: ${f.message}`} onClick={() => act(i, () => onDismiss(f.key))}>
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-secondary" role="status">Nothing needs attention.</p>
      )}
      {findings.length > maxVisible && (
        <div>
          <Button variant="quiet" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show ${findings.length - maxVisible} more`}
          </Button>
        </div>
      )}
      {(passed > 0 || dismissed.length > 0) && (
        <details className="disclosure">
          <summary className="disclosure__summary">
            {passed > 0 && `${passed} checks passed`}
            {passed > 0 && dismissed.length > 0 && " · "}
            {dismissed.length > 0 && `Dismissed checks (${dismissed.length})`}
          </summary>
          <div className="disclosure__body">
            {dismissed.length > 0 && (
              <ul className="checks__list">
                {dismissed.map((f) => (
                  <li key={f.key} className="checks__item checks__item--quiet">
                    <p className="checks__msg">{f.message}</p>
                    <Button variant="quiet" size="sm" onClick={() => onRestore(f.key)}>
                      Bring back
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      )}
    </section>
  );
}
