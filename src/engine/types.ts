/**
 * Monte Carlo Studio — shared contract (v2).
 * Owner: architect. Producers: heuristic proposer, Claude proposer. Consumers: prepare, fit, simulate, validate, critic, UI.
 * Change only via the architect (bump SPEC_VERSION and update docs/architecture/contract.md).
 * Decision record: docs/architecture/adr/0004-robust-modeling-v2.md (and 0005 for the compound model kind).
 *
 * TRANSITION SHIMS (search for "v2-shim"): some v2 fields are still optional and a few v1 fields survive as @deprecated
 * so that the remaining producers and fixtures compile. Consumers never read a raw spec. They call `migrateSpec()`
 * (src/engine/migrate.ts), which returns a `CanonicalSpec` with every v2 field filled.
 * Wave 4 status (2026-11-29): no shim can be removed yet without the owners' edits. contract.md §4 lists every remaining
 * producer and reader by file:line, plus the removal order. After that: required fields, the deprecated fields deleted,
 * `type CanonicalSpec = ModelSpec`, the *V2 aliases folded, and a legacy input type for `migrateSpec` (saved v1 models).
 */
export const SPEC_VERSION = 2; // v2: robust modelling (prep, fits, time series, dependence, compound, validation, critic)

// ---------- Data ----------
export type CellValue = string | number | null;
export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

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
/** v2 adds group (rows that move together), outcome (won/lost history) and actual (realised value next to an estimate). */
export type RoleHint =
  | "amount"
  | "probability"
  | "low"
  | "mode"
  | "high"
  | "period"
  | "quantity"
  | "duration"
  | "label"
  | "group"
  | "outcome"
  | "actual";

export type Granularity = "day" | "week" | "month" | "quarter" | "year" | "irregular";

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
  roles: RoleHint[]; // best guess first; a user's ColumnSetting.role is moved to the front by applyColumnSettings
  sample: CellValue[]; // first few non-empty values
  // v2 (v2-shim: still optional; blockers in contract.md §4)
  /** Integer-valued with ≤ 30 distinct values (counts, days). Required after wave 1. */
  discrete?: boolean;
  /** Cells that are present but not numbers in an otherwise numeric column (UX flag "mixed"). */
  nonNumeric?: number;
  /** Count of |robust z| > 3.5 values (detection only; the rows are in PrepReport.outliers). */
  robustOutliers?: number;
  /** Probability-like columns: how many values read as fractions [0,1], percents (1,100] and invalid (§2.3). */
  scaleMix?: { fractions: number; percents: number; invalid: number };
  /**
   * Date / period columns: detected grain and whether the spacing is regular (no gaps).
   * `granularity: "irregular"` means "no calendar grain detected"; it is NOT a verdict on spacing. Spacing is `regular`.
   * A period-index column (1, 2, 3 …) is `granularity: "irregular", regular: true, calendar: false` (contract decision
   * 2026-11-29): evenly spaced, unit unknown, so the grain is asked for or assumed and stated.
   */
  granularity?: Granularity;
  regular?: boolean;
  /** false = the column is a period index (plain numbers), not dates. Absent = dates or not a time column. */
  calendar?: boolean;
  /** Unit chosen by the user (ColumnSetting) or inferred; the proposer uses it for inputs and the output. */
  unit?: Unit;
}

// ---------- Data context (Step 1: notes, chips, column settings, preparation) ----------

/** Quick-pick chips (docs/ux/data-context.md §3.3.1). */
export type ContextChipId =
  | "rowIsPeriod"
  | "rowIsItem"
  | "oneOffSpike"
  | "growsOverTime"
  | "seasonal"
  | "cantBeNegative"
  | "moveTogether"
  | "optimistic"
  | "recentMatters";

/** A row filter used by hints. Dates are ISO strings (YYYY-MM or YYYY-MM-DD). */
export interface Cond {
  column: string;
  op: "=" | "<" | "<=" | ">" | ">=" | "between";
  value: string | number | [string | number, string | number];
}

