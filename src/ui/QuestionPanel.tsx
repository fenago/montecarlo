import { Button, Switch } from "./components";

interface Props {
  locked: boolean;
  question: string;
  onChange: (q: string) => void;
  onSubmit: () => void;
  proposing: boolean;
  claudeEnabled: boolean;
  useClaude: boolean;
  onClaude: (v: boolean) => void;
  error: string | null;
  headingId: string;
}

export function QuestionPanel(p: Props) {
  const ready = p.question.trim().length >= 3;
  return (
    <section className="panel" aria-labelledby={p.headingId} aria-disabled={p.locked || undefined}>
      <div className="panel__head">
        <h2 className="panel__title" id={p.headingId} tabIndex={-1}>
          What do you want to know?
        </h2>
        {p.locked && <p className="panel__subtitle">Add your data first.</p>}
      </div>
      <div className="field">
        <label className="field__label" htmlFor="question-input">
          Your question
        </label>
        <textarea
          id="question-input"
          className="textarea"
          rows={2}
          disabled={p.locked}
          value={p.question}
          placeholder="e.g. What's the chance we close more than $400,000 this quarter?"
          aria-describedby="question-hint"
          onChange={(e) => p.onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (ready && !p.proposing) p.onSubmit();
            }
          }}
        />
        <span className="field__hint" id="question-hint">
          Mention a column, a time horizon, or a target number.
        </span>
      </div>
      {p.claudeEnabled && !p.locked && (
        <div className="stack stack--xs">
          <Switch checked={p.useClaude} onChange={p.onClaude} label="Use Claude for smarter proposals" />
          <span className="field__hint">
            {p.useClaude
              ? "On — Claude will see your notes, column summaries and up to 20 rows."
              : "Sends your question, your notes about the data, your column names and settings, summary numbers (like min, average and max) and up to 20 rows to Claude to suggest a better model. The rest of your data and the simulation stay in your browser."}
          </span>
        </div>
      )}
      {p.error && (
        <p className="field__error" role="alert">
          {p.error}
        </p>
      )}
      <div className="panel__footer">
        <span className="field__hint">{!ready && !p.locked ? "Type a question first." : ""}</span>
        <Button variant="primary" disabled={p.locked || !ready || p.proposing} onClick={p.onSubmit}>
          {p.proposing ? (
            <>
              <span className="spinner" aria-hidden="true" /> {p.useClaude ? "Asking Claude for a model…" : "Reading your question…"}
            </>
          ) : (
            "Propose a model"
          )}
        </Button>
      </div>
    </section>
  );
}
