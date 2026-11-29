import { useId } from "react";

export interface RadioOption {
  value: string;
  label: string;
}

/** Native radio group (arrow keys come from the browser), styled as a segmented control or a stacked list. */
export function RadioList({
  label,
  options,
  value,
  onChange,
  stacked,
  describedBy,
}: {
  label: string;
  options: RadioOption[];
  value: string;
  onChange: (v: string) => void;
  stacked?: boolean;
  describedBy?: string;
}) {
  const name = useId();
  return (
    <div className={`segmented${stacked ? " segmented--stack" : ""}`} role="radiogroup" aria-label={label} aria-describedby={describedBy}>
      {options.map((o) => (
        <label key={o.value} className="segmented__option">
          <input type="radio" className="visually-hidden" name={name} value={o.value} checked={o.value === value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}
