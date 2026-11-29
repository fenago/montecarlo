import { useEffect, useId, useRef, useState } from "react";
import type { ContextChipId, HintEntry } from "../engine/types";
import { Icon } from "./components";
import { RadioList } from "./RadioList";

/** "Tell us about this data" (copy.md §3.3, data-context.md §3.3, a11y A50–A52). */

export const MAX_NOTES = 1000;

export const CHIP_LABEL: Record<ContextChipId, string> = {
  rowIsPeriod: "Each row is a period",
  rowIsItem: "Each row is a deal / task / item",
  oneOffSpike: "Contains a one-off spike",
  growsOverTime: "Values grow over time",
  seasonal: "Seasonal business",
  cantBeNegative: "Can't go below zero",
  moveTogether: "Things move together",
  optimistic: "Estimates run optimistic",
  recentMatters: "Recent data matters most",
};
const PRIMARY: ContextChipId[] = ["rowIsPeriod", "rowIsItem", "oneOffSpike", "growsOverTime", "seasonal"];
const MORE: ContextChipId[] = ["cantBeNegative", "moveTogether", "optimistic", "recentMatters"];

export interface ChipAsk {
  chip: "rowIsItem" | "rowIsPeriod";
  question: string;
  options: { value: string; label: string; other?: true }[];
}

export interface ContextPanelProps {
  notes: string;
  onNotes: (v: string) => void;
  hints: HintEntry[];
  onChip: (id: ContextChipId, on: boolean) => void;
  onRemoveHint: (id: string) => void;
  placeholder: string;
  claudeAvailable: boolean;
  ask?: ChipAsk;
  onAsk?: (chip: ChipAsk["chip"], value: string) => void;
  onCancelAsk?: () => void;
  /** DOM id of the notes field, so the app can move focus to it after a file is read (A59). */
  notesId?: string;
  autoFocus?: boolean;
}

