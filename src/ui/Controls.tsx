import { useId } from "react";
import { getAtPath, setAtPath } from "../engine/spec";
import { cfbSpecInfo } from "../engine/sports/specs";
import { MAX_TRIALS, MIN_TRIALS } from "../engine/uiHelpers";
import { V2_DEFAULTS } from "../engine/migrate";
import type { BoundsMeaning, ColumnProfile, Dataset, Dependence, Distribution, ModelSpec, ParameterDef, ParamUncertainty, TimePrefs, TimeSeriesSettings, VariableInput } from "../engine/types";
import { BehavePanel } from "./BehavePanel";
import type { CorrMode } from "./BehavePanel";
import { Button, NumberBox, Segmented, Slider, Switch } from "./components";
import { DIST_HELP, DIST_LABELS, TRUNCATABLE, convertDist, distErrors, paramsFor, shapeOf, truncateOf, withTruncate } from "./dist";
import type { ShapeChoice } from "./dist";
import { fmtParam, fmtValue, paramSpoken } from "./format";
import { RadioList } from "./RadioList";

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
  for (const i of editableInputs(spec)) if (distErrors(i.input.dist).length) n++;
  if (!(spec.trials >= MIN_TRIALS && spec.trials <= MAX_TRIALS)) n++;
  if (spec.target && !Number.isFinite(spec.target.value)) n++;
  return n;
}

/** Every input that gets a distribution editor, with the dot path of its `dist`. */
function editableInputs(spec: ModelSpec): { input: VariableInput; path: string }[] {
  const m = spec.model;
  if (m.kind === "variables") return m.inputs.map((input, i) => ({ input, path: `model.inputs.${i}.dist` }));
  if (m.kind === "compound")
    return [
      { input: m.demand, path: "model.demand.dist" },
      { input: m.leadTime, path: "model.leadTime.dist" },
    ];
  return [];
}

/** Inputs that already have a generated slider (matchup constants, say) don't also get a distribution editor. */
function boundInputPaths(spec: ModelSpec): Set<string> {
  const set = new Set<string>();
  for (const p of spec.parameters) {
    const m = /^(model\.inputs\.\d+|model\.demand|model\.leadTime)\./.exec(p.bind);
    if (m) set.add(`${m[1]}.dist`);
  }
  return set;
}

const BEHAVE_GROUP = "How inputs behave";
/** Binds the "How inputs behave" panel edits itself; a generated knob for one of these would be a duplicate. */
const BEHAVE_BINDS = /^model\.(dependence(\.|$)|paramUncertainty$|timeSeries\.(trend|seasonality)$|boundsMeaning$)/;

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
  const behave = behaveFlags(spec, p.profiles);
  const hiddenBinds = (d: ParameterDef) =>
    BEHAVE_BINDS.test(d.bind) && (d.bind.startsWith("model.dependence") ? behave.showCorr || behave.showGroup : d.bind === "model.paramUncertainty" ? behave.showParamUnc : d.bind === "model.boundsMeaning" ? behave.showBounds : behave.showTime);
  // The seed has its own "Run number" control below; rendering the spec parameter too gave two controls with one DOM id.
  const params = spec.parameters.filter((d) => d.id !== "target" && d.bind !== "seed" && !hiddenBinds(d));
  const simParams = params.filter((d) => d.group === "Simulation" || d.advanced);
  const behaveParams = params.filter((d) => d.group === BEHAVE_GROUP && !simParams.includes(d));
  const modelParams = params.filter((d) => !simParams.includes(d) && !behaveParams.includes(d));
  const bound = boundInputPaths(spec);
  const inputs = editableInputs(spec).filter((e) => !bound.has(e.path));
  const seriesIds = new Set(spec.model.kind === "variables" ? (spec.model.timeSeries?.series ?? []) : []);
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
  const info = cfbSpecInfo(spec);
  const margin = info && info.market === "margin" ? info : null;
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
              <span className="control__hint">
                {margin
                  ? `Margin = ${margin.a}'s points minus ${margin.b}'s. +7 means ${margin.a} wins by more than 7. −7 means ${margin.a} loses by fewer than 7, or wins. Sportsbook lines use the opposite sign: \"${margin.a} −7\" there is +7 here.`
                  : "The number your question is about. We'll tell you the chance of reaching it."}
              </span>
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

      {inputs.length > 0 && (
        <div className="stack stack--md">
          <h3 className="eyebrow">Uncertain inputs</h3>
          {inputs.map((e, i) => (
            seriesIds.has(e.input.id) && spec.model.kind === "variables" && spec.model.timeSeries ? (
              <SeriesCard key={e.path} input={e.input} ts={spec.model.timeSeries} />
            ) : (
              <InputCard
                key={e.path}
                uid={`${uid}-in${i}`}
                input={e.input}
                profiles={p.profiles}
                onChange={(d) => p.onChange(setAtPath(setAtPath(spec, e.path, d), e.path.replace(/\.dist$/, ".fitMode"), "manual"))}
              />
            )
          ))}
        </div>
      )}

      {(behave.showCorr || behave.showGroup || behave.showParamUnc || behave.showTime || behave.showBounds || behaveParams.length > 0) && (
        <div className="stack stack--md">
          <BehaveSection spec={spec} baseSpec={p.baseSpec} profiles={p.profiles} flags={behave} onChange={p.onChange} />
          {behaveParams.map(renderParam)}
        </div>
      )}

      <details className="disclosure">
        <summary className="disclosure__summary">More options</summary>
        <div className="disclosure__body stack stack--md">
          {simParams.map(renderParam)}
          {!spec.parameters.some((d) => d.bind === "autoTrials") && spec.target && (
            <div className="control">
              <Switch checked={spec.autoTrials === true} onChange={(v) => set("autoTrials", v)} label="Keep simulating until the chance is steady" />
              <span className="control__hint">Adds simulated futures, up to {fmtValue(V2_DEFAULTS.maxTrials, "integer")}, until the chance of reaching your target is stable to about one percentage point.</span>
            </div>
          )}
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