/**
 * What a note or chip means, structured (robust-modeling.md §11). Hints change data or structure, never results directly:
 * exclude/adjust/outliers act in prepare; trend/seasonality/drift/level in the time-series model; correlate/independent in
 * dependence; window/meaning/bias/bounds in the model. Precedence: a knob the user moved > a hint > a detected default.
 */
export type ContextHint =
  | { kind: "rowMeaning"; is: "period" | "item"; noun?: string; period?: Exclude<Granularity, "irregular"> }
  | { kind: "exclude"; where: Cond; column?: string } // "ignore 2020, that was COVID"
  | { kind: "adjust"; column: string; where: Cond; delta: number } // "Sept 2024 includes a one-off $50k" → −50,000
  | { kind: "outliers"; action: "cap" | "exclude"; column?: string } // "contains a one-off spike" → a Check with a fix
  | { kind: "trend"; expect: "growth" | "decline" | "none" } // "values grow over time" (tested, never forced)
  | { kind: "seasonality"; on: boolean } // "the business is seasonal"
  | { kind: "drift"; column?: string; ratePerYear: number; from?: string } // "prices rise 5% next year"
  | { kind: "level"; column: string; factor?: number; delta?: number; from?: string } // "we lose Acme (−$20k/month) from March"
  | { kind: "correlate"; group?: string; columns?: string[]; strength: "low" | "medium" | "high" | number }
  | { kind: "independent"; columns?: string[] }
  | { kind: "window"; end: string; start?: string } // "this quarter", "by March" (resolved against asOf)
  | { kind: "bounds"; column?: string; min?: number; max?: number } // "can't go below zero", "never under 10 days"
  | { kind: "bias"; column?: string; factor: number } // "our estimates run 20% optimistic" → 1.2
  | { kind: "meaning"; column?: string; value: BoundsMeaning | "flow" | "stock" | "missing-is-zero" }
  | { kind: "asOf"; date: string }
  | { kind: "recency"; halfLifePeriods?: number } // "recent data matters most" (phase 2: recorded, engine gives info only)
  /**
   * "Amounts are in USD", "durations are in days". column absent = every amount-like (currency/number) column and the
   * output. Precedence: the user's ColumnSetting.unit/currencySymbol > this hint > the profile's inferred unit.
   */
  | { kind: "unit"; column?: string; unit: Unit; currencySymbol?: string };

/** A hint plus where it came from and what happened to it. This is also one "We'll use this" line. */
export type HintEntry = ContextHint & {
  id: string; // stable, for remove / undo
  text: string; // the plain-words echo line, e.g. "Deals in the same industry move together"
  source: "chip" | "notes" | "claude" | "data";
  chip?: ContextChipId;
  evidence?: string; // the quoted phrase from the notes (Claude must supply it)
  dismissed?: boolean; // the user removed it from the echo (kept so it can be restored)
  applied?: boolean; // set by the engine: true = changed something; false = dropped/overridden (see `note`)
  note?: string; // why it was not applied, e.g. "no column 'industry'"
};

export type MissingRule = "auto" | "exclude-from-fit" | "drop-row" | "impute-median" | "interpolate" | "zero";
export type OutlierRule = "keep" | "cap" | "exclude";

export interface ColumnPrepOverride {
  missing?: MissingRule;
  outliers?: OutlierRule;
  /** Raw row indices (0-based into Dataset.rows) the user chose to leave out of this column ("Leave them out"). */
  excludeRows?: number[];
  /** Probability scale: auto = per-value rule of §2.3; "fraction" = the flag's "They're plain numbers". */
  scale?: "auto" | "fraction" | "percent";
}

/** Cleaning settings. Lives in DataContext.prep and is copied into ModelSpec.prep so a spec replays on raw data. */
export interface PrepOptions {
  missing: MissingRule; // "auto" = the per-use rule of robust-modeling.md §2.1
  outliers: OutlierRule; // default "keep"
  /** Cap level when outliers = "cap": percentiles, e.g. [1, 99]. Absent = the extreme Tukey fence (k = 3, log scale if skewed). */
  capPercentiles?: [number, number];
  /** "auto" = drop exact duplicates only when a key column exists (§2.4); otherwise keep and report. */
  duplicates: "auto" | "drop" | "keep";
  columns?: Record<string, ColumnPrepOverride>;
}