export function ContextPanel(p: ContextPanelProps) {
  const uid = useId();
  const id = p.notesId ?? uid;
  const [more, setMore] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [counterNote, setCounterNote] = useState("");
  const taRef = useRef<HTMLTextAreaElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const removeRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const chipRefs = useRef<Partial<Record<ContextChipId, HTMLButtonElement | null>>>({});
  const askRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<number | "heading" | null>(null);
  const [otherOpen, setOtherOpen] = useState(false);
  const [otherText, setOtherText] = useState("");

  const live = p.hints.filter((h) => !h.dismissed);
  const active = new Set(live.map((h) => h.chip).filter(Boolean) as ContextChipId[]);
  const len = p.notes.length;
  const over = len - MAX_NOTES;

  useEffect(() => {
    if (p.autoFocus) taRef.current?.focus();
  }, [p.autoFocus]);

  // A52: after a removal focus the next remove button, else the heading.
  useEffect(() => {
    const t = pendingFocus.current;
    if (t === null) return;
    pendingFocus.current = null;
    if (t === "heading") headingRef.current?.focus();
    else {
      const next = live[Math.min(t, live.length - 1)];
      (next && removeRefs.current[next.id]) ? removeRefs.current[next.id]?.focus() : headingRef.current?.focus();
    }
  }, [live.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setOtherOpen(false);
    setOtherText("");
    if (p.ask) askRef.current?.querySelector<HTMLInputElement>("input:checked, input")?.focus();
  }, [p.ask]);

  // A50: announce the counter only at 800, 950 and 1,000.
  const lastBand = useRef(0);
  useEffect(() => {
    const band = len >= 1000 ? 1000 : len >= 950 ? 950 : len >= 800 ? 800 : 0;
    if (band !== lastBand.current) {
      lastBand.current = band;
      setCounterNote(band ? `${len} of ${MAX_NOTES} characters` : "");
    }
  }, [len]);

  const toggle = (c: ContextChipId) => {
    const on = !active.has(c);
    p.onChip(c, on);
    setAnnounce(on ? `Added: ${CHIP_LABEL[c]}` : `Removed: ${CHIP_LABEL[c]}`);
  };
  const chip = (c: ContextChipId) => (
    <button
      key={c}
      ref={(el) => {
        chipRefs.current[c] = el;
      }}
      type="button"
      className={`chip${active.has(c) ? " chip--active" : ""}`}
      aria-pressed={active.has(c)}
      onClick={() => toggle(c)}
    >
      {CHIP_LABEL[c]}
    </button>
  );

  return (
    <div className="stack stack--sm context">
      <div className="row row--sm row--wrap">
        <label className="field__label" htmlFor={p.notesId ?? `${id}-notes`}>
          Tell us about this data <span className="badge badge--neutral">Optional</span>
        </label>
      </div>
      <p className="text-secondary" id={`${id}-hint`}>
        Anything a colleague would need to know: what a row is, units, what's unusual, what moves together.
      </p>
      <textarea
        ref={taRef}
        id={p.notesId ?? `${id}-notes`}
        className="textarea"
        rows={3}
        value={p.notes}
        placeholder={p.placeholder}
        aria-describedby={`${id}-hint ${id}-priv ${len >= 800 ? `${id}-count` : ""}`.trim()}
        aria-invalid={over > 0 ? true : undefined}
        onChange={(e) => p.onNotes(e.target.value)}
      />
      {len >= 800 && (
        <p className={`field__hint context__counter${over > 0 ? " context__counter--over" : ""}`} id={`${id}-count`}>
          {len} of {MAX_NOTES} characters
          {over > 0 && ` — that's ${over} characters over the limit. Shorten it a little — we'll keep what you've written.`}
        </p>
      )}
      <span className="visually-hidden" aria-live="polite">
        {counterNote}
      </span>
      <p className="field__hint" id={`${id}-priv`}>
        {p.claudeAvailable ? "Your notes stay in this browser unless you turn on Claude in the next step." : "Your notes stay in this browser."}
      </p>

      <div className="chips" role="group" aria-label="Quick add:">
        <span className="chips__label" aria-hidden="true">Quick add:</span>
        {PRIMARY.map(chip)}
        {more && MORE.map(chip)}
        <button type="button" className="chip chip--more" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? "Fewer" : "More"}
        </button>
      </div>
      <span className="visually-hidden" role="status" aria-live="polite">
        {announce}
      </span>

      {p.ask && (
        <div
          ref={askRef}
          className="context__ask"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              p.onCancelAsk?.();
              chipRefs.current[p.ask!.chip]?.focus();
            }
          }}
        >
          <RadioList
            label={p.ask.question}
            options={p.ask.options}
            value={otherOpen ? p.ask.options.find((o) => o.other)?.value ?? "" : ""}
            onChange={(v) => {
              if (p.ask!.options.find((o) => o.value === v)?.other) setOtherOpen(true);
              else p.onAsk?.(p.ask!.chip, v);
            }}
          />
          {otherOpen && (
            <form
              className="row row--sm row--wrap"
              onSubmit={(e) => {
                e.preventDefault();
                const other = p.ask!.options.find((o) => o.other)?.value ?? "other";
                p.onAsk?.(p.ask!.chip, otherText.trim() || other);
              }}
            >
              <label className="visually-hidden" htmlFor={`${id}-other`}>Your word for one row</label>
              <input id={`${id}-other`} className="input" type="text" maxLength={40} placeholder="e.g. order" value={otherText} onChange={(e) => setOtherText(e.target.value)} autoFocus />
              <button type="submit" className="btn btn--secondary btn--sm">Use this</button>
            </form>
          )}
          <span className="field__hint">{p.ask.question} Press Escape to cancel.</span>
        </div>
      )}

      {live.length > 0 && (
        <div className="understood">
          <h4 className="understood__heading" tabIndex={-1} ref={headingRef}>
            We'll use this:
          </h4>
          <ul className="understood__list">
            {live.map((h, i) => (
              <li key={h.id} className="understood__item">
                <span>{h.text}</span>
                {h.applied === false && h.note && <span className="field__hint"> ({h.note})</span>}
                <button
                  type="button"
                  className="btn btn--ghost btn--icon btn--sm"
                  ref={(el) => {
                    removeRefs.current[h.id] = el;
                  }}
                  aria-label={`Remove "${h.text}"`}
                  onClick={() => {
                    pendingFocus.current = live.length === 1 ? "heading" : i;
                    p.onRemoveHint(h.id);
                    setAnnounce(`Removed. We won't use "${h.text}".`);
                  }}
                >
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="disclosure">
        <summary className="disclosure__summary">How is this used?</summary>
        <div className="disclosure__body">
          <p className="text-secondary">
            Your notes help us pick the right kind of model and sensible defaults — what a row means, whether values grow, what moves together. We show what we picked up under "We'll use this", and you can remove anything we got wrong. The built-in model builder reads your notes in your browser.
            {p.claudeAvailable && " If you turn on Claude, your notes are sent with your question."}
          </p>
        </div>
      </details>
    </div>
  );
}
