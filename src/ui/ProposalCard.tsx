import { Fragment } from "react";
import type { Dataset, Proposal } from "../engine/types";
import { Button, Pill } from "./components";
import { fmtValue, splitStats } from "./format";

const OUTDATED = {
  question: "You've edited your question since this was proposed.",
  data: "You've changed your data settings since this was proposed.",
  both: "You've edited your question and your data settings since this was proposed.",
} as const;

const CONF = {
  high: { tone: "success", text: "Strong fit" },
  medium: { tone: "warning", text: "Reasonable fit — worth a check" },
  low: { tone: "neutral", text: "Rough fit — see other options below" },
} as const;

function withColumns(text: string, columns: string[]) {
  const names = columns.filter((c) => c.length >= 3).sort((a, b) => b.length - a.length);
  if (names.length === 0) return text;
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}_])`, "gu");
  return text.split(re).map((part, i) => (names.includes(part) ? <b key={i}>{part}</b> : <Fragment key={i}>{part}</Fragment>));
}

export function ProposalCard({
  proposal,
  dataset,
  outdated,
  onAccept,
  onRephrase,
  onProposeAgain,
  onTry,
  headingId,
}: {
  proposal: Proposal;
  dataset: Dataset;
  outdated: "question" | "data" | "both" | null;
  onAccept: () => void;
  onRephrase: () => void;
  onProposeAgain: () => void;
  onTry: (alt: string) => void;
  headingId: string;
}) {
  const { spec } = proposal;
  const conf = CONF[proposal.confidence];
  const assumptionText = splitStats(spec.assumptions);
  const m = spec.model;
  const nInputs =
    m.kind === "variables"
      ? `${m.inputs.length}`
      : m.kind === "compound"
        ? "2 (daily demand and lead time)"
        : `${(m.probabilityColumn ? 1 : 0) + (m.lowColumn || m.amountColumn ? 1 : 0)} per row`;
  const t = spec.target;
  const answers = t
    ? spec.template === "matchup"
      ? "Chance the first team wins"
      : t.direction === "above"
        ? `Chance of more than ${fmtValue(t.value, spec.output.unit)}`
        : `Chance of ${fmtValue(t.value, spec.output.unit)} or less`
    : `Likely range of ${spec.output.label}`;
  return (
    <article className="proposal" aria-labelledby={headingId}>
      <div className="proposal__head">
        <span className="eyebrow" id={`${headingId}-eyebrow`}>
          Proposed model
        </span>
        <Pill tone={conf.tone}>{conf.text}</Pill>
      </div>
      <h3 className="proposal__title" id={headingId} tabIndex={-1}>
        {spec.title}
      </h3>
      <p className="proposal__text">{withColumns(spec.explanation, dataset.columns)}</p>
      <dl className="facts">
        <div className="fact">
          <dt className="fact__label">Output</dt>
          <dd className="fact__value">{spec.output.label}</dd>
        </div>
        <div className="fact">
          <dt className="fact__label">Uncertain inputs</dt>
          <dd className="fact__value">{nInputs}</dd>
        </div>
        <div className="fact">
          <dt className="fact__label">Answers</dt>
          <dd className="fact__value">{answers}</dd>
        </div>
      </dl>
      {spec.assumptions.length > 0 && (
        <div className="assumptions">
          <h4 className="assumptions__title">Assumptions you can change next</h4>
          <ul className="assumptions__list">
            {assumptionText.plain.map((a, i) => (
              <li key={`${i}-${a}`}>{a}</li>
            ))}
          </ul>
          {assumptionText.details.length > 0 && (
            <details className="disclosure">
              <summary className="disclosure__summary">More details</summary>
              <div className="disclosure__body">
                <p className="text-secondary">The numbers behind these notes: {assumptionText.details.join("; ")}.</p>
              </div>
            </details>
          )}
        </div>
      )}
      {proposal.notesUsed && proposal.notesUsed.length > 0 && (
        <p className="proposal__notes">
          <strong>From your notes:</strong> {proposal.notesUsed.join(" · ")}
        </p>
      )}
      {proposal.confidence === "low" && proposal.alternatives.length > 0 && (
        <div className="assumptions">
          <h4 className="assumptions__title">Other ways to model this</h4>
          <ul className="assumptions__list">
            {proposal.alternatives.slice(0, 3).map((a) => (
              <li key={a}>
                {a}{" "}
                <Button variant="quiet" size="sm" onClick={() => onTry(a)}>
                  Try this
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-secondary">{proposal.source === "claude" ? "Proposed with Claude." : "Proposed by the built-in proposer."}</p>
      {proposal.notes && proposal.notes.length > 0 && (
        <details className="disclosure">
          <summary className="disclosure__summary">Why this model?</summary>
          <div className="disclosure__body">
            <ul className="assumptions__list">
              {proposal.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        </details>
      )}
      {outdated && (
        <div className="note note--warning" role="status">
          <div className="note__body">
            <span className="note__text">{OUTDATED[outdated]}</span>
          </div>
          <div className="note__actions">
            <Button variant="secondary" size="sm" onClick={onProposeAgain}>
              Propose again
            </Button>
          </div>
        </div>
      )}
      <div className="proposal__actions">
        <Button variant="secondary" onClick={onRephrase}>
          Rephrase question
        </Button>
        <Button variant="dark" onClick={onAccept} disabled={outdated !== null}>
          Looks right — build controls
        </Button>
      </div>
    </article>
  );
}