/** Time-axis preferences from the Data step. The resolved values live in VariablesModel.timeSeries (UI mirrors both ways). */
export interface TimePrefs {
  timeColumn?: string | null; // undefined = auto-detect, null = "rows aren't in time order"
  granularity: Granularity | "auto";
  trend: "auto" | Trend;
  seasonality: "auto" | "on" | "off";
}

/** How the user says a column is used (UX "Your columns"). "Don't use" = include: false. */
export interface ColumnSetting {
  name: string;
  role?: RoleHint; // undefined = no role
  unit?: Unit;
  currencySymbol?: string; // "$", "€", "£", "¥" …
  include: boolean;
}

/** Everything the user tells us at the Data step. Owned by UI state; input to prepare and the proposers. */
export interface DataContext {
  notes: string; // ≤ 1,000 chars free text
  hints: HintEntry[]; // chips + in-browser note rules (+ Claude's, after a Claude proposal)
  columns: ColumnSetting[];
  prep: PrepOptions;
  time: TimePrefs;
  asOf?: string; // ISO date the windows resolve against; default = today
}

// ---------- Distributions ----------
/** Proper truncation (re-normalised), never a clamp. For smoothed empirical draws the bounds reflect. */
export interface Truncate {
  lower?: number;
  upper?: number;
}

/** v1 families (with the optional v2 fields). Contract flip (wave 2): `Distribution` now includes gamma and studentT. */
export type DistributionV1 =
  | {
      type: "normal";
      mean: number;
      sd: number;
      truncate?: Truncate;
      /** @deprecated v1 clamp max(0, x). v2-shim: migrateSpec turns it into truncate {lower: 0}; blockers in contract.md §4. */
      truncateAtZero?: boolean;
    }
  | { type: "lognormal"; mean: number; sd: number; truncate?: Truncate } // arithmetic mean/sd (friendlier sliders)
  | { type: "triangular"; min: number; mode: number; max: number }
  | { type: "pert"; min: number; mode: number; max: number }
  | { type: "uniform"; min: number; max: number }
  /** Bootstrap from the column. smooth: shrunk Silverman KDE; discrete: integer values, never smoothed. */
  | { type: "empirical"; column: string; smooth?: boolean; discrete?: boolean; truncate?: Truncate }
  | { type: "constant"; value: number };

export type GammaDist = { type: "gamma"; shape: number; scale: number; truncate?: Truncate };
/** Student-t predictive for small n: mean + scale·T_df. logScale: the t is on ln x and exponentiated (positive data). */
export type StudentTDist = { type: "studentT"; mean: number; scale: number; df: number; logScale?: boolean; truncate?: Truncate };
/** The full v2 family set (contract flip, start of wave 2). */
export type Distribution = DistributionV1 | GammaDist | StudentTDist;
/** v2-shim alias; folded once its importers switch (contract.md §4). */
export type DistributionV2 = Distribution;

export type DistributionType = Distribution["type"];
/** v2-shim alias; folded once its importers switch (contract.md §4). */
export type DistributionTypeV2 = DistributionType;
/** Families the fitter can be pinned to ("Distribution per input" knob). */
export type FitFamily = Exclude<DistributionTypeV2, "constant"> | "empirical-smooth";

// ---------- Model ----------
export type Unit = "currency" | "number" | "percent" | "days" | "units";
export type Trend = "none" | "linear" | "loglinear";
export type ParamUncertainty = "auto" | "on" | "off";
/** How three-point low/high are read. Default "p5-p95" (confirmed by Dr. Lee, 2026-11-29). */
export type BoundsMeaning = "absolute" | "p5-p95" | "p10-p90";

