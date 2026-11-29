import { useEffect, useId, useRef, useState } from "react";
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";

export function GlassPanel({ elevation = 1, className = "", children }: { elevation?: 1 | 2 | 3; className?: string; children: ReactNode }) {
  return <section className={`glass glass--e${elevation} ${className}`.trim()}>{children}</section>;
}

type Variant = "primary" | "secondary" | "dark" | "ghost" | "quiet";
export function Button({
  variant = "secondary",
  size,
  block,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "lg"; block?: boolean }) {
  const cls = ["btn", `btn--${variant}`, size ? `btn--${size}` : "", block ? "btn--block" : "", className].filter(Boolean).join(" ");
  return <button type="button" {...rest} className={cls} />;
}

export function Pill({ tone = "neutral", children }: { tone?: "success" | "warning" | "neutral" | "danger" | "info"; children: ReactNode }) {
  return <span className={`badge badge--${tone}`}>{children}</span>;
}

export function MetricTile({ label, value, tone, sub, help, text }: { text?: boolean; label: string; value: ReactNode; tone?: "accent"; sub?: string; help?: string }) {
  return (
    <div className={`metric${tone === "accent" ? " metric--accent" : ""}`} title={help}>
      <dt className="metric__label">{label}</dt>
      <dd className={`metric__value${text ? " metric__value--text" : ""}`}>{value}</dd>
      {sub && <dd className="metric__sub">{sub}</dd>}
    </div>
  );
}

export function Field({ label, hint, id, children }: { label: string; hint?: string; id: string; children: ReactNode }) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      {children}
      {hint && <span className="field__hint">{hint}</span>}
    </div>
  );
}

export interface StepDef {
  n: number;
  label: string;
  done: boolean;
  reachable: boolean;
}
export function Stepper({ steps, current, onGo }: { steps: StepDef[]; current: number; onGo: (n: number) => void }) {
  return (
    <ol className="stepper">
      {steps.map((s) => {
        const isCur = s.n === current;
        return (
          <li key={s.n} className={`stepper__item${s.done && !isCur ? " stepper__item--done" : ""}`} aria-current={isCur ? "step" : undefined}>
            {s.reachable && !isCur ? (
              <button type="button" className="stepper__link" onClick={() => onGo(s.n)}>
                {s.label}
              </button>
            ) : (
              <span aria-disabled={!s.reachable && !isCur ? true : undefined} title={!s.reachable ? "Finish the step before this one first." : undefined}>
                {s.label}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function Switch({ checked, onChange, label, hideLabel }: { checked: boolean; onChange: (v: boolean) => void; label: string; hideLabel?: boolean }) {
  return (
    <button type="button" className="switch" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}>
      <span className="switch__track" aria-hidden="true">
        <span className="switch__thumb" />
      </span>
      <span className={hideLabel ? "switch__label visually-hidden" : "switch__label"}>{label}</span>
    </button>
  );
}

export interface SegOption {
  value: string;
  label: string;
}
/** Radiogroup built from buttons with arrow-key roving. */
export function Segmented({ options, value, onChange, label }: { options: SegOption[]; value: string; onChange: (v: string) => void; label: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const onKey = (e: React.KeyboardEvent, i: number) => {
    let n = i;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") n = (i + 1) % options.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") n = (i - 1 + options.length) % options.length;
    else return;
    e.preventDefault();
    onChange(options[n].value);
    refs.current[n]?.focus();
  };
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={i === idx ? 0 : -1}
          className="segmented__option"
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKey(e, i)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Number box that keeps what the user typed until it parses. */
export function NumberBox({
  value,
  onCommit,
  label,
  min,
  max,
  step,
  className = "input",
  invalid,
  describedBy,
  id,
}: {
  value: number;
  onCommit: (v: number) => void;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  invalid?: boolean;
  describedBy?: string;
  id?: string;
}) {
  const [text, setText] = useState(String(value));
  const [bad, setBad] = useState(false);
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setText(String(Number(value.toPrecision(10))));
      setBad(false);
    }
  }, [value]);
  const errId = useId();
  return (
    <>
      <input
        id={id}
        className={className}
        type="number"
        inputMode="decimal"
        aria-label={label}
        aria-invalid={bad || invalid ? true : undefined}
        aria-describedby={bad ? errId : describedBy}
        value={text}
        min={min}
        max={max}
        step={step ?? "any"}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(n)) {
            setBad(false);
            last.current = n;
            onCommit(n);
          } else setBad(true);
        }}
      />
      {bad && (
        <p className="field__error" id={errId}>
          Enter a number, like 400000.
        </p>
      )}
    </>
  );
}

export function Slider({
  id,
  label,
  help,
  value,
  min,
  max,
  step,
  display,
  spoken,
  onChange,
  error,
  onExact,
}: {
  id: string;
  label: string;
  help?: string;
  onExact?: (v: number) => void;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  spoken?: string;
  onChange: (v: number) => void;
  error?: string;
}) {
  const lo = Math.min(min, value);
  const hi = Math.max(max, value);
  const fill = hi > lo ? ((value - lo) / (hi - lo)) * 100 : 0;
  const helpId = `${id}-help`;
  const errId = `${id}-err`;
  return (
    <div className="control">
      <div className="control__head">
        <label className="control__label" htmlFor={id}>
          {label}
        </label>
        <output className="control__value tabular" htmlFor={id}>
          {display}
        </output>
      </div>
      <input
        className="range"
        id={id}
        type="range"
        min={lo}
        max={hi}
        step={step}
        value={value}
        style={{ "--fill": `${fill}%` } as CSSProperties}
        aria-valuetext={spoken ?? display}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${help ? helpId : ""} ${error ? errId : ""}`.trim() || undefined}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {onExact && (
        <div className="control__exact">
          <NumberBox label={`Exact value for ${label}`} value={value} onCommit={onExact} />
        </div>
      )}
      {help && (
        <span className="control__hint" id={helpId}>
          {help}
        </span>
      )}
      {error && (
        <p className="field__error" id={errId}>
          {error}
        </p>
      )}
    </div>
  );
}

export function Icon({ name }: { name: "check" | "alert" | "info" | "upload" | "close" }) {
  const paths: Record<string, string> = {
    check: "M5 12.5l4.5 4.5L19 7",
    alert: "M12 8v5M12 16.5v.5M10.3 4.2L2.7 17.5A2 2 0 004.4 20.5h15.2a2 2 0 001.7-3L13.7 4.2a2 2 0 00-3.4 0z",
    info: "M12 11v5M12 7.5v.5M12 21a9 9 0 100-18 9 9 0 000 18z",
    upload: "M12 16V4m0 0l-4 4m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3",
    close: "M6 6l12 12M18 6L6 18",
  };
  return (
    <svg width="1.1em" height="1.1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="note__icon">
      <path d={paths[name]} />
    </svg>
  );
}

export function Note({ tone, title, children, onClose, role, actions }: { tone: "info" | "warning" | "error"; title?: string; children?: ReactNode; onClose?: () => void; role?: "alert" | "status"; actions?: ReactNode }) {
  return (
    <div className={`note note--${tone}`} role={role ?? (tone === "error" ? "alert" : "status")}>
      <Icon name={tone === "info" ? "info" : "alert"} />
      <div className="note__body">
        {title && <strong className="note__title">{title}</strong>}
        {children && <span className="note__text">{children}</span>}
      </div>
      {actions && <div className="note__actions">{actions}</div>}
      {onClose && (
        <button type="button" className="btn btn--ghost btn--icon btn--sm note__close" aria-label="Dismiss" onClick={onClose}>
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}
