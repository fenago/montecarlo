/**
 * ModelSpec validation and helpers (owner: ai-model-proposer). Contract v2 (docs/architecture/contract.md).
 * The zod schemas mirror src/engine/types.ts and are reused by the Netlify function.
 * This module must not import other engine modules (expression.ts etc.): it has its own small identifier scan so it
 * can run in any order of build, and the critic, the proposer and the UI can all import it.
 *
 *  schemas         ModelSpec v2 (rows / variables / compound), reports, Proposal, ProposalChoice v2 (Claude)
 *  validateSpec    shape (strict: unknown fields are rejected, never patched) + meaning (columns, ranges, kinds)
 *  getAtPath / setAtPath / applyPatch (with an exact undo)
 *  defaultParameters  the §10 knob table: "How inputs behave" group, `advanced` for the rest
 */
import { z } from "zod";
import { SPEC_VERSION } from "./types";
import type { ColumnProfile, JsonValue, ModelSpec, ParameterDef, SpecPatch, VariableInput } from "./types";

// ---------- Schemas mirroring types.ts ----------

export const UnitSchema = z.enum(["currency", "number", "percent", "days", "units"]);
export const TemplateIdSchema = z.enum([
  "weighted-pipeline",
  "three-point-rollup",
  "uncertain-amount-rollup",
  "period-projection",
  "lead-time-demand",
  "matchup",
  "single-metric",
]);
const PeriodSchema = z.enum(["day", "week", "month", "quarter", "year"]);
const GranularitySchema = z.enum(["day", "week", "month", "quarter", "year", "irregular"]);
const RoleSchema = z.enum(["amount", "probability", "low", "mode", "high", "period", "quantity", "duration", "label", "group", "outcome", "actual"]);
const TrendSchema = z.enum(["none", "linear", "loglinear"]);
const ParamUncertaintySchema = z.enum(["auto", "on", "off"]);
const BoundsMeaningSchema = z.enum(["absolute", "p5-p95", "p10-p90"]);
const FitFamilySchema = z.enum(["normal", "lognormal", "triangular", "pert", "uniform", "empirical", "gamma", "studentT", "empirical-smooth"]);

const finite = z.number().finite();
const TruncateSchema = z.strictObject({ lower: finite.optional(), upper: finite.optional() });

export const DistributionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("normal"),
    mean: finite,
    sd: finite,
    truncate: TruncateSchema.optional(),
    truncateAtZero: z.boolean().optional(), // @deprecated v1 (migrateSpec → truncate)
  }),
  z.strictObject({ type: z.literal("lognormal"), mean: finite, sd: finite, truncate: TruncateSchema.optional() }),
  z.strictObject({ type: z.literal("triangular"), min: finite, mode: finite, max: finite }),
  z.strictObject({ type: z.literal("pert"), min: finite, mode: finite, max: finite }),
  z.strictObject({ type: z.literal("uniform"), min: finite, max: finite }),
  z.strictObject({
    type: z.literal("empirical"),
    column: z.string().min(1),
    smooth: z.boolean().optional(),
    discrete: z.boolean().optional(),
    truncate: TruncateSchema.optional(),
  }),
  z.strictObject({ type: z.literal("constant"), value: finite }),
  z.strictObject({ type: z.literal("gamma"), shape: finite, scale: finite, truncate: TruncateSchema.optional() }),
  z.strictObject({
    type: z.literal("studentT"),
    mean: finite,
    scale: finite,
    df: finite,
    logScale: z.boolean().optional(),
    truncate: TruncateSchema.optional(),
  }),
]);

export const DependenceSchema = z.strictObject({
  method: z.enum(["independent", "factor", "copula", "bootstrapRows"]),
  strength: finite.optional(),
  groupColumn: z.string().min(1).optional(),
  withinGroup: finite.optional(),
  matrix: z.strictObject({ ids: z.array(z.string()), spearman: z.array(z.array(finite)) }).optional(),
  source: z.enum(["data", "default", "hint", "user"]),
});

const IsoDate = z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/, "must be an ISO date (YYYY-MM or YYYY-MM-DD)");

export const RowsModelSchema = z.strictObject({
  kind: z.literal("rows"),
  labelColumn: z.string().min(1).optional(),
  amountColumn: z.string().min(1).optional(),
  probabilityColumn: z.string().min(1).optional(),
  lowColumn: z.string().min(1).optional(),
  modeColumn: z.string().min(1).optional(),
  highColumn: z.string().min(1).optional(),
  actualColumn: z.string().min(1).optional(),
  threePointShape: z.enum(["pert", "triangular"]),
  probabilityMultiplier: finite,
  dependence: DependenceSchema.optional(),
  boundsMeaning: BoundsMeaningSchema.optional(),
  estimateBias: finite.optional(),
  window: z.strictObject({ dateColumn: z.string().min(1), start: IsoDate.optional(), end: IsoDate }).optional(),
  slip: finite.optional(),
  amountNoise: z.strictObject({ cv: finite, discount: finite, source: z.enum(["data", "assumed"]) }).optional(),
  probabilityCalibration: z.enum(["as-recorded", "stage-history"]).optional(),
  amountCv: finite.optional(), // @deprecated v1 (optional since the contract flip; deleted in wave 4)
});

export const VariableInputSchema = z.strictObject({
  id: z.string(),
  label: z.string().min(1),
  column: z.string().min(1).optional(),
  dist: DistributionSchema,
  unit: UnitSchema.optional(),
  timeUnit: PeriodSchema.optional(),
  fitMode: z.union([z.enum(["auto", "manual"]), FitFamilySchema]).optional(),
  round: z.boolean().optional(),
  range: z.strictObject({ min: finite, max: finite }),
});

export const TimeSeriesSettingsSchema = z.strictObject({
  timeColumn: z.string().min(1),
  granularity: PeriodSchema,
  series: z.array(z.string()),
  trend: z.union([z.literal("auto"), TrendSchema]),
  seasonality: z.enum(["auto", "on", "off"]),
  residuals: z.enum(["bootstrap", "normal"]),
  trendUncertainty: z.boolean(),
  drift: finite.optional(),
});

export const VariablesModelSchema = z.strictObject({
  kind: z.literal("variables"),
  inputs: z.array(VariableInputSchema).min(1),
  expression: z.string().min(1),
  horizon: z.number().int(),
  periodLabel: z.string().optional(),
  aggregate: z.enum(["sum", "mean", "last", "min", "max"]),
  dependence: DependenceSchema.optional(),
  timeSeries: TimeSeriesSettingsSchema.optional(),
  paramUncertainty: ParamUncertaintySchema.optional(),
  sampling: z.enum(["independent", "bootstrapRows"]).optional(), // @deprecated v1 (migrateSpec → dependence)
});

export const CompoundModelSchema = z.strictObject({
  kind: z.literal("compound"),
  demand: VariableInputSchema,
  leadTime: VariableInputSchema,
  timeColumn: z.string().min(1).optional(),
  dailyMethod: z.enum(["iid", "block", "ar1"]),
  reviewPeriod: finite.optional(),
  orderQuantity: finite.optional(),
  serviceTarget: finite,
  paramUncertainty: ParamUncertaintySchema,
  dependence: DependenceSchema.optional(),
});