export type TemplateId =
  | "weighted-pipeline" // rows: amount × Bernoulli(p), factor-correlated
  | "three-point-rollup" // rows: PERT/triangular(low, mode, high), sum
  | "uncertain-amount-rollup" // rows: amount × noise, sum
  | "period-projection" // variables: expression per period (trend + season + residuals), aggregated over horizon
  | "lead-time-demand" // compound: Σ_{d=1..L} daily demand vs stock (v1: variables demand × lead time)
  | "matchup" // variables: team A points − team B points (+ home edge), from game-by-game scores
  | "single-metric"; // variables: one fitted column

/**
 * One description of "things move together", shared by every model kind (validateSpec enforces the allowed methods):
 *  rows       independent | factor         (one-factor Gaussian latent, optional group factor)
 *  variables  independent | copula | bootstrapRows
 *  compound   independent | copula         (lead time vs demand; rare)
 * The UX "Auto" state is `source !== "user"`.
 */
export interface Dependence {
  method: "independent" | "factor" | "copula" | "bootstrapRows";
  strength?: number; // ρ: factor loading (rows) or a uniform pairwise Spearman override (variables), 0–0.95
  groupColumn?: string; // rows: rows sharing a value move together more
  withinGroup?: number; // rows: ρ_w ≥ strength
  matrix?: { ids: string[]; spearman: number[][] }; // variables/compound: estimated (residual) or user-entered
  source: "data" | "default" | "hint" | "user";
}

/**
 * Each row is an uncertain item. Per trial (v2):
 *   window filter (rows with dateColumn ≤ end; slip removes a row with prob. slip)
 *   base   = threePoint(low', mode, high') × estimateBias  (low'/high' widened per boundsMeaning)
 *            or amount × noise (lognormal multiplier, mean 1 − discount, CV = amountNoise.cv)
 *   occurs = latent Φ(z_i) < clamp(p × probabilityMultiplier), z_i correlated by dependence (factor)
 *   output = Σ rows (base × occurs)
 */
export interface RowsModel {
  kind: "rows";
  labelColumn?: string;
  amountColumn?: string;
  probabilityColumn?: string; // values in [0,1] (or 0–100; prepare normalises per value)
  lowColumn?: string;
  modeColumn?: string;
  highColumn?: string;
  actualColumn?: string; // realised values for calibration (estimate bias / amount CV from data)
  threePointShape: "pert" | "triangular";
  probabilityMultiplier: number; // 1 = as recorded
  // v2 (v2-shim: still optional; blockers in contract.md §4)
  dependence?: Dependence;
  boundsMeaning?: BoundsMeaning;
  estimateBias?: number; // multiplier on every three-point draw, 1 = unbiased (0.8–1.5)
  window?: { dateColumn: string; start?: string; end: string };
  slip?: number; // P(a deal inside the window slips out), 0–0.5
  amountNoise?: { cv: number; discount: number; source: "data" | "assumed" };
  probabilityCalibration?: "as-recorded" | "stage-history";
  /**
   * @deprecated v1. v2-shim: optional since the wave-2 contract flip; migrateSpec → amountNoise {cv, discount 0,
   * source "assumed"} and CanonicalSpec omits it. Blockers in contract.md §4.
   */
  amountCv?: number;
}

export interface VariableInput {
  id: string; // identifier usable in the expression: /^[a-z_][a-z0-9_]*$/
  label: string;
  column?: string; // source column (fit / series / bootstrap)
  dist: Distribution;
  unit?: Unit;
  /** For rates: units per this period (C-27 unit algebra: units/day × days = units). */
  timeUnit?: Exclude<Granularity, "irregular">;
  /** How `dist` was obtained. auto/family → refit when the prepared data changes; manual (or absent) → never refit. */
  fitMode?: "auto" | "manual" | FitFamily;
  round?: boolean; // draws rounded to integers (discrete inputs, small n)
  /** Slider bounds for this input's distribution parameters in the UI. */
  range: { min: number; max: number };
}

