/**
 * Monte Carlo Studio — shared contract.
 * Owner: architect. Producers: heuristic proposer, Claude proposer. Consumer: simulation engine + UI.
 * Change only via the architect (bump SPEC_VERSION and update docs/architecture/contract.md).
 */
export const SPEC_VERSION = 1; // v1.1: added "matchup" template (additive, no shape change)

// ---------- Data ----------
export type CellValue = string | number | null;

export interface Dataset {
  name: string;
  columns: string[];
  rows: Record<string, CellValue>[];
  warnings: string[];
  /**
   * Optional source context that isn't tabular (plain, structured-cloneable data). Producers namespace it with a
   * `kind` field, e.g. `{ kind: "cfb-matchup", ... }` from src/data/sources/collegeFootball.ts (fitted ratings,
   * σ, HFA, season, team ids). Consumers must ignore kinds they don't know. Never sent to Claude.
   */
  meta?: Record<string, unknown>;
}

export type ColumnType = "number" | "currency" | "percent" | "probability" | "date" | "category" | "text" | "id";
export type RoleHint = "amount" | "probability" | "low" | "mode" | "high" | "period" | "quantity" | "duration" | "label";

export interface NumericStats {
  count: number;
  min: number;
  max: number;
  mean: number;
  sd: number;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
  skew: number;
}

export interface ColumnProfile {
  name: string;
  type: ColumnType;
  count: number; // non-empty values
  missing: number;
  distinct: number;
  numeric?: NumericStats; // present when values are numeric (number/currency/percent/probability)
  topValues?: { value: string; count: number }[]; // categories/text
  roles: RoleHint[];
  sample: CellValue[]; // first few non-empty values
}

// ---------- Distributions ----------
export type Distribution =
  | { type: "normal"; mean: number; sd: number; truncateAtZero?: boolean }
  | { type: "lognormal"; mean: number; sd: number } // parameterised by arithmetic mean/sd (friendlier sliders)
  | { type: "triangular"; min: number; mode: number; max: number }
  | { type: "pert"; min: number; mode: number; max: number }
  | { type: "uniform"; min: number; max: number }
  | { type: "empirical"; column: string } // bootstrap from the dataset column
  | { type: "constant"; value: number };

export type DistributionType = Distribution["type"];

// ---------- Model ----------
export type Unit = "currency" | "number" | "percent" | "days" | "units";

export type TemplateId =
  | "weighted-pipeline" // rows: amount × Bernoulli(p)
  | "three-point-rollup" // rows: PERT/triangular(low, mode, high), sum
  | "uncertain-amount-rollup" // rows: amount × N(1, cv), sum
  | "period-projection" // variables: expression per period, aggregated over horizon
  | "lead-time-demand" // variables: demand × lead time vs stock
  | "matchup" // variables: team A points − team B points (+ home edge), from game-by-game scores
  | "single-metric"; // variables: one fitted column

/**
 * Each row is an uncertain item. Per trial:
 *   base   = threePoint(low, mode, high) if low/mode/high columns are set, else amount × max(0, N(1, amountCv))
 *   occurs = Bernoulli(clamp(p × probabilityMultiplier, 0, 1)) if probabilityColumn is set, else 1
 *   output = Σ rows (base × occurs)
 */
export interface RowsModel {
  kind: "rows";
  labelColumn?: string;
  amountColumn?: string;
  probabilityColumn?: string; // values in [0,1] (or 0–100, normalised by the engine)
  lowColumn?: string;
  modeColumn?: string;
  highColumn?: string;
  threePointShape: "pert" | "triangular";
  amountCv: number; // coefficient of variation for amount noise, e.g. 0.1 = ±10% (1 sd)
  probabilityMultiplier: number; // 1 = as recorded
}

export interface VariableInput {
  id: string; // identifier usable in the expression: /^[a-z_][a-z0-9_]*$/
  label: string;
  column?: string; // source column (for empirical / bootstrap / UI context)
  dist: Distribution;
  unit?: Unit;
  /** Slider bounds for this input's distribution parameters in the UI. */
  range: { min: number; max: number };
}

/**
 * Per trial: for t in 1..horizon, draw every input, evaluate `expression`; then aggregate the per-period values.
 * sampling "bootstrapRows": draw one historical row per period and read every input with a `column` from it
 * (preserves correlation between columns); inputs without a column still use `dist`.
 */
export interface VariablesModel {
  kind: "variables";
  inputs: VariableInput[];
  expression: string; // e.g. "revenue - expenses"; allowed: input ids, numbers, + - * / ( ), min(), max(), abs()
  horizon: number; // periods per trial (>= 1)
  periodLabel?: string; // "month", "day" …
  aggregate: "sum" | "mean" | "last" | "min" | "max";
  sampling: "independent" | "bootstrapRows";
}

export type ModelDef = RowsModel | VariablesModel;

/** A UI knob bound to a scalar field of the spec via a dot path, e.g. "model.amountCv", "trials", "target.value". */
export interface ParameterDef {
  id: string;
  label: string;
  help?: string;
  group?: string;
  kind: "slider" | "number" | "select" | "toggle";
  bind: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
  format?: Unit | "multiplier" | "integer";
}

export interface ModelSpec {
  version: number; // SPEC_VERSION
  template: TemplateId;
  title: string; // short, e.g. "Weighted pipeline — each deal closes or it doesn't"
  explanation: string; // ≤ 80 words, plain English, names the columns
  assumptions: string[];
  model: ModelDef;
  output: { label: string; unit: Unit };
  target?: { value: number; direction: "above" | "below"; label?: string };
  trials: number;
  seed: number;
  parameters: ParameterDef[]; // global knobs; per-input distribution editors are generated from model.inputs
}

export interface Proposal {
  spec: ModelSpec;
  confidence: "high" | "medium" | "low";
  alternatives: string[]; // other templates worth trying, in words
  source: "heuristic" | "claude";
  notes?: string[]; // e.g. "Claude was unavailable, used the built-in proposer"
}

// ---------- Results ----------
export interface SummaryStats {
  mean: number;
  sd: number;
  min: number;
  max: number;
  p5: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  se: number; // standard error of the mean
}

export interface SimulationResult {
  trials: number;
  samples: Float64Array;
  stats: SummaryStats;
  probability?: number; // P(output meets target in target.direction): above → P(X > v), below → P(X <= v)
  histogram: { edges: number[]; counts: number[] }; // edges.length = counts.length + 1
  sensitivity: { label: string; rho: number }[]; // top inputs by |Spearman rho|, sorted desc
  durationMs: number;
}

export type ProgressFn = (fraction: number) => void;
