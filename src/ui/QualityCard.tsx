import { useEffect, useRef, useState } from "react";
import type { ValidationReport } from "../engine/types";
import { Icon } from "./components";
import { splitStats } from "./format";

/** "Model quality" card (copy.md §5.1–5.2, data-context.md §4.1, a11y A56). Never blocks Accept. */

const LABEL = { A: "Solid", B: "Usable — check the notes below", C: "Rough guide — read the checks before you rely on it" } as const;
const TONE = { A: "success", B: "warning", C: "danger" } as const;

export function validationLine(v: ValidationReport): string | null {
  const h = v.holdout;
  if (!h) return v.holdoutSkipped ?? null;
  const per = `${h.periodLabel}s`;
  const lead = `Tested on your last ${h.hVal} ${per}: the likely range (8 in 10)`;
  // One verdict for the sentence and the reasons: the reasons call coverage under 70% "fewer than expected".
  const verdict = h.verdict === "asExpected" && h.coverage80 < 0.7 ? "slightlyNarrow" : h.verdict;
  if (verdict === "tooNarrow") return `${lead} caught only ${h.hits80} of ${h.hVal} actual values. The real range is probably wider.`;
  if (verdict === "slightlyNarrow") return `${lead} caught ${h.hits80} of ${h.hVal} actual values, a bit fewer than hoped. The real range may be wider.`;
  if (verdict === "tooWide") return `${lead} caught all ${h.hVal}, and was much wider than needed. The real range is probably narrower.`;
  return `${lead} caught ${h.hits80} of ${h.hVal} actual values. That's about what we'd expect.`;
}

export function QualityCard({ report, pending, failed }: { report?: ValidationReport; pending?: boolean; failed?: boolean }) {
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
  const stats = splitStats(shown.map((r) => r.text));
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
              <span>{stats.plain[i]}</span>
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
          {stats.details.length > 0 && <p className="text-secondary">The numbers behind these notes: {stats.details.join("; ")}.</p>}
          {report?.holdout && (
            <p className="text-secondary">We built the model without your last {report.holdout.hVal} {report.holdout.periodLabel}s, then checked how often the real values landed inside its likely range.</p>
          )}
        </div>
      </details>
      <span className="visually-hidden" role="status" aria-live="polite">{announce}</span>
    </section>
  );
}