export const ModelDefSchema = z.discriminatedUnion("kind", [RowsModelSchema, VariablesModelSchema, CompoundModelSchema]);

export const ParameterDefSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  help: z.string().optional(),
  group: z.string().optional(),
  advanced: z.boolean().optional(),
  kind: z.enum(["slider", "number", "select", "toggle"]),
  bind: z.string().min(1),
  min: finite.optional(),
  max: finite.optional(),
  step: finite.optional(),
  options: z.array(z.strictObject({ value: z.string(), label: z.string() })).optional(),
  format: z.enum(["currency", "number", "percent", "days", "units", "multiplier", "integer"]).optional(),
});

// ---------- Data context (prep, hints) ----------

const MissingRuleSchema = z.enum(["auto", "exclude-from-fit", "drop-row", "impute-median", "interpolate", "zero"]);
const OutlierRuleSchema = z.enum(["keep", "cap", "exclude"]);

export const PrepOptionsSchema = z.strictObject({
  missing: MissingRuleSchema,
  outliers: OutlierRuleSchema,
  capPercentiles: z.tuple([finite, finite]).optional(),
  duplicates: z.enum(["auto", "drop", "keep"]),
  columns: z
    .record(
      z.string(),
      z.strictObject({
        missing: MissingRuleSchema.optional(),
        outliers: OutlierRuleSchema.optional(),
        excludeRows: z.array(z.number().int().nonnegative()).optional(),
        scale: z.enum(["auto", "fraction", "percent"]).optional(),
      }),
    )
    .optional(),
});

const CondValue = z.union([z.string(), finite, z.tuple([z.union([z.string(), finite]), z.union([z.string(), finite])])]);
export const CondSchema = z.strictObject({ column: z.string(), op: z.enum(["=", "<", "<=", ">", ">=", "between"]), value: CondValue });

const HintMeta = {
  id: z.string().min(1),
  text: z.string(),
  source: z.enum(["chip", "notes", "claude", "data"]),
  chip: z.enum(["rowIsPeriod", "rowIsItem", "oneOffSpike", "growsOverTime", "seasonal", "cantBeNegative", "moveTogether", "optimistic", "recentMatters"]).optional(),
  evidence: z.string().optional(),
  dismissed: z.boolean().optional(),
  applied: z.boolean().optional(),
  note: z.string().optional(),
};
const opt = z.string().min(1).optional();
/** ContextHint kinds (types.ts), each with the HintEntry fields. */
export const HintEntrySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("rowMeaning"), is: z.enum(["period", "item"]), noun: z.string().optional(), period: PeriodSchema.optional(), ...HintMeta }),
  z.strictObject({ kind: z.literal("exclude"), where: CondSchema, column: opt, ...HintMeta }),
  z.strictObject({ kind: z.literal("adjust"), column: z.string(), where: CondSchema, delta: finite, ...HintMeta }),
  z.strictObject({ kind: z.literal("outliers"), action: z.enum(["cap", "exclude"]), column: opt, ...HintMeta }),
  z.strictObject({ kind: z.literal("trend"), expect: z.enum(["growth", "decline", "none"]), ...HintMeta }),
  z.strictObject({ kind: z.literal("seasonality"), on: z.boolean(), ...HintMeta }),
  z.strictObject({ kind: z.literal("drift"), column: opt, ratePerYear: finite, from: z.string().optional(), ...HintMeta }),
  z.strictObject({ kind: z.literal("level"), column: z.string(), factor: finite.optional(), delta: finite.optional(), from: z.string().optional(), ...HintMeta }),
  z.strictObject({
    kind: z.literal("correlate"),
    group: opt,
    columns: z.array(z.string()).optional(),
    strength: z.union([z.enum(["low", "medium", "high"]), finite]),
    ...HintMeta,
  }),
  z.strictObject({ kind: z.literal("independent"), columns: z.array(z.string()).optional(), ...HintMeta }),
  z.strictObject({ kind: z.literal("window"), end: z.string(), start: z.string().optional(), ...HintMeta }),
  z.strictObject({ kind: z.literal("bounds"), column: opt, min: finite.optional(), max: finite.optional(), ...HintMeta }),
  z.strictObject({ kind: z.literal("bias"), column: opt, factor: finite, ...HintMeta }),
  z.strictObject({ kind: z.literal("meaning"), column: opt, value: z.enum(["absolute", "p5-p95", "p10-p90", "flow", "stock", "missing-is-zero"]), ...HintMeta }),
  z.strictObject({ kind: z.literal("asOf"), date: z.string(), ...HintMeta }),
  z.strictObject({ kind: z.literal("recency"), halfLifePeriods: finite.optional(), ...HintMeta }),
  z.strictObject({ kind: z.literal("unit"), column: opt, unit: UnitSchema, currencySymbol: z.string().max(4).optional(), ...HintMeta }),
]);

export const SpecContextSchema = z.strictObject({ asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), hints: z.array(HintEntrySchema) });

export const ModelSpecSchema = z.strictObject({
  version: z.number().int(),
  template: TemplateIdSchema,
  title: z.string().min(1),
  explanation: z.string().min(1),
  assumptions: z.array(z.string()),
  model: ModelDefSchema,
  output: z.strictObject({ label: z.string().min(1), unit: UnitSchema, currencySymbol: z.string().min(1).max(4).optional() }),
  target: z
    .strictObject({ value: finite, direction: z.enum(["above", "below"]), label: z.string().optional() })
    .optional(),
  trials: z.number().int(),
  seed: z.number().int(),
  parameters: z.array(ParameterDefSchema),
  prep: PrepOptionsSchema.optional(),
  context: SpecContextSchema.optional(),
  autoTrials: z.boolean().optional(),
});

// ---------- Reports (derived; carried on the Proposal) ----------

const Cell = z.union([z.string(), z.number(), z.null()]);
export const PrepReportSchema = z.strictObject({
  rowsIn: finite,
  rowsUsed: finite,
  excluded: z.array(
    z.strictObject({
      row: finite,
      column: z.string().optional(),
      reason: z.enum(["missing", "duplicate", "outlier", "invalid", "hint", "window", "user", "aggregated"]),
      expectedImpact: finite.optional(),
    }),
  ),
  changed: z.array(
    z.strictObject({
      row: finite,
      column: z.string(),
      from: Cell,
      to: finite,
      reason: z.enum(["imputed-median", "imputed-group-median", "interpolated", "capped", "rescaled", "adjusted", "swapped", "zero", "aggregated"]),
      hint: z.string().optional(),
    }),
  ),
  outliers: z.array(z.strictObject({ row: finite, column: z.string(), value: finite, z: finite, extreme: z.boolean(), action: OutlierRuleSchema })),
  duplicates: z.array(z.strictObject({ row: finite, firstRow: finite, exact: z.boolean(), action: z.enum(["drop", "keep"]) })),
  discrete: z.array(z.string()),
  timeColumn: z.string().optional(),
  granularity: GranularitySchema.optional(),
  regular: z.boolean().optional(),
  calendar: z.boolean().optional(),
});