interface BehaveFlags {
  showCorr: boolean;
  showGroup: boolean;
  showParamUnc: boolean;
  showTime: boolean;
  showBounds: boolean;
}

const constantDist = (i: VariableInput) => i.dist.type === "constant";

/** Which "How inputs behave" knobs make sense for this spec. */
function behaveFlags(spec: ModelSpec, profiles: ColumnProfile[]): BehaveFlags {
  const m = spec.model;
  const sports = spec.template === "matchup";
  const flags: BehaveFlags = { showCorr: false, showGroup: false, showParamUnc: false, showTime: false, showBounds: false };
  if (m.kind === "rows") {
    flags.showCorr = true;
    flags.showGroup = groupOptionsFor(spec, profiles).length > 0;
    flags.showBounds = Boolean(m.lowColumn && m.highColumn);
  } else if (m.kind === "variables" && !sports) {
    flags.showCorr = m.inputs.filter((i) => !constantDist(i)).length >= 2;
    flags.showParamUnc = m.inputs.some((i) => i.column && !constantDist(i));
    flags.showTime = Boolean(m.timeSeries);
  } else if (m.kind === "compound") {
    flags.showParamUnc = true;
  }
  return flags;
}

function groupOptionsFor(spec: ModelSpec, profiles: ColumnProfile[]): string[] {
  if (spec.model.kind !== "rows") return [];
  const label = spec.model.labelColumn;
  return profiles
    .filter((c) => (c.type === "category" || c.type === "text" || c.type === "id") && c.name !== label && c.distinct >= 2 && c.distinct <= Math.max(2, c.count / 2))
    .map((c) => c.name);
}

const BOUNDS_OPTIONS: { value: BoundsMeaning; label: string }[] = [
  { value: "p5-p95", label: "1 in 20 goes beyond them" },
  { value: "p10-p90", label: "1 in 10 goes beyond them" },
  { value: "absolute", label: "Hard limits" },
];

const NOUN: Record<string, string> = { "weighted-pipeline": "deal", "three-point-rollup": "task", "uncertain-amount-rollup": "item" };