/** Time-series structure for period projections. Settings only; fits are recomputed deterministically from data. */
export interface TimeSeriesSettings {
  timeColumn: string;
  granularity: Exclude<Granularity, "irregular">;
  /** Input ids projected as series (trend + season + residual). Other inputs are drawn from `dist` each period. */
  series: string[];
  trend: "auto" | Trend;
  seasonality: "auto" | "on" | "off";
  residuals: "bootstrap" | "normal";
  trendUncertainty: boolean; // draw β per trial (default true)
  drift?: number; // extra growth per year applied multiplicatively (knob; per-column drift comes from hints)
}

/**
 * Per trial: (draw parameters once if paramUncertainty), then for t in 1..horizon draw every input (series inputs from
 * their trend/season/residual model; dependent inputs jointly per `dependence`), evaluate `expression`; aggregate.
 */
export interface VariablesModel {
  kind: "variables";
  inputs: VariableInput[];
  expression: string; // allowed: input ids, numbers, + - * / ( ), min(), max(), abs()
  horizon: number; // periods per trial (>= 1)
  periodLabel?: string; // "month", "day" …
  aggregate: "sum" | "mean" | "last" | "min" | "max"; // flow → sum, stock → last (§4.9)
  // v2 (v2-shim: still optional; blockers in contract.md §4)
  dependence?: Dependence;
  timeSeries?: TimeSeriesSettings;
  paramUncertainty?: ParamUncertainty;
  /** @deprecated v1. v2-shim: migrateSpec → dependence.method; blockers in contract.md §4. */
  sampling?: "independent" | "bootstrapRows";
}

/**
 * Lead-time demand (ADR 0005): X = Σ_{d=1}^{L(+reviewPeriod)} D_d, compared with stock = target.value.
 * demand.dist is used by dailyMethod "iid"; "block" replays L consecutive days of demand.column (needs timeColumn);
 * "ar1" fits AR(1) on ln D. leadTime is normally empirical + discrete on its column.
 */
export interface CompoundModel {
  kind: "compound";
  demand: VariableInput; // per-day demand; column required for block/ar1
  leadTime: VariableInput; // days
  timeColumn?: string;
  dailyMethod: "iid" | "block" | "ar1";
  reviewPeriod?: number; // days added to the protection interval (periodic review)
  orderQuantity?: number; // enables fill rate
  serviceTarget: number; // α for the reorder point, default 0.95
  paramUncertainty: ParamUncertainty;
  dependence?: Dependence; // lead time vs demand (rare)
}

/** Contract flip (start of wave 2): ModelDef includes the compound kind (ADR 0005). */
export type ModelDef = RowsModel | VariablesModel | CompoundModel;
/** v2-shim alias; folded once its importers switch (contract.md §4). */
export type ModelDefV2 = ModelDef;

/** A UI knob bound to a scalar field of the spec via a dot path, e.g. "model.dependence.strength", "prep.outliers". */
export interface ParameterDef {
  id: string;
  label: string;
  help?: string;
  group?: string; // e.g. "How inputs behave"
  advanced?: boolean; // progressive disclosure: under "Advanced"
  kind: "slider" | "number" | "select" | "toggle";
  bind: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
  format?: Unit | "multiplier" | "integer";
}

/** Hints carried by a spec: the applied (non-dismissed) entries, so a saved spec replays on raw data. */
export interface SpecContext {
  asOf: string; // ISO date
  hints: HintEntry[];
}

export interface ModelSpec {
  version: number; // SPEC_VERSION
  template: TemplateId;
  title: string; // short, e.g. "Weighted pipeline — each deal closes or it doesn't"
  explanation: string; // ≤ 80 words, plain English, names the columns
  assumptions: string[]; // every default, hint and prep action that matters appears here
  model: ModelDef;
  output: { label: string; unit: Unit; currencySymbol?: string };
  target?: { value: number; direction: "above" | "below"; label?: string };
  trials: number;
  seed: number;
  parameters: ParameterDef[]; // global knobs; per-input distribution editors are generated from the inputs
  // v2 (v2-shim: still optional; blockers in contract.md §4)
  prep?: PrepOptions;
  context?: SpecContext;
  autoTrials?: boolean; // extend trials until P(target) is ±1 pt (cap 100k)
}