const VerdictSchema = z.enum(["good", "fair", "poor", "untested"]);
export const FitReportSchema = z.strictObject({
  id: z.string(),
  label: z.string(),
  column: z.string().optional(),
  source: z.enum(["data", "estimates", "fixed", "assumed"]),
  n: finite,
  dist: DistributionSchema.optional(),
  chosenBecause: z.string(),
  aicc: z.record(z.string(), z.number()).optional(),
  gof: z.strictObject({ ad: z.number().optional(), ks: z.number().optional(), p: z.number().optional(), verdict: VerdictSchema }),
  paramUncertainty: z.boolean(),
  round: z.boolean().optional(),
  alternatives: z.array(z.strictObject({ dist: DistributionSchema, verdict: VerdictSchema, deltaAicc: z.number().optional() })),
  histogram: z.strictObject({ edges: z.array(z.number()), counts: z.array(z.number()) }).optional(),
  series: z
    .strictObject({
      trend: TrendSchema,
      slopePerPeriod: z.number(),
      tStat: z.number().optional(),
      seasonality: z.boolean(),
      seasonalFactors: z.array(z.number()).optional(),
      seasonalP: z.number().optional(),
      ar1: z.number().optional(),
      n: z.number(),
      reason: z.string(),
    })
    .optional(),
  warnings: z.array(z.string()),
});

export const ValidationReportSchema = z.strictObject({
  grade: z.enum(["A", "B", "C"]),
  reasons: z.array(z.strictObject({ ok: z.boolean(), text: z.string() })),
  holdout: z
    .strictObject({
      hVal: z.number(),
      periodLabel: z.string(),
      mape: z.number(),
      wape: z.number().optional(),
      mase: z.number(),
      coverage80: z.number(),
      coverage95: z.number(),
      hits80: z.number(),
      pitTotal: z.number(),
      verdict: z.enum(["asExpected", "tooNarrow", "tooWide"]),
      rollingOrigins: z.number().optional(),
      baselines: z.strictObject({
        naive: z.strictObject({ mape: z.number(), mase: z.number() }),
        iid: z.strictObject({ mape: z.number(), mase: z.number() }),
      }),
    })
    .optional(),
  holdoutSkipped: z.string().optional(),
  calibration: z.strictObject({ brier: z.number().optional(), bias: z.number().optional(), rangeCoverage: z.number().optional() }).optional(),
});

const SpecPatchSchema = z.array(z.strictObject({ path: z.string(), value: z.unknown() }));
export const CriticFindingSchema = z.strictObject({
  id: z.string(),
  key: z.string(),
  severity: z.enum(["fix", "info"]),
  caps: z.enum(["B", "C"]).optional(),
  message: z.string(),
  inputs: z.array(z.string()).optional(),
  fixes: z.array(z.strictObject({ label: z.string(), patch: SpecPatchSchema })).optional(),
  needsResult: z.boolean().optional(),
});

export const ProposalSchema = z.strictObject({
  spec: ModelSpecSchema,
  confidence: z.enum(["high", "medium", "low"]),
  alternatives: z.array(z.string()),
  source: z.enum(["heuristic", "claude"]),
  notes: z.array(z.string()).optional(),
  prep: PrepReportSchema.optional(),
  fits: z.array(FitReportSchema).optional(),
  validation: ValidationReportSchema.optional(),
  checks: z.array(CriticFindingSchema).optional(),
  notesUsed: z.array(z.string()).optional(),
  hints: z.array(HintEntrySchema).optional(),
});

const NumericStatsSchema = z.object({
  count: finite,
  min: finite,
  max: finite,
  mean: finite,
  sd: finite,
  p5: finite,
  p25: finite,
  p50: finite,
  p75: finite,
  p95: finite,
  skew: finite,
});

/** Lenient schema for profiles arriving at the Netlify function (unknown keys are dropped, v2 fields kept). */
export const ColumnProfileSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(["number", "currency", "percent", "probability", "date", "category", "text", "id"]),
  count: finite,
  missing: finite,
  distinct: finite,
  numeric: NumericStatsSchema.optional(),
  topValues: z.array(z.object({ value: z.string(), count: finite })).optional(),
  roles: z.array(RoleSchema),
  sample: z.array(z.union([z.string(), z.number(), z.null()])),
  discrete: z.boolean().optional(),
  nonNumeric: finite.optional(),
  robustOutliers: finite.optional(),
  scaleMix: z.object({ fractions: finite, percents: finite, invalid: finite }).optional(),
  granularity: GranularitySchema.optional(),
  regular: z.boolean().optional(),
  calendar: z.boolean().optional(),
  unit: UnitSchema.optional(),
});

// ---------- What Claude returns (ProposalChoice v2) ----------

/**
 * A hint as Claude returns it: every field required-but-nullable (simple JSON schema). `evidence` is the quoted
 * phrase from the user's notes (or question); the server drops hints whose evidence isn't there.
 */
const nul = <T extends z.ZodType>(t: T) => t.nullable();
const ChoiceCond = z.object({
  column: z.string(),
  op: z.enum(["=", "<", "<=", ">", ">=", "between"]),
  value: z.union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))]),
});
const cm = { text: z.string(), evidence: z.string() };
export const ChoiceHintSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rowMeaning"), is: z.enum(["period", "item"]), noun: nul(z.string()), period: nul(PeriodSchema), ...cm }),
  z.object({ kind: z.literal("exclude"), where: ChoiceCond, column: nul(z.string()), ...cm }),
  z.object({ kind: z.literal("adjust"), column: z.string(), where: ChoiceCond, delta: z.number(), ...cm }),
  z.object({ kind: z.literal("outliers"), action: z.enum(["cap", "exclude"]), column: nul(z.string()), ...cm }),
  z.object({ kind: z.literal("trend"), expect: z.enum(["growth", "decline", "none"]), ...cm }),
  z.object({ kind: z.literal("seasonality"), on: z.boolean(), ...cm }),
  z.object({ kind: z.literal("drift"), column: nul(z.string()), ratePerYear: z.number(), from: nul(z.string()), ...cm }),
  z.object({ kind: z.literal("level"), column: z.string(), factor: nul(z.number()), delta: nul(z.number()), from: nul(z.string()), ...cm }),
  z.object({ kind: z.literal("correlate"), group: nul(z.string()), columns: nul(z.array(z.string())), strength: z.enum(["low", "medium", "high"]), ...cm }),
  z.object({ kind: z.literal("independent"), columns: nul(z.array(z.string())), ...cm }),
  z.object({ kind: z.literal("window"), end: z.string(), start: nul(z.string()), ...cm }),
  z.object({ kind: z.literal("bounds"), column: nul(z.string()), min: nul(z.number()), max: nul(z.number()), ...cm }),
  z.object({ kind: z.literal("bias"), column: nul(z.string()), factor: z.number(), ...cm }),
  z.object({ kind: z.literal("meaning"), column: nul(z.string()), value: z.enum(["absolute", "p5-p95", "p10-p90", "flow", "stock", "missing-is-zero"]), ...cm }),
  z.object({ kind: z.literal("asOf"), date: z.string(), ...cm }),
  z.object({ kind: z.literal("unit"), column: nul(z.string()), unit: UnitSchema, currencySymbol: nul(z.string()), ...cm }),
]);
export type ChoiceHint = z.infer<typeof ChoiceHintSchema>;