/** Maps the "How inputs behave" panel onto the spec: dependence, parameter uncertainty, growth and season, three-point reading. */
function BehaveSection({
  spec,
  baseSpec,
  profiles,
  flags,
  onChange,
}: {
  spec: ModelSpec;
  baseSpec: ModelSpec;
  profiles: ColumnProfile[];
  flags: BehaveFlags;
  onChange: (s: ModelSpec) => void;
}) {
  const id = useId();
  const m = spec.model;
  const kind = m.kind;
  const dep: Dependence = (m as { dependence?: Dependence }).dependence ?? { method: "independent", source: "default" };
  const linkedMethod: Dependence["method"] = kind === "rows" ? "factor" : "copula";
  const corrMode: CorrMode = dep.source === "user" ? (dep.method === "independent" ? "independent" : "linked") : "auto";
  const strength = dep.strength ?? V2_DEFAULTS.correlationPresets.medium;
  const setDep = (next: Dependence) => {
    const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) as unknown as Dependence;
    onChange(setAtPath(spec, "model.dependence", clean));
  };

  const labels = m.kind === "variables" ? new Map(m.inputs.map((i) => [i.id, i.label])) : new Map<string, string>();
  let autoReadout: string | undefined;
  if (dep.method === "bootstrapRows") autoReadout = "Auto: rows of your history are replayed together, so links in the past carry over.";
  else if (dep.method === "independent") autoReadout = "Auto: no link found, so inputs are treated as independent.";
  else if (dep.matrix && dep.matrix.ids.length > 1) {
    let best = { a: 0, b: 1, v: 0 };
    dep.matrix.spearman.forEach((row, a) => row.forEach((v, b) => b > a && Math.abs(v) > Math.abs(best.v) && (best = { a, b, v })));
    const nm = (k: number) => labels.get(dep.matrix!.ids[k]) ?? dep.matrix!.ids[k];
    autoReadout = `Auto: strongest link is ${nm(best.a)} and ${nm(best.b)} (${best.v.toFixed(2)}).`;
  } else if (dep.strength !== undefined) autoReadout = `Auto: ${dep.source === "data" ? "measured from your data" : "a modest default"}, about ${dep.strength.toFixed(2)}.`;

  const ts = m.kind === "variables" ? m.timeSeries : undefined;
  const nOf = (i: VariableInput) => profiles.find((c) => c.name === i.column)?.count;
  const ns = m.kind === "variables" ? m.inputs.filter((i) => i.column && !constantDist(i)).map(nOf) : m.kind === "compound" ? [m.demand, m.leadTime].map(nOf) : [];
  const known = ns.filter((n): n is number => typeof n === "number");
  const smallestN = known.length ? Math.min(...known) : undefined;
  const paramUnc = (m.kind === "variables" || m.kind === "compound" ? m.paramUncertainty : undefined) ?? "auto";
  const bounds = (m.kind === "rows" ? m.boundsMeaning : undefined) ?? "absolute";

  return (
    <>
      <BehavePanel
        showCorr={flags.showCorr}
        showGroup={flags.showGroup && corrMode !== "independent"}
        showParamUnc={flags.showParamUnc}
        showTime={flags.showTime}
        corrMode={corrMode}
        strength={strength}
        autoReadout={autoReadout}
        groupColumn={dep.groupColumn ?? null}
        groupOptions={groupOptionsFor(spec, profiles)}
        rowNoun={NOUN[spec.template]}
        paramUnc={paramUnc}
        smallestN={smallestN}
        trend={ts?.trend ?? "auto"}
        seasonality={ts?.seasonality ?? "auto"}
        onCorrMode={(mode) => {
          if (mode === "independent") setDep({ ...dep, method: "independent", source: "user" });
          else if (mode === "linked") setDep({ ...dep, method: dep.method === "independent" ? linkedMethod : dep.method, strength: dep.strength && dep.strength > 0 ? dep.strength : V2_DEFAULTS.correlationPresets.medium, source: "user" });
          else {
            const b = (baseSpec.model as { dependence?: Dependence }).dependence;
            setDep(b && b.source !== "user" ? b : { method: "independent", source: "default" });
          }
        }}
        onStrength={(v) => setDep({ ...dep, method: dep.method === "independent" || dep.method === "bootstrapRows" ? linkedMethod : dep.method, strength: Number(v.toFixed(2)), source: "user" })}
        onGroup={(c) => setDep({ ...dep, groupColumn: c ?? undefined, withinGroup: c ? Math.min(0.95, Math.max(dep.withinGroup ?? 0, strength + 0.2, 0.5)) : undefined, source: "user" })}
        onParamUnc={(on) => onChange(setAtPath(spec, "model.paramUncertainty", (on ? "on" : "off") as ParamUncertainty))}
        onTrend={(t: TimePrefs["trend"]) => onChange(setAtPath(spec, "model.timeSeries.trend", t))}
        onSeasonality={(v: TimePrefs["seasonality"]) => onChange(setAtPath(spec, "model.timeSeries.seasonality", v))}
      />
      {flags.showBounds && (
        <div className="control">
          <span className="control__label" id={`${id}-bounds`}>
            Your best and worst cases mean
          </span>
          <RadioList
            label="Your best and worst cases mean"
            value={bounds}
            onChange={(v) => onChange(setAtPath(spec, "model.boundsMeaning", v as BoundsMeaning))}
            options={BOUNDS_OPTIONS}
            describedBy={`${id}-bounds-h`}
          />
          <span className="control__hint" id={`${id}-bounds-h`}>
            {bounds === "absolute"
              ? "Nothing goes beyond your lowest and highest estimates. Real outcomes usually do, so this makes the range too narrow."
              : bounds === "p10-p90"
                ? "About 1 in 10 outcomes lands beyond each end of your estimates."
                : "Only about 1 in 20 outcomes lands beyond each end of your estimates. This is the usual reading."}
          </span>
        </div>
      )}
    </>
  );
}