/** What every v2 consumer reads (output of migrateSpec). Wave 4: becomes `type CanonicalSpec = ModelSpec`. */
export type CanonicalRowsModel = Omit<RowsModel, "amountCv"> &
  Required<Pick<RowsModel, "dependence" | "boundsMeaning" | "estimateBias" | "amountNoise">>;
export type CanonicalVariablesModel = Omit<VariablesModel, "sampling"> &
  Required<Pick<VariablesModel, "dependence" | "paramUncertainty">>;
export type CanonicalModel = CanonicalRowsModel | CanonicalVariablesModel | CompoundModel;
export type CanonicalSpec = Omit<ModelSpec, "model" | "prep" | "context" | "autoTrials"> & {
  model: CanonicalModel;
  prep: PrepOptions;
  context: SpecContext;
  autoTrials: boolean;
};

/** One-click change to a spec: set each dot path (value undefined = delete). Undo = the inverse patch. */
export type SpecPatch = { path: string; value: JsonValue | undefined }[];

// ---------- Reports (derived; never stored in the spec) ----------

/** Row indices are 0-based into the raw Dataset.rows. */
export interface PrepReport {
  rowsIn: number;
  rowsUsed: number;
  excluded: {
    row: number;
    column?: string; // absent = whole row
    /** aggregated: a duplicate period of a series, folded into the first row for that period (see changed). */
    reason: "missing" | "duplicate" | "outlier" | "invalid" | "hint" | "window" | "user" | "aggregated";
    expectedImpact?: number; // rows models: expected value removed
  }[];
  changed: {
    row: number;
    column: string;
    from: CellValue;
    to: number;
    /** aggregated: the first row of a duplicated period now holds the period total (flow) or the last value (stock). */
    reason:
      | "imputed-median"
      | "imputed-group-median"
      | "interpolated"
      | "capped"
      | "rescaled"
      | "adjusted"
      | "swapped"
      | "zero"
      | "aggregated";
    hint?: string; // HintEntry.id when a hint caused it
  }[];
  outliers: { row: number; column: string; value: number; z: number; extreme: boolean; action: OutlierRule }[];
  duplicates: { row: number; firstRow: number; exact: boolean; action: "drop" | "keep" }[];
  discrete: string[];
  timeColumn?: string;
  granularity?: Granularity;
  /** Spacing of the time column after prep (same meaning as ColumnProfile.regular / calendar). */
  regular?: boolean;
  calendar?: boolean;
}

/** Time-series structure chosen for one series (display + validation). */
export interface SeriesSummary {
  trend: Trend;
  slopePerPeriod: number; // linear: units/period; loglinear: e^b − 1 (growth per period)
  tStat?: number;
  seasonality: boolean;
  seasonalFactors?: number[]; // after shrinkage, length m
  seasonalP?: number;
  ar1?: number;
  n: number;
  reason: string; // plain words, e.g. "Grows about 1.8% a month (clear in your 36 months)."
}

export type FitVerdict = "good" | "fair" | "poor" | "untested";

/** How one input (or, for rows models, one role: "amount", "probability", "three-point") got its shape. */
export interface FitReport {
  id: string; // input id or rows role
  label: string;
  column?: string;
  source: "data" | "estimates" | "fixed" | "assumed";
  n: number;
  dist?: DistributionV2; // the fitted (chosen) distribution
  chosenBecause: string; // plain-language "why"
  aicc?: Partial<Record<FitFamily, number>>;
  gof: { ad?: number; ks?: number; p?: number; verdict: FitVerdict };
  paramUncertainty: boolean;
  /** Draw and round to integers: a discrete input with a parametric fit (the proposer copies it to VariableInput.round). */
  round?: boolean;
  alternatives: { dist: DistributionV2; verdict: FitVerdict; deltaAicc?: number }[]; // the next 2, best first
  histogram?: { edges: number[]; counts: number[] }; // the data, for the sparkline
  series?: SeriesSummary; // time-series inputs
  warnings: string[];
}