export const CHOICE_DISTRIBUTIONS = ["auto", "normal", "lognormal", "gamma", "pert", "triangular", "uniform", "empirical", "empirical-smoothed"] as const;

/**
 * What Claude returns (structured output): only the judgement calls. The server turns it into a full ModelSpec with
 * the same builder the heuristic uses (`buildProposalFromChoice`). Every field is required-but-nullable so the JSON
 * schema stays simple.
 */
export const ProposalChoiceSchema = z.object({
  template: TemplateIdSchema,
  title: z.string(),
  explanation: z.string(),
  assumptions: z.array(z.string()),
  columns: z.object({
    label: z.string().nullable(),
    amount: z.string().nullable(),
    probability: z.string().nullable(),
    low: z.string().nullable(),
    mode: z.string().nullable(),
    high: z.string().nullable(),
  }),
  inputs: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      column: z.string(),
      distribution: z.enum(CHOICE_DISTRIBUTIONS),
    }),
  ),
  expression: z.string().nullable(),
  horizon: z.number().nullable(),
  periodLabel: z.string().nullable(),
  aggregate: z.enum(["sum", "mean", "last", "min", "max"]).nullable(),
  output: z.object({ label: z.string(), unit: UnitSchema }),
  target: z
    .object({ value: z.number(), direction: z.enum(["above", "below"]), label: z.string().nullable() })
    .nullable(),
  /** Only for template "matchup": which columns hold team / points scored / points allowed, and the two teams. */
  matchup: z
    .object({
      teamColumn: z.string(),
      pointsFor: z.string(),
      pointsAgainst: z.string(),
      teamA: z.string(),
      teamB: z.string(),
    })
    .nullable(),
  confidence: z.enum(["high", "medium", "low"]),
  alternatives: z.array(z.string()),
  // v2 (each null = "use the built-in default")
  hints: z.array(ChoiceHintSchema),
  timeSeries: z.object({ trend: z.enum(["auto", "none", "linear", "loglinear"]), seasonality: z.enum(["auto", "on", "off"]) }).nullable(),
  dependence: z.object({ strength: z.number().nullable(), groupColumn: z.string().nullable() }).nullable(),
  window: z.object({ start: z.string().nullable(), end: z.string() }).nullable(),
  boundsMeaning: BoundsMeaningSchema.nullable(),
  aggregateKind: z.enum(["flow", "stock"]).nullable(),
});
type ChoiceFull = z.infer<typeof ProposalChoiceSchema>;
type ChoiceV2Keys = "hints" | "timeSeries" | "dependence" | "window" | "boundsMeaning" | "aggregateKind";
/** The v2 fields are optional in TypeScript so v1-shaped producers (the sports choice) still compile. */
export type ProposalChoice = Omit<ChoiceFull, ChoiceV2Keys> & Partial<Pick<ChoiceFull, ChoiceV2Keys>>;

// ---------- Paths ----------

function splitPath(path: string): string[] {
  return path.split(".").filter((p) => p.length > 0);
}

/** Read a value by dot path ("model.amountNoise.cv", "model.inputs.0.dist.mean"). Undefined when missing. */
export function getAtPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of splitPath(path)) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** Immutable set by dot path: returns a structural copy; untouched branches are shared. */
export function setAtPath<T>(obj: T, path: string, value: unknown): T {
  const keys = splitPath(path);
  if (keys.length === 0) return value as T;
  const rec = (node: unknown, i: number): unknown => {
    const key = keys[i];
    const isIndex = /^\d+$/.test(key);
    let copy: Record<string, unknown> | unknown[];
    if (Array.isArray(node)) copy = node.slice();
    else if (node !== null && typeof node === "object") copy = { ...(node as Record<string, unknown>) };
    else copy = isIndex ? [] : {};
    const child = (copy as Record<string, unknown>)[key];
    (copy as Record<string, unknown>)[key] = i === keys.length - 1 ? value : rec(child, i + 1);
    return copy;
  };
  return rec(obj, 0) as T;
}

/** Immutable delete by dot path (array elements are removed). Missing paths return the input unchanged. */
export function deleteAtPath<T>(obj: T, path: string): T {
  const keys = splitPath(path);
  if (keys.length === 0 || getAtPath(obj, path) === undefined) return obj;
  const rec = (node: unknown, i: number): unknown => {
    const key = keys[i];
    if (Array.isArray(node)) {
      const copy = node.slice();
      if (i === keys.length - 1) copy.splice(Number(key), 1);
      else copy[Number(key)] = rec(copy[Number(key)], i + 1);
      return copy;
    }
    const copy = { ...(node as Record<string, unknown>) };
    if (i === keys.length - 1) delete copy[key];
    else copy[key] = rec(copy[key], i + 1);
    return copy;
  };
  return rec(obj, 0) as T;
}

const cloneJson = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/**
 * Apply a SpecPatch (each op sets a dot path; `value: undefined` deletes it). Never mutates `spec`.
 * `undo` is the inverse patch: applying it to the result restores a spec deep-equal to the input. When an op creates
 * missing ancestors (e.g. `prep.columns.amount.missing` on a spec without `prep.columns`), the undo deletes the
 * shallowest created ancestor, so no empty objects are left behind.
 */
export function applyPatch(spec: ModelSpec, patch: SpecPatch): { spec: ModelSpec; undo: SpecPatch } {
  let cur: ModelSpec = spec;
  const undo: SpecPatch = [];
  for (const op of patch) {
    const keys = splitPath(op.path);
    if (keys.length === 0) continue;
    let inverse: SpecPatch[number] | undefined;
    for (let i = 1; i <= keys.length; i++) {
      const prefix = keys.slice(0, i).join(".");
      const v = getAtPath(cur, prefix);
      if (v === undefined) {
        inverse = { path: prefix, value: undefined };
        break;
      }
      if (i < keys.length && (v === null || typeof v !== "object")) {
        inverse = { path: prefix, value: cloneJson(v) as JsonValue }; // a scalar is replaced by an object
        break;
      }
    }
    if (!inverse) inverse = { path: op.path, value: cloneJson(getAtPath(cur, op.path)) as JsonValue };
    undo.push(inverse);
    cur = op.value === undefined ? deleteAtPath(cur, op.path) : setAtPath(cur, op.path, cloneJson(op.value));
  }
  return { spec: cur, undo: undo.reverse() };
}

// ---------- Expression scan ----------

export const EXPRESSION_FUNCTIONS = ["min", "max", "abs"] as const;
export const INPUT_ID_RE = /^[a-z_][a-z0-9_]*$/;