function LimitRow({ uid, label, hint, value, fallback, onChange }: { uid: string; label: string; hint: string; value: number | undefined; fallback: number; onChange: (v: number | undefined) => void }) {
  const on = value !== undefined;
  return (
    <div className="control">
      <Switch checked={on} onChange={(v) => onChange(v ? fallback : undefined)} label={label} />
      {on && <NumberBox id={`${uid}-n`} label={`${label}, value`} value={value} onCommit={onChange} />}
      <span className="control__hint">{hint}</span>
    </div>
  );
}

const TREND_WORDS: Record<string, string> = { auto: "a growth rate learned from your history", none: "no growth", linear: "a steady amount of growth each period", loglinear: "a steady percentage of growth each period" };

/** An input projected as a time series: its shape is learned from history, so there is no distribution to edit. */
function SeriesCard({ input, ts }: { input: VariableInput; ts: TimeSeriesSettings }) {
  const trend = TREND_WORDS[ts.trend] ?? "a growth pattern learned from your history";
  const season = ts.seasonality === "off" ? "no seasonal pattern" : ts.seasonality === "on" ? "a repeating seasonal pattern" : "a seasonal pattern if your history shows one";
  return (
    <div className="control" role="group" aria-label={input.label}>
      <span className="control__label">{input.label}</span>
      {input.column && <span className="control__hint">From column {input.column}</span>}
      <span className="control__hint">
        Projected forward from its history, so it has no shape to pick. We use {trend} and {season}. Change growth and seasons under "How inputs behave".
      </span>
    </div>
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
  const shape = shapeOf(d);
  const numericCols = profiles.filter((c) => c.numeric).map((c) => c.name);
  const types: ShapeChoice[] = ["normal", "lognormal", "gamma", "studentT", "triangular", "pert", "uniform"];
  if (input.column || d.type === "empirical") types.push("empirical");
  if ((input.column || d.type === "empirical") && !(d.type === "empirical" && d.discrete)) types.push("empirical-smooth");
  types.push("constant");
  const errs = distErrors(d);
  const span = input.range.max - input.range.min;
  const step = niceStep(span);
  const defs = paramsFor(d);
  const colStats = d.type === "empirical" ? profiles.find((c) => c.name === d.column)?.numeric : undefined;
  const unit = input.unit;
  const trunc = truncateOf(d);
  const setTrunc = (t: typeof trunc) => onChange(withTruncate(d, t));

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
      <select id={`${uid}-type`} className="input input--select" value={shape} onChange={(e) => onChange(convertDist(input, e.target.value as ShapeChoice, profiles))}>
        {types.map((t) => (
          <option key={t} value={t}>
            {DIST_LABELS[t]}
          </option>
        ))}
      </select>
      <span className="control__hint">{DIST_HELP[shape]}</span>
      {defs.map((def, idx) => {
        const v = def.get(d);
        const r = def.range?.(input, d);
        const lo = r?.min ?? input.range.min;
        const hi = r?.max ?? input.range.max;
        const stp = r?.step ?? (def.key === "sd" || def.key === "spread" ? niceStep(span / 2) : step);
        return (
          <Slider
            key={def.key}
            id={`${uid}-${def.key}`}
            label={def.label}
            help={def.help}
            value={v}
            min={lo}
            max={hi}
            step={stp}
            display={def.format === "plain" ? String(Number(v.toPrecision(3))) : fmtValue(v, unit, true)}
            onChange={(n) => onChange(def.set(d, Number(n.toPrecision(10))))}
            error={errs.length > 0 && idx === defs.length - 1 ? errs[0] : undefined}
            onExact={(n) => onChange(def.set(d, n))}
          />
        );
      })}
      {TRUNCATABLE.has(d.type) && (
        <>
          <LimitRow
            uid={`${uid}-lo`}
            label="Never below"
            hint="Values under this are impossible, so they're ruled out instead of piled up at the limit."
            value={trunc.lower}
            fallback={Math.max(0, input.range.min)}
            onChange={(v) => setTrunc({ ...trunc, lower: v })}
          />
          <LimitRow
            uid={`${uid}-hi`}
            label="Never above"
            hint="Values over this are ruled out."
            value={trunc.upper}
            fallback={input.range.max}
            onChange={(v) => setTrunc({ ...trunc, upper: v })}
          />
          {errs.length > 0 && defs.length === 0 && <p className="field__error">{errs[0]}</p>}
        </>
      )}
      {d.type === "empirical" && (
        <div className="control">
          <label className="control__label" htmlFor={`${uid}-col`}>
            Use history from
          </label>
          <select id={`${uid}-col`} className="input input--select" value={d.column} onChange={(e) => onChange({ ...d, column: e.target.value })}>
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
