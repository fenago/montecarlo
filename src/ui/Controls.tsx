import { useId } from "react";
import { getAtPath, setAtPath } from "../engine/spec";
import { MAX_TRIALS, MIN_TRIALS } from "../engine/simulate";
import type { ColumnProfile, Dataset, Distribution, DistributionType, ModelSpec, ParameterDef, VariableInput } from "../engine/types";
import { Button, NumberBox, Segmented, Slider, Switch } from "./components";
import { DIST_HELP, DIST_LABELS, convertDist, distErrors, paramsFor } from "./dist";
import { fmtParam, fmtValue, paramSpoken } from "./format";

const PARAM_OVERRIDES: Record<string, { label?: string; help?: string }> = {
  trials: {
    label: "Simulated futures",
    help: "How many possible futures to try. More gives steadier numbers but takes longer. 10,000 is plenty for most questions.",
  },
};

function niceStep(span: number): number {
  const raw = span / 200;
  if (!(raw > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  return raw / p >= 5 ? 5 * p : raw / p >= 2 ? 2 * p : p;
}

/** Number of settings that block a run. */
export function countBlocking(spec: ModelSpec): number {
  let n = 0;
  if (spec.model.kind === "variables") for (const i of spec.model.inputs) if (distErrors(i.dist).length) n++;
  if (!(spec.trials >= MIN_TRIALS && spec.trials <= MAX_TRIALS)) n++;
  if (spec.target && !Number.isFinite(spec.target.value)) n++;
  return n;
}

function boundInputIndexes(spec: ModelSpec): Set<number> {
  const set = new Set<number>();
  for (const p of spec.parameters) {
    const m = /^model\.inputs\.(\d+)\./.exec(p.bind);
    if (m) set.add(Number(m[1]));
  }
  return set;
}

interface Props {
  spec: ModelSpec;
  baseSpec: ModelSpec;
  dataset: Dataset;
  profiles: ColumnProfile[];
  running: boolean;
  progress: number;
  hasResult: boolean;
  stale: boolean;
  runError: string | null;
  runInfo: string | null;
  onChange: (spec: ModelSpec) => void;
  onReset: () => void;
  onRun: () => void;
  onCancel: () => void;
  onBack: () => void;
  headingId: string;
}

export function Controls(p: Props) {
  const uid = useId();
  const { spec } = p;
  const blocking = countBlocking(spec);
  const set = (path: string, v: unknown) => p.onChange(setAtPath(spec, path, v));
  const params = spec.parameters.filter((d) => d.id !== "target");
  const modelParams = params.filter((d) => d.group !== "Simulation");
  const simParams = params.filter((d) => d.group === "Simulation");
  const bound = boundInputIndexes(spec);
  const targetParam = spec.parameters.find((d) => d.id === "target");
  const periodWord = spec.model.kind === "variables" ? (spec.model.periodLabel ?? "period") : "period";

  const renderParam = (d: ParameterDef) => {
    const id = `${uid}-${d.id}`;
    const ov = PARAM_OVERRIDES[d.id] ?? {};
    const label = ov.label ?? d.label;
    const help = ov.help ?? d.help?.replace(/\bperiods?\b/, (m) => (m === "periods" ? `${periodWord}s` : periodWord));
    const raw = getAtPath(spec, d.bind);
    if (d.kind === "toggle") {
      return (
        <div className="control" key={d.id}>
          <Switch checked={Boolean(raw)} onChange={(v) => set(d.bind, v)} label={label} />
          {help && <span className="control__hint">{help}</span>}
        </div>
      );
    }
    if (d.kind === "select") {
      const opts = (d.options ?? []).map((o) => ({ value: o.value, label: o.label }));
      const cur = String(raw);
      return (
        <div className="control" key={d.id}>
          <div className="control__head">
            <span className="control__label" id={`${id}-l`}>
              {label}
            </span>
          </div>
          {opts.length <= 3 ? (
            <Segmented options={opts} value={cur} onChange={(v) => set(d.bind, typeof raw === "number" ? Number(v) : v)} label={label} />
          ) : (
            <select className="input input--select" aria-labelledby={`${id}-l`} value={cur} onChange={(e) => set(d.bind, typeof raw === "number" ? Number(e.target.value) : e.target.value)}>
              {opts.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
          {help && <span className="control__hint">{help}</span>}
        </div>
      );
    }
    const v = typeof raw === "number" ? raw : Number(raw ?? 0);
    if (d.kind === "number") {
      return (
        <div className="control" key={d.id}>
          <div className="control__head">
            <label className="control__label" htmlFor={id}>
              {label}
            </label>
            <output className="control__value tabular">{fmtParam(d, v)}</output>
          </div>
          <NumberBox id={id} label={label} value={v} onCommit={(n) => set(d.bind, n)} min={d.min} max={d.max} step={d.step} />
          {help && <span className="control__hint">{help}</span>}
        </div>
      );
    }
    const trialsError = d.bind === "trials" && !(v >= MIN_TRIALS && v <= MAX_TRIALS) ? "Choose between 100 and 200,000 simulated futures." : undefined;
    return (
      <div key={d.id}>
        <Slider
          id={id}
          label={label}
          help={help}
          value={v}
          min={d.min ?? 0}
          max={d.max ?? 1}
          step={d.step ?? 1}
          display={fmtParam(d, v)}
          spoken={paramSpoken(d, v)}
          onChange={(n) => set(d.bind, Number(n.toPrecision(10)))}
          error={trialsError}
          onExact={(n) => set(d.bind, n)}
        />
      </div>
    );
  };

  const target = spec.target;
  const outUnit = spec.output.unit;

  return (
    <aside className="controls" aria-labelledby={p.headingId}>
      <div className="row row--between">
        <h2 className="controls__title" id={p.headingId} tabIndex={-1}>
          Assumptions
        </h2>
        <Button variant="quiet" size="sm" onClick={p.onBack}>
          Back to model
        </Button>
      </div>
      <p className="text-secondary">These defaults already work. Change anything you disagree with, then run.</p>

      <div className="stack stack--md">
        <h3 className="eyebrow">Your target</h3>
        {target ? (
          <>
            <div className="control">
              <div className="control__head">
                <label className="control__label" htmlFor={`${uid}-target`}>
                  {targetParam?.label ?? "Target"}
                </label>
                <output className="control__value tabular">{fmtValue(target.value, outUnit, true)}</output>
              </div>
              <NumberBox id={`${uid}-target`} label={targetParam?.label ?? "Target"} value={target.value} onCommit={(n) => set("target.value", n)} />
              <span className="control__hint">The number your question is about. We'll tell you the chance of reaching it.</span>
            </div>
            {spec.template !== "matchup" && (
              <div className="control">
                <span className="control__label">I want the result to be</span>
                <Segmented
                  label="I want the result to be"
                  value={target.direction}
                  onChange={(v) => set("target.direction", v)}
                  options={[
                    { value: "above", label: "More than the target" },
                    { value: "below", label: "At or under the target" },
                  ]}
                />
                <span className="control__hint">Pick "at or under" for budgets, deadlines and stock limits.</span>
              </div>
            )}
            {spec.template !== "matchup" && (
              <div>
                <Button variant="quiet" size="sm" onClick={() => p.onChange({ ...spec, target: undefined })}>
                  Remove target
                </Button>
              </div>
            )}
          </>
        ) : (
          <div>
            <Button variant="secondary" size="sm" onClick={() => p.onChange({ ...spec, target: { value: p.hasResult ? 0 : 0, direction: "above" } })}>
              Add a target
            </Button>
          </div>
        )}
      </div>

      {modelParams.length > 0 && (
        <div className="stack stack--md">
          <h3 className="eyebrow">Assumptions</h3>
          {modelParams.map(renderParam)}
        </div>
      )}

      {spec.model.kind === "variables" && (
        <div className="stack stack--md">
          <h3 className="eyebrow">Uncertain inputs</h3>
          {spec.model.inputs.map((inp, i) =>
            bound.has(i) ? null : (
              <InputCard
                key={inp.id}
                uid={`${uid}-in${i}`}
                input={inp}
                profiles={p.profiles}
                onChange={(d) => set(`model.inputs.${i}.dist`, d)}
              />
            ),
          )}
        </div>
      )}

      <details className="disclosure">
        <summary className="disclosure__summary">More options</summary>
        <div className="disclosure__body stack stack--md">
          {simParams.map(renderParam)}
          <div className="control">
            <div className="control__head">
              <label className="control__label" htmlFor={`${uid}-seed`}>
                Run number
              </label>
              <output className="control__value tabular">#{spec.seed}</output>
            </div>
            <NumberBox id={`${uid}-seed`} label="Run number" value={spec.seed} onCommit={(n) => set("seed", Math.round(n))} step={1} />
            <span className="control__hint">Same run number and settings give the same results, so you can repeat or share a run.</span>
          </div>
        </div>
      </details>

      <div>
        <Button variant="quiet" size="sm" disabled={spec === p.baseSpec} onClick={p.onReset}>
          Reset to defaults
        </Button>
      </div>

      <div className="run-bar">
        {p.running ? (
          <Button variant="secondary" size="lg" block onClick={p.onCancel}>
            Cancel
          </Button>
        ) : (
          <Button variant="primary" size="lg" block onClick={p.onRun} disabled={blocking > 0} aria-describedby={blocking > 0 ? `${uid}-blocked` : undefined}>
            {p.hasResult ? "Run again" : "Run simulation"}
          </Button>
        )}
        {blocking > 0 && (
          <p className="field__error" id={`${uid}-blocked`}>
            Fix {blocking} highlighted setting{blocking === 1 ? "" : "s"} to run.
          </p>
        )}
        {p.running && (
          <>
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.progress * 100)} aria-label="Simulation progress">
              <span className="progress__bar" style={{ "--value": `${Math.round(p.progress * 100)}%` } as React.CSSProperties} />
            </div>
            <div className="progress__meta" aria-live="polite">
              <span>
                Simulating futures… {fmtValue(Math.round(p.progress * spec.trials), "integer")} of {fmtValue(spec.trials, "integer")}
              </span>
              <span>{Math.round(p.progress * 100)}%</span>
            </div>
          </>
        )}
        {p.runInfo && !p.running && <p className="text-secondary">{p.runInfo}</p>}
        {p.runError && (
          <div className="note note--error" role="alert">
            <div className="note__body">
              <span className="note__text">{p.runError}</span>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

function InputCard({
  uid,
  input,
  profiles,
  onChange,
}: {
  uid: string;
  input: VariableInput;
  profiles: ColumnProfile[];
  onChange: (d: Distribution) => void;
}) {
  const d = input.dist;
  const numericCols = profiles.filter((c) => c.numeric).map((c) => c.name);
  const types: DistributionType[] = ["normal", "lognormal", "triangular", "pert", "uniform"];
  if (input.column || d.type === "empirical") types.push("empirical");
  types.push("constant");
  const errs = distErrors(d);
  const span = input.range.max - input.range.min;
  const step = niceStep(span);
  const defs = paramsFor(d.type);
  const colStats = d.type === "empirical" ? profiles.find((c) => c.name === d.column)?.numeric : undefined;
  const unit = input.unit;

  return (
    <div className="control" role="group" aria-labelledby={`${uid}-legend`}>
      <span className="control__label" id={`${uid}-legend`}>
        {input.label}
      </span>
      {input.column && <span className="control__hint">From column {input.column}</span>}
      <div className="control__head">
        <label className="control__label" htmlFor={`${uid}-type`}>
          Shape
        </label>
      </div>
      <select
        id={`${uid}-type`}
        className="input input--select"
        value={d.type}
        onChange={(e) => onChange(convertDist(input, e.target.value as DistributionType, profiles))}
      >
        {types.map((t) => (
          <option key={t} value={t}>
            {DIST_LABELS[t]}
          </option>
        ))}
      </select>
      <span className="control__hint">{DIST_HELP[d.type]}</span>
      {defs.map((def) => {
        const v = (d as unknown as Record<string, number>)[def.key];
        const bad = errs.length > 0;
        return (
          <Slider
            key={def.key}
            id={`${uid}-${def.key}`}
            label={def.label}
            help={def.help}
            value={v}
            min={input.range.min}
            max={input.range.max}
            step={def.key === "sd" ? niceStep(span / 2) : step}
            display={fmtValue(v, unit, true)}
            onChange={(n) => onChange({ ...d, [def.key]: Number(n.toPrecision(10)) } as Distribution)}
            error={bad && def.key === defs[defs.length - 1].key ? errs[0] : undefined}
            onExact={(n) => onChange({ ...d, [def.key]: n } as Distribution)}
          />
        );
      })}
      {d.type === "normal" && (
        <Switch checked={d.truncateAtZero === true} onChange={(v) => onChange({ ...d, truncateAtZero: v })} label="Never below zero" />
      )}
      {d.type === "empirical" && (
        <div className="control">
          <label className="control__label" htmlFor={`${uid}-col`}>
            Use history from
          </label>
          <select id={`${uid}-col`} className="input input--select" value={d.column} onChange={(e) => onChange({ type: "empirical", column: e.target.value })}>
            {numericCols.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          {colStats && (
            <span className="control__hint">
              {colStats.count} past values, from {fmtValue(colStats.min, unit)} to {fmtValue(colStats.max, unit)}.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