/** Returns readable problems with an expression; [] when it only uses allowed tokens and balanced parens. */
export function checkExpression(expr: string, allowedIds: string[]): string[] {
  const errors: string[] = [];
  const allowed = new Set(allowedIds);
  const fns = new Set<string>(EXPRESSION_FUNCTIONS);
  const tokenRe = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/(),]))/y;
  let depth = 0;
  let pos = 0;
  let sawOperand = false;
  while (pos < expr.length) {
    if (/^\s*$/.test(expr.slice(pos))) break;
    tokenRe.lastIndex = pos;
    const m = tokenRe.exec(expr);
    if (!m) {
      errors.push(`Expression has an unexpected character at position ${pos + 1}: "${expr.slice(pos).trim()[0]}"`);
      return errors;
    }
    pos = tokenRe.lastIndex;
    if (m[1] !== undefined) sawOperand = true;
    else if (m[2] !== undefined) {
      const id = m[2];
      const next = expr.slice(pos).trimStart()[0];
      if (fns.has(id)) {
        if (next !== "(") errors.push(`Function "${id}" must be followed by "(".`);
      } else if (!allowed.has(id)) {
        errors.push(`Expression uses "${id}", which is not one of the inputs (${allowedIds.join(", ") || "none"}).`);
      } else sawOperand = true;
    } else if (m[3] === "(") depth++;
    else if (m[3] === ")") {
      depth--;
      if (depth < 0) {
        errors.push("Expression has a closing bracket without an opening one.");
        return errors;
      }
    }
  }
  if (depth > 0) errors.push("Expression has an unclosed bracket.");
  if (!sawOperand) errors.push("Expression must reference at least one input or number.");
  return errors;
}

// ---------- Validation ----------

export const MAX_EXPLANATION_WORDS = 80;
export const TRIALS_MIN = 100;
export const TRIALS_MAX = 200_000;
export const MAX_STRENGTH = 0.95;

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

function checkDistribution(d: z.infer<typeof DistributionSchema>, where: string, columns: Set<string>, errors: string[]) {
  const t = "truncate" in d ? d.truncate : undefined;
  if (t && t.lower !== undefined && t.upper !== undefined && !(t.lower < t.upper)) errors.push(`${where}.truncate: lower must be below upper.`);
  switch (d.type) {
    case "normal":
    case "lognormal":
      if (d.sd < 0) errors.push(`${where}: sd must be ≥ 0.`);
      if (d.type === "lognormal" && d.mean <= 0) errors.push(`${where}: a lognormal needs a positive mean.`);
      break;
    case "triangular":
    case "pert":
      if (!(d.min <= d.mode && d.mode <= d.max)) errors.push(`${where}: needs min ≤ mode ≤ max.`);
      if (d.min === d.max) errors.push(`${where}: min and max must differ.`);
      break;
    case "uniform":
      if (!(d.min < d.max)) errors.push(`${where}: needs min < max.`);
      break;
    case "empirical":
      if (!columns.has(d.column)) errors.push(`${where}: column "${d.column}" is not in the data.`);
      if (d.smooth && d.discrete) errors.push(`${where}: a replay can't be both smoothed and whole-number.`);
      break;
    case "constant":
      break;
    case "gamma":
      if (!(d.shape > 0) || !(d.scale > 0)) errors.push(`${where}: a gamma needs a positive shape and scale.`);
      break;
    case "studentT":
      if (!(d.scale > 0)) errors.push(`${where}: scale must be > 0.`);
      if (!(d.df > 0)) errors.push(`${where}: df must be > 0.`);
      break;
  }
}

type Dep = z.infer<typeof DependenceSchema>;

function checkDependence(
  dep: Dep | undefined,
  where: string,
  allowed: Dep["method"][],
  ids: Set<string> | null,
  needColumn: (c: string | undefined, f: string, numeric: boolean) => void,
  errors: string[],
) {
  if (!dep) return;
  if (!allowed.includes(dep.method)) errors.push(`${where}.method: "${dep.method}" isn't available here (use ${allowed.join(", ")}).`);
  if (dep.strength !== undefined && !(dep.strength >= 0 && dep.strength <= MAX_STRENGTH))
    errors.push(`${where}.strength: must be between 0 and ${MAX_STRENGTH}.`);
  if (dep.withinGroup !== undefined) {
    if (!(dep.withinGroup >= 0 && dep.withinGroup <= MAX_STRENGTH)) errors.push(`${where}.withinGroup: must be between 0 and ${MAX_STRENGTH}.`);
    if (dep.withinGroup < (dep.strength ?? 0)) errors.push(`${where}.withinGroup: must be at least the overall strength.`);
    if (dep.groupColumn === undefined) errors.push(`${where}.withinGroup: needs a groupColumn.`);
  }
  if (dep.groupColumn !== undefined) {
    if (ids !== null) errors.push(`${where}.groupColumn: only rows models group rows.`);
    else needColumn(dep.groupColumn, `${where}.groupColumn`, false);
  }
  if (dep.matrix) {
    const { ids: mids, spearman } = dep.matrix;
    if (ids === null) errors.push(`${where}.matrix: rows models use a strength, not a matrix.`);
    else for (const id of mids) if (!ids.has(id)) errors.push(`${where}.matrix: "${id}" is not one of the inputs.`);
    if (new Set(mids).size !== mids.length) errors.push(`${where}.matrix: an input appears twice.`);
    const k = mids.length;
    if (spearman.length !== k || spearman.some((r) => r.length !== k)) errors.push(`${where}.matrix: must be ${k} × ${k}.`);
    else
      for (let i = 0; i < k; i++)
        for (let j = 0; j < k; j++) {
          const v = spearman[i][j];
          if (i === j && Math.abs(v - 1) > 1e-9) errors.push(`${where}.matrix: the diagonal must be 1.`);
          if (!(v >= -1 && v <= 1)) errors.push(`${where}.matrix: entries must be between −1 and 1.`);
          if (Math.abs(v - spearman[j][i]) > 1e-9) errors.push(`${where}.matrix: must be symmetric.`);
        }
  }
}