export interface ValidationReport {
  grade: "A" | "B" | "C";
  reasons: { ok: boolean; text: string }[]; // worst first; the UI shows the top 3
  holdout?: {
    hVal: number;
    periodLabel: string;
    mape: number;
    wape?: number;
    mase: number;
    coverage80: number;
    coverage95: number;
    hits80: number; // "caught 5 of 6 actual values"
    pitTotal: number;
    verdict: "asExpected" | "tooNarrow" | "tooWide";
    rollingOrigins?: number;
    baselines: { naive: { mape: number; mase: number }; iid: { mape: number; mase: number } };
  };
  holdoutSkipped?: string; // why no holdout ran (UX validation.notEnough)
  calibration?: { brier?: number; bias?: number; rangeCoverage?: number }; // rows models with outcome/actual history
  /** Extra plain-words lines behind the grade (e.g. per-origin holdout notes); the UI may show them under "Details". */
  details?: string[];
}

export interface CriticFinding {
  id: string; // check id "C-01" … "C-32" (robust-modeling.md §9)
  key: string; // unique instance, e.g. "C-04:amount:3" — what the UI dismisses / restores
  severity: "fix" | "info"; // UX: "Worth fixing" / "Good to know"
  caps?: "B" | "C"; // the worst grade this finding allows (statistician's warn → B, critical → C)
  message: string; // in the user's column names and units
  inputs?: string[]; // input ids / columns involved
  fixes?: { label: string; patch: SpecPatch }[]; // ≤ 2, recommended first
  needsResult?: boolean; // only evaluated after a run
}

export interface Proposal {
  spec: ModelSpec;
  confidence: "high" | "medium" | "low";
  alternatives: string[]; // other templates worth trying, in words
  source: "heuristic" | "claude";
  notes?: string[]; // system notes, e.g. "Claude was unavailable, used the built-in proposer"
  // v2 (filled by the proposer, then refreshed by the assess step and after each run)
  prep?: PrepReport;
  fits?: FitReport[];
  validation?: ValidationReport;
  checks?: CriticFinding[];
  notesUsed?: string[]; // "From your notes: …" lines (hints and Claude choices that came from the notes)
  hints?: HintEntry[]; // hints the proposer added or resolved (Claude); the UI merges them into DataContext.hints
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

export interface StressPoint {
  rho: number;
  p?: number;
  p5: number;
  p95: number;
  sd: number;
}

export interface SimulationResult {
  trials: number;
  samples: Float64Array;
  stats: SummaryStats;
  probability?: number; // P(output meets target in target.direction): above → P(X > v), below → P(X <= v)
  histogram: { edges: number[]; counts: number[] }; // edges.length = counts.length + 1
  sensitivity: { label: string; rho: number }[]; // top inputs by |Spearman rho|, sorted desc (shared factor included)
  durationMs: number;
  // v2 (v2-shim: still optional; blockers in contract.md §4)
  probabilityCI?: [number, number]; // 95%
  percentileCI?: { p5: [number, number]; p50: [number, number]; p95: [number, number] }; // order-statistic 95%
  convergence?: { seMean: number; seP?: number; trialsForOnePt?: number; converged: boolean; extended: boolean };
  serviceMetrics?: {
    serviceTarget: number;
    cycleServiceLevel: number; // 1 − P(X > stock)
    expectedShort: number; // E[(X − stock)+]
    fillRate?: number; // needs orderQuantity
    reorderPoint: number; // simulated α-quantile
    reorderPointCI: [number, number];
    safetyStock: number; // reorderPoint − E[X]
    safetyStockNormal: number; // z_α σ_X (textbook comparison)
  };
  /** Correlation stress band: independent (ρ = 0) and strongly linked (ρ = 0.5), 2,000 trials each. */
  /** verdict: how much the band moves the answer (statistician's threshold); the UI words it, never recomputes it. */
  stress?: { independent: StressPoint; strong: StressPoint; verdict?: "small" | "large" };
  clipped?: Record<string, number>; // input id → share of draws that hit a bound
  dependenceNote?: string; // "inputs move together, so credit is shared"
}

export type ProgressFn = (fraction: number) => void;
