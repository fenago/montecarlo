import { useEffect, useRef, useState } from "react";
import type { ValidationReport } from "../engine/types";
import { Icon } from "./components";
import { holdoutVerdict } from "../engine/uiHelpers";

/** "Model quality" card (copy.md §5.1–5.2, data-context.md §4.1, a11y A56). Never blocks Accept. */

const LABEL = { A: "Solid", B: "Usable — check the notes below", C: "Rough guide — read the checks before you rely on it" } as const;
const TONE = { A: "success", B: "warning", C: "danger" } as const;

export type QualityReport = ValidationReport & { details?: string[] };

export function validationLine(v: ValidationReport): string | null {
  const h = v.holdout;
  if (!h) return v.holdoutSkipped ?? null;
  return holdoutVerdict(h).line;
}

export function QualityCard({ report, pending, failed }: { report?: QualityReport; pending?: boolean; failed?: boolean }) {
  const grade = report?.grade;
  const [announce, setAnnounce] = useState("");
  const prev = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (grade && prev.current && prev.current !== grade) setAnnounce(`Model quality is now ${grade}: ${LABEL[grade]}`);
    prev.current = grade;
  }, [grade]);

  const showGrade = !pending && grade;
  const line = report ? validationLine(report) : null;
  const shown = report ? report.reasons.slice(0, 3) : [];
  const details = report?.details ?? [];
  return (
    <section className="card card--glass quality" aria-labelledby="quality-h">
      <div className="row row--between row--wrap">
        <h3 className="card__title" id="quality-h">Model quality</h3>
        {showGrade ? (
          <span className={`badge badge--${TONE[grade]} quality__grade`}>
            <span className="visually-hidden">Model quality </span>
            <span className="quality__letter">{grade}</span>
            <span className="visually-hidden">: </span>
            <span>{LABEL[grade]}</span>
          </span>
        ) : failed ? (
          <span className="badge badge--neutral">Not checked</span>
        ) : (
          <span className="badge badge--neutral" role="status">
            <span className="spinner" aria-hidden="true" /> Checking…
          </span>
        )}
      </div>
      {report && (
        <ul className="quality__reasons">
          {shown.map((r, i) => (
            <li key={i} className="quality__reason">
              <span className={r.ok ? "text-success" : "text-warning"} aria-hidden="true">
                <Icon name={r.ok ? "check" : "alert"} />
              </span>
              <span className="visually-hidden">{r.ok ? "Good: " : "Attention: "}</span>
              <span>{r.text}</span>
            </li>
          ))}
        </ul>
      )}
      {failed ? (
        <p className="text-secondary" role="status">We couldn't test this model on your history. You can still run it. Read the checks below and the assumptions on the next screen.</p>
      ) : pending ? (
        <p className="text-secondary" role="status">Testing on your recent history…</p>
      ) : (
        line && <p className="text-secondary quality__validation">{line}</p>
      )}
      <details className="disclosure">
        <summary className="disclosure__summary">How is this decided?</summary>
        <div className="disclosure__body">
          <p className="text-secondary">
            We grade the model on three things: how much history each input has, how well the shapes fit your data, and — for projections — how it did when we tested it on your recent past.
          </p>
          {details.length > 0 && <p className="text-secondary">The numbers behind these notes: {details.join("; ")}.</p>}
          {report?.holdout && (
            <p className="text-secondary">We built the model without your last {report.holdout.hVal} {report.holdout.periodLabel}s, then checked how often the real values landed inside its likely range.</p>
          )}
        </div>
      </details>
      <span className="visually-hidden" role="status" aria-live="polite">{announce}</span>
    </section>
  );
}