export function validateSpec(
  spec: unknown,
  profiles: ColumnProfile[],
): { ok: true; spec: ModelSpec } | { ok: false; errors: string[] } {
  const parsed = ModelSpecSchema.safeParse(spec);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.length ? i.path.join(".") : "spec"}: ${i.message}`),
    };
  }
  const s = parsed.data as ModelSpec;
  const errors: string[] = [];
  const byName = new Map(profiles.map((p) => [p.name, p]));
  const columns = new Set(byName.keys());

  const needColumn = (col: string | undefined, field: string, numeric: boolean) => {
    if (col === undefined) return;
    const p = byName.get(col);
    if (!p) errors.push(`${field}: column "${col}" is not in the data.`);
    else if (numeric && !p.numeric) errors.push(`${field}: column "${col}" has no numbers.`);
  };
  const needTimeColumn = (col: string, field: string) => {
    const p = byName.get(col);
    if (!p) errors.push(`${field}: column "${col}" is not in the data.`);
    else if (p.type !== "date" && !p.roles.includes("period")) errors.push(`${field}: column "${col}" isn't a date or period column.`);
  };
  const checkInput = (inp: VariableInput, where: string, ids: Set<string> | null) => {
    if (!INPUT_ID_RE.test(inp.id)) errors.push(`${where}.id: "${inp.id}" must look like lower_snake_case.`);
    if (EXPRESSION_FUNCTIONS.includes(inp.id as (typeof EXPRESSION_FUNCTIONS)[number]))
      errors.push(`${where}.id: "${inp.id}" is a reserved function name.`);
    if (ids) {
      if (ids.has(inp.id)) errors.push(`${where}.id: "${inp.id}" is used twice.`);
      ids.add(inp.id);
    }
    needColumn(inp.column, `${where}.column`, true);
    checkDistribution(inp.dist, `${where}.dist`, columns, errors);
    if (!(inp.range.min < inp.range.max)) errors.push(`${where}.range: min must be below max.`);
    if (inp.fitMode !== undefined && inp.fitMode !== "manual" && inp.column === undefined)
      errors.push(`${where}.fitMode: only an input with a column can be refitted (use "manual").`);
  };
  const inRange = (v: number | undefined, lo: number, hi: number, field: string) => {
    if (v !== undefined && !(v >= lo && v <= hi)) errors.push(`${field}: must be between ${lo} and ${hi}.`);
  };

  if (s.version !== SPEC_VERSION) errors.push(`version: expected ${SPEC_VERSION}, got ${s.version}.`);
  if (wordCount(s.explanation) > MAX_EXPLANATION_WORDS)
    errors.push(`explanation: must be at most ${MAX_EXPLANATION_WORDS} words (has ${wordCount(s.explanation)}).`);
  if (s.trials < TRIALS_MIN || s.trials > TRIALS_MAX) errors.push(`trials: must be between ${TRIALS_MIN} and ${TRIALS_MAX}.`);

  const m = s.model;
  if (m.kind === "rows") {
    needColumn(m.labelColumn, "model.labelColumn", false);
    needColumn(m.amountColumn, "model.amountColumn", true);
    needColumn(m.probabilityColumn, "model.probabilityColumn", true);
    needColumn(m.lowColumn, "model.lowColumn", true);
    needColumn(m.modeColumn, "model.modeColumn", true);
    needColumn(m.highColumn, "model.highColumn", true);
    needColumn(m.actualColumn, "model.actualColumn", true);
    const triple = [m.lowColumn, m.modeColumn, m.highColumn].filter((c) => c !== undefined).length;
    if (triple !== 0 && triple !== 3) errors.push("model: low, mode and high columns must be set together.");
    if (triple === 0 && m.amountColumn === undefined)
      errors.push("model: a rows model needs an amount column or a low/mode/high triple.");
    if (m.amountCv !== undefined && (m.amountCv < 0 || m.amountCv > 5)) errors.push("model.amountCv: must be between 0 and 5.");
    if (m.probabilityMultiplier < 0 || m.probabilityMultiplier > 10)
      errors.push("model.probabilityMultiplier: must be between 0 and 10.");
    checkDependence(m.dependence, "model.dependence", ["independent", "factor"], null, needColumn, errors);
    inRange(m.estimateBias, 0.5, 2, "model.estimateBias");
    inRange(m.slip, 0, 0.5, "model.slip");
    if (m.amountNoise) {
      inRange(m.amountNoise.cv, 0, 5, "model.amountNoise.cv");
      inRange(m.amountNoise.discount, 0, 0.9, "model.amountNoise.discount");
    }
    if (m.window) {
      needTimeColumn(m.window.dateColumn, "model.window.dateColumn");
      if (m.window.start !== undefined && m.window.start > m.window.end) errors.push("model.window: start must not be after end.");
    }
    if (m.probabilityCalibration === "stage-history" && !profiles.some((p) => p.roles.includes("outcome")))
      errors.push("model.probabilityCalibration: stage-history needs a won/lost outcome column.");
  } else if (m.kind === "compound") {
    checkInput(m.demand, "model.demand", null);
    checkInput(m.leadTime, "model.leadTime", null);
    if (m.demand.id === m.leadTime.id) errors.push("model.leadTime.id: must differ from the demand id.");
    if (m.timeColumn !== undefined) needTimeColumn(m.timeColumn, "model.timeColumn");
    if (m.dailyMethod !== "iid" && m.demand.column === undefined) errors.push(`model.dailyMethod: "${m.dailyMethod}" replays daily history, so demand needs a column.`);
    if (m.dailyMethod === "block" && m.timeColumn === undefined) errors.push("model.dailyMethod: block replay needs a timeColumn.");
    inRange(m.serviceTarget, 0.5, 0.999, "model.serviceTarget");
    if (m.reviewPeriod !== undefined && !(m.reviewPeriod >= 0 && m.reviewPeriod <= 365)) errors.push("model.reviewPeriod: must be between 0 and 365 days.");
    if (m.orderQuantity !== undefined && !(m.orderQuantity > 0)) errors.push("model.orderQuantity: must be above 0.");
    checkDependence(m.dependence, "model.dependence", ["independent", "copula"], new Set([m.demand.id, m.leadTime.id]), needColumn, errors);
  } else {
    const ids = new Set<string>();
    m.inputs.forEach((inp, i) => checkInput(inp, `model.inputs.${i}`, ids));
    errors.push(...checkExpression(m.expression, [...ids]).map((e) => `model.expression: ${e}`));
    if (m.horizon < 1 || m.horizon > 1000) errors.push("model.horizon: must be between 1 and 1000.");
    // v2 reads dependence; v1 sampling (accepted for unmigrated saved specs) is the fallback.
    const method = m.dependence?.method ?? m.sampling ?? "independent";
    if (s.template === "matchup" && method !== "independent")
      errors.push("model.dependence: a matchup draws each team's score on its own, so it must be independent.");
    if (method === "bootstrapRows" && !m.inputs.some((i) => i.column !== undefined))
      errors.push("model.dependence: replaying whole rows needs at least one input with a column.");
    checkDependence(m.dependence, "model.dependence", ["independent", "copula", "bootstrapRows"], ids, needColumn, errors);
    if (m.dependence && m.sampling !== undefined) errors.push("model.sampling: superseded by model.dependence; set only one.");
    const ts = m.timeSeries;
    if (ts) {
      needTimeColumn(ts.timeColumn, "model.timeSeries.timeColumn");
      if (ts.series.length === 0) errors.push("model.timeSeries.series: name at least one input.");
      for (const id of ts.series) {
        const inp = m.inputs.find((x) => x.id === id);
        if (!inp) errors.push(`model.timeSeries.series: "${id}" is not one of the inputs.`);
        else if (inp.column === undefined) errors.push(`model.timeSeries.series: "${id}" has no column to project.`);
      }
      if (new Set(ts.series).size !== ts.series.length) errors.push("model.timeSeries.series: an input appears twice.");
      inRange(ts.drift, -0.5, 0.5, "model.timeSeries.drift");
    }
  }

  if (s.prep?.columns) for (const c of Object.keys(s.prep.columns)) if (!columns.has(c)) errors.push(`prep.columns: column "${c}" is not in the data.`);
  if (s.prep?.capPercentiles) {
    const [lo, hi] = s.prep.capPercentiles;
    if (!(lo >= 0 && lo < hi && hi <= 100)) errors.push("prep.capPercentiles: needs 0 ≤ low < high ≤ 100.");
  }
  if (s.output.currencySymbol !== undefined && s.output.unit !== "currency") errors.push("output.currencySymbol: only a money result has a currency symbol.");

  const paramIds = new Set<string>();
  s.parameters.forEach((p: ParameterDef, i) => {
    const where = `parameters.${i}`;
    if (paramIds.has(p.id)) errors.push(`${where}.id: "${p.id}" is used twice.`);
    paramIds.add(p.id);
    const v = getAtPath(s, p.bind);
    if (v === undefined || v === null || typeof v === "object")
      errors.push(`${where}.bind: "${p.bind}" does not point at a value in the spec.`);
    if (p.kind === "slider" && (p.min === undefined || p.max === undefined))
      errors.push(`${where}: a slider needs min and max.`);
    if (p.min !== undefined && p.max !== undefined && !(p.min < p.max)) errors.push(`${where}: min must be below max.`);
    if (p.kind === "select" && (!p.options || p.options.length === 0)) errors.push(`${where}: a select needs options.`);
    if (p.kind === "toggle" && typeof v !== "boolean" && v !== undefined)
      errors.push(`${where}: a toggle must bind to true/false.`);
  });

  return errors.length ? { ok: false, errors } : { ok: true, spec: s };
}

// ---------- Default parameters ----------

export const BEHAVE_GROUP = "How inputs behave";

/**
 * The knobs for a spec (robust-modeling.md §10). Shown by default: target, trials, the template's main knobs and the
 * "How inputs behave" group (correlation, limited data, growth, seasonal); everything else is `advanced`.
 * A knob is emitted only when the field it binds to exists in the spec. Matchup specs (and the college-football rating
 * specs, whose inputs have no columns) keep exactly their v1 knobs.
 */
export function defaultParameters(spec: ModelSpec): ParameterDef[] {
  const params: ParameterDef[] = [
    {
      id: "trials",
      label: "Trials",
      help: "How many simulated futures to run. More gives a smoother picture but takes longer.",
      group: "Simulation",
      kind: "slider",
      bind: "trials",
      min: 1000,
      max: 100000,
      step: 1000,
      format: "integer",
    },
  ];
  if (spec.target) {
    params.push({
      id: "target",
      label: spec.template === "matchup" ? "Winning margin to beat" : (spec.target.label ?? "Target"),
      help:
        spec.target.direction === "above"
          ? "We report the chance the result ends up above this number."
          : "We report the chance the result ends up at or below this number.",
      group: "Goal",
      kind: "number",
      bind: "target.value",
      format: spec.output.unit,
    });
  }
  const m = spec.model;
  const has = (path: string) => {
    const v = getAtPath(spec, path);
    return v !== undefined && v !== null && typeof v !== "object";
  };
  const sports = spec.template === "matchup" || (m.kind === "variables" && !m.inputs.some((i) => i.column !== undefined));
  const push = (p: ParameterDef) => {
    if (has(p.bind)) params.push(p);
  };
  const strengthKnob = (help: string) =>
    push({
      id: "correlation",
      label: "How strongly they move together",
      help,
      group: BEHAVE_GROUP,
      kind: "slider",
      bind: "model.dependence.strength",
      min: 0,
      max: MAX_STRENGTH,
      step: 0.05,
      format: "number",
    });
  const paramUncKnob = () =>
    push({
      id: "paramUncertainty",
      label: "Account for limited data",
      help: "With few values, even the average is uncertain. On widens the range to reflect that. Recommended under 30 values.",
      group: BEHAVE_GROUP,
      kind: "select",
      bind: "model.paramUncertainty",
      options: [
        { value: "auto", label: "Auto (on under 30 values)" },
        { value: "on", label: "On" },
        { value: "off", label: "Off" },
      ],
    });

  if (m.kind === "rows") {
    const threePoint = m.lowColumn !== undefined && m.modeColumn !== undefined && m.highColumn !== undefined;
    const noun = spec.template === "weighted-pipeline" ? "deal" : threePoint ? "task" : "item";
    if (m.amountColumn !== undefined && !threePoint) {
      if (m.amountNoise)
        push({
          id: "amountCv",
          label: spec.template === "weighted-pipeline" ? "Deal-size variability" : "Amount variability",
          help: `How far each ${m.amountColumn} might land from what's recorded (one typical swing).`,
          group: "Model",
          kind: "slider",
          bind: "model.amountNoise.cv",
          min: 0,
          max: 0.5,
          step: 0.01,
          format: "percent",
        });
      else if (m.amountCv !== undefined)
        // v1 legacy: an unmigrated saved spec still carries amountCv; a v2 spec without amountNoise gets no knob.
        push({
          id: "amountCv",
          label: "Deal-size variability",
          help: `How far each ${m.amountColumn} might drift from what's recorded (one typical swing).`,
          group: "Model",
          kind: "slider",
          bind: "model.amountCv",
          min: 0,
          max: 0.5,
          step: 0.01,
          format: "percent",
        });
      push({
        id: "discount",
        label: "Typical discount",
        help: `How much below its ${m.amountColumn} a ${noun} usually lands. 0% means as recorded.`,
        group: "Model",
        advanced: true,
        kind: "slider",
        bind: "model.amountNoise.discount",
        min: 0,
        max: 0.5,
        step: 0.01,
        format: "percent",
      });
    }
    if (m.probabilityColumn !== undefined) {
      push({
        id: "probabilityMultiplier",
        label: "Win-chance adjustment",
        help: `Scale every ${m.probabilityColumn} up or down. 1× means as recorded.`,
        group: "Model",
        kind: "slider",
        bind: "model.probabilityMultiplier",
        min: 0.5,
        max: 1.5,
        step: 0.05,
        format: "multiplier",
      });
    }
    if (m.window)
      push({
        id: "slip",
        label: "Chance a deal slips out",
        help: `The chance that a ${noun} due by the end of the window lands later instead.`,
        group: "Model",
        advanced: true,
        kind: "slider",
        bind: "model.slip",
        min: 0,
        max: 0.5,
        step: 0.01,
        format: "percent",
      });
    if (threePoint) {
      push({
        id: "threePointShape",
        label: "Estimate shape",
        help: "PERT leans towards the most likely value; triangular gives the extremes more weight.",
        group: "Model",
        kind: "select",
        bind: "model.threePointShape",
        options: [
          { value: "pert", label: "PERT (smooth, favours most likely)" },
          { value: "triangular", label: "Triangular (straight lines)" },
        ],
      });
      push({
        id: "boundsMeaning",
        label: "What low and high mean",
        help: "Estimates are usually too narrow, so by default 1 in 20 tasks may beat the low or high value.",
        group: "Model",
        advanced: true,
        kind: "select",
        bind: "model.boundsMeaning",
        options: [
          { value: "p5-p95", label: "1 in 20 lands outside each" },
          { value: "p10-p90", label: "1 in 10 lands outside each" },
          { value: "absolute", label: "Hard limits" },
        ],
      });
      push({
        id: "estimateBias",
        label: "Estimate adjustment",
        help: "Multiply every estimate, e.g. 1.2× if your estimates usually run 20% short. 1× means as written.",
        group: "Model",
        advanced: true,
        kind: "slider",
        bind: "model.estimateBias",
        min: 0.8,
        max: 1.5,
        step: 0.05,
        format: "multiplier",
      });
    }
    strengthKnob(`How much ${noun}s rise and fall together. 0 means each ${noun} is on its own; stronger links widen the range.`);
  } else if (m.kind === "compound") {
    push({
      id: "serviceTarget",
      label: "Service target",
      help: "How often stock should cover the wait. We suggest a reorder point for this level.",
      group: "Model",
      kind: "slider",
      bind: "model.serviceTarget",
      min: 0.5,
      max: 0.999,
      step: 0.005,
      format: "percent",
    });
    push({
      id: "dailyMethod",
      label: "Day-to-day demand",
      help: "Replaying stretches of real days keeps busy and quiet runs together.",
      group: "Model",
      advanced: true,
      kind: "select",
      bind: "model.dailyMethod",
      options: [
        { value: "block", label: "Replay runs of real days" },
        { value: "iid", label: "Each day on its own" },
        { value: "ar1", label: "Learned day-to-day pattern" },
      ],
    });
    push({
      id: "reviewPeriod",
      label: "Days between stock checks",
      help: "If you only reorder on a schedule, add the days between checks to the wait. 0 means you reorder as soon as you need to.",
      group: "Model",
      advanced: true,
      kind: "number",
      bind: "model.reviewPeriod",
      min: 0,
      max: 365,
      step: 1,
      format: "days",
    });
    push({
      id: "orderQuantity",
      label: "Order size",
      help: "How much you order each time; used to work out the fill rate.",
      group: "Model",
      advanced: true,
      kind: "number",
      bind: "model.orderQuantity",
      min: 0,
      step: 1,
      format: "units",
    });
    paramUncKnob();
  } else {
    if (spec.template === "period-projection") {
      params.push({
        id: "horizon",
        label: "Horizon",
        help: `How many ${m.periodLabel ?? "period"}s to add up in each simulated future.`,
        group: "Model",
        kind: "slider",
        bind: "model.horizon",
        min: 1,
        max: Math.max(60, m.horizon * 2),
        step: 1,
        format: "integer",
      });
    }
    const edge = m.inputs.findIndex((i) => i.id === "home_edge" && i.dist.type === "constant");
    if (spec.template === "matchup" && edge >= 0) {
      const teamA = m.inputs[edge].label.replace(/^Home-field edge for /, "") || "the first team";
      params.push({
        id: "homeEdge",
        label: "Home-field edge",
        help: `Extra points for ${teamA} for playing at home. Use a negative number if they're away.`,
        group: "Model",
        kind: "slider",
        bind: `model.inputs.${edge}.dist.value`,
        min: -10,
        max: 10,
        step: 0.5,
        format: "number",
      });
    }
    // College-football rating model: the game-day swing (residual SD) is the main uncertainty knob.
    const noise = m.inputs.findIndex((i) => (i.id === "noise" || i.id === "noise_total") && i.dist.type === "normal" && i.column === undefined);
    if (noise >= 0 && (spec.template === "matchup" || spec.template === "single-metric")) {
      params.push({
        id: "noiseSd",
        label: "Game-day swing",
        help: "How far a single game typically lands from what the ratings expect (one standard deviation, in points). Fitted from this season's results.",
        group: "Model",
        kind: "slider",
        bind: `model.inputs.${noise}.dist.sd`,
        min: 5,
        max: 30,
        step: 0.5,
        format: "number",
      });
    }
    if (!sports) {
      const ts = m.timeSeries;
      if (ts) {
        push({
          id: "trend",
          label: "Growth over time",
          help: "Auto keeps growth only when your history clearly shows it.",
          group: BEHAVE_GROUP,
          kind: "select",
          bind: "model.timeSeries.trend",
          options: [
            { value: "auto", label: "Auto" },
            { value: "none", label: "None" },
            { value: "linear", label: "Steady amount" },
            { value: "loglinear", label: "Steady percentage" },
          ],
        });
        push({
          id: "seasonality",
          label: "Seasonal pattern",
          help: "Auto uses a repeating pattern only when there are two full cycles and it is clear.",
          group: BEHAVE_GROUP,
          kind: "select",
          bind: "model.timeSeries.seasonality",
          options: [
            { value: "auto", label: "Auto" },
            { value: "off", label: "Off" },
            { value: "on", label: "On" },
          ],
        });
      }
      const columns = new Set(m.inputs.filter((i) => i.column !== undefined).map((i) => i.column));
      if (columns.size >= 2) {
        push({
          id: "dependenceMethod",
          label: "Inputs move together",
          help: "Linked inputs rise and fall together, which widens the range. Auto measures this from your history.",
          group: BEHAVE_GROUP,
          kind: "select",
          bind: "model.dependence.method",
          options: [
            { value: "copula", label: "Linked (as measured)" },
            { value: "independent", label: "Independent" },
            { value: "bootstrapRows", label: "Replay whole past rows" },
          ],
        });
        strengthKnob("Overrides the measured links with one strength for every pair. 0 means independent.");
      }
      if (columns.size >= 1) paramUncKnob();
      if (ts) {
        push({
          id: "residuals",
          label: "Ups and downs",
          help: "Replay the real ups and downs from your history, or use a smooth bell-shaped spread.",
          group: BEHAVE_GROUP,
          advanced: true,
          kind: "select",
          bind: "model.timeSeries.residuals",
          options: [
            { value: "bootstrap", label: "Replay your history" },
            { value: "normal", label: "Bell-shaped" },
          ],
        });
        push({
          id: "trendUncertainty",
          label: "Growth rate is uncertain",
          help: "On lets the growth rate itself vary between simulated futures, as it would with this much history.",
          group: BEHAVE_GROUP,
          advanced: true,
          kind: "toggle",
          bind: "model.timeSeries.trendUncertainty",
        });
        push({
          id: "drift",
          label: "Extra growth per year",
          help: "Add growth (or decline) you expect beyond what your history shows, e.g. a price rise.",
          group: BEHAVE_GROUP,
          advanced: true,
          kind: "slider",
          bind: "model.timeSeries.drift",
          min: -0.5,
          max: 0.5,
          step: 0.01,
          format: "percent",
        });
      }
      push({
        id: "aggregate",
        label: "Combine periods by",
        help: "Add up flows (sales, costs); use the value at the end for levels (balances, stock).",
        group: "Model",
        advanced: true,
        kind: "select",
        bind: "model.aggregate",
        options: [
          { value: "sum", label: "Total" },
          { value: "last", label: "Value at the end" },
          { value: "mean", label: "Average" },
          { value: "min", label: "Lowest" },
          { value: "max", label: "Highest" },
        ],
      });
    }
  }

  if (!sports) {
    push({
      id: "autoTrials",
      label: "Keep simulating until the chance is steady",
      help: "Keeps running (up to 100,000 simulated futures) until the chance of your target is accurate to about 1 point.",
      group: "Simulation",
      advanced: true,
      kind: "toggle",
      bind: "autoTrials",
    });
    push({
      id: "seed",
      label: "Random seed",
      help: "The same seed gives the same result every time. Change it to see another set of simulated futures.",
      group: "Simulation",
      advanced: true,
      kind: "number",
      bind: "seed",
      step: 1,
      format: "integer",
    });
  }
  return params;
}
