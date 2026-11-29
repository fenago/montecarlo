/**
 * ModelSpec validation and helpers (owner: ai-model-proposer).
 * The zod schemas mirror src/engine/types.ts and are reused by the Netlify function.
 * This module must not import other engine modules (expression.ts etc.) — it has its own
 * small identifier scan so it can run in any order of build.
 */
import { z } from "zod";
import { SPEC_VERSION } from "./types";
import type { ColumnProfile, ModelSpec, ParameterDef } from "./types";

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

const finite = z.number().finite();
const TruncateSchema = z.strictObject({ lower: finite.optional(), upper: finite.optional() });

export const DistributionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("normal"), mean: finite, sd: finite, truncateAtZero: z.boolean().optional() }),
  z.strictObject({ type: z.literal("lognormal"), mean: finite, sd: finite }),
  z.strictObject({ type: z.literal("triangular"), min: finite, mode: finite, max: finite }),
  z.strictObject({ type: z.literal("pert"), min: finite, mode: finite, max: finite }),
  z.strictObject({ type: z.literal("uniform"), min: finite, max: finite }),
  z.strictObject({ type: z.literal("empirical"), column: z.string().min(1) }),
  z.strictObject({ type: z.literal("constant"), value: finite }),
  // Contract flip (wave 2, architect): minimal v2 families; ai-model-proposer completes the v2 schemas in wave 2.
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

export const RowsModelSchema = z.strictObject({
  kind: z.literal("rows"),
  labelColumn: z.string().min(1).optional(),
  amountColumn: z.string().min(1).optional(),
  probabilityColumn: z.string().min(1).optional(),
  lowColumn: z.string().min(1).optional(),
  modeColumn: z.string().min(1).optional(),
  highColumn: z.string().min(1).optional(),
  threePointShape: z.enum(["pert", "triangular"]),
  amountCv: finite.optional(), // @deprecated v1 (optional since the contract flip; deleted in wave 4)
  probabilityMultiplier: finite,
});

export const VariableInputSchema = z.strictObject({
  id: z.string(),
  label: z.string().min(1),
  column: z.string().min(1).optional(),
  dist: DistributionSchema,
  unit: UnitSchema.optional(),
  range: z.strictObject({ min: finite, max: finite }),
});

export const VariablesModelSchema = z.strictObject({
  kind: z.literal("variables"),
  inputs: z.array(VariableInputSchema).min(1),
  expression: z.string().min(1),
  horizon: z.number().int(),
  periodLabel: z.string().optional(),
  aggregate: z.enum(["sum", "mean", "last", "min", "max"]),
  sampling: z.enum(["independent", "bootstrapRows"]),
});

export const ModelDefSchema = z.discriminatedUnion("kind", [RowsModelSchema, VariablesModelSchema]);

export const ParameterDefSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  help: z.string().optional(),
  group: z.string().optional(),
  kind: z.enum(["slider", "number", "select", "toggle"]),
  bind: z.string().min(1),
  min: finite.optional(),
  max: finite.optional(),
  step: finite.optional(),
  options: z.array(z.strictObject({ value: z.string(), label: z.string() })).optional(),
  format: z.enum(["currency", "number", "percent", "days", "units", "multiplier", "integer"]).optional(),
});

export const ModelSpecSchema = z.strictObject({
  version: z.number().int(),
  template: TemplateIdSchema,
  title: z.string().min(1),
  explanation: z.string().min(1),
  assumptions: z.array(z.string()),
  model: ModelDefSchema,
  output: z.strictObject({ label: z.string().min(1), unit: UnitSchema }),
  target: z
    .strictObject({ value: finite, direction: z.enum(["above", "below"]), label: z.string().optional() })
    .optional(),
  trials: z.number().int(),
  seed: z.number().int(),
  parameters: z.array(ParameterDefSchema),
});

export const ProposalSchema = z.strictObject({
  spec: ModelSpecSchema,
  confidence: z.enum(["high", "medium", "low"]),
  alternatives: z.array(z.string()),
  source: z.enum(["heuristic", "claude"]),
  notes: z.array(z.string()).optional(),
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

/** Lenient schema for profiles arriving at the Netlify function. */
export const ColumnProfileSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(["number", "currency", "percent", "probability", "date", "category", "text", "id"]),
  count: finite,
  missing: finite,
  distinct: finite,
  numeric: NumericStatsSchema.optional(),
  topValues: z.array(z.object({ value: z.string(), count: finite })).optional(),
  roles: z.array(z.enum(["amount", "probability", "low", "mode", "high", "period", "quantity", "duration", "label"])),
  sample: z.array(z.union([z.string(), z.number(), z.null()])),
});

/**
 * What Claude returns (structured output): only the judgement calls. The server turns it
 * into a full ModelSpec with the same builder the heuristic uses (`buildSpecFromChoice`).
 * Every field is required-but-nullable so the JSON schema stays simple.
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
      distribution: z.enum(["auto", "normal", "lognormal", "triangular", "empirical"]),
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
});
export type ProposalChoice = z.infer<typeof ProposalChoiceSchema>;

// ---------- Paths ----------

function splitPath(path: string): string[] {
  return path.split(".").filter((p) => p.length > 0);
}

/** Read a value by dot path ("model.amountCv", "model.inputs.0.dist.mean"). Undefined when missing. */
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

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

function checkDistribution(d: z.infer<typeof DistributionSchema>, where: string, columns: Set<string>, errors: string[]) {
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
    const triple = [m.lowColumn, m.modeColumn, m.highColumn].filter((c) => c !== undefined).length;
    if (triple !== 0 && triple !== 3) errors.push("model: low, mode and high columns must be set together.");
    if (triple === 0 && m.amountColumn === undefined)
      errors.push("model: a rows model needs an amount column or a low/mode/high triple.");
    if (m.amountCv !== undefined && (m.amountCv < 0 || m.amountCv > 5)) errors.push("model.amountCv: must be between 0 and 5.");
    if (m.probabilityMultiplier < 0 || m.probabilityMultiplier > 10)
      errors.push("model.probabilityMultiplier: must be between 0 and 10.");
  } else if (m.kind === "compound") {
    // Contract flip: unreachable while ModelDefSchema has no compound member; ai-model-proposer implements it in wave 2.
    throw new Error("validateSpec: compound models are not yet supported.");
  } else {
    const ids = new Set<string>();
    m.inputs.forEach((inp, i) => {
      const where = `model.inputs.${i}`;
      if (!INPUT_ID_RE.test(inp.id)) errors.push(`${where}.id: "${inp.id}" must look like lower_snake_case.`);
      if (EXPRESSION_FUNCTIONS.includes(inp.id as (typeof EXPRESSION_FUNCTIONS)[number]))
        errors.push(`${where}.id: "${inp.id}" is a reserved function name.`);
      if (ids.has(inp.id)) errors.push(`${where}.id: "${inp.id}" is used twice.`);
      ids.add(inp.id);
      needColumn(inp.column, `${where}.column`, true);
      checkDistribution(inp.dist, `${where}.dist`, columns, errors);
      if (!(inp.range.min < inp.range.max)) errors.push(`${where}.range: min must be below max.`);
    });
    errors.push(...checkExpression(m.expression, [...ids]).map((e) => `model.expression: ${e}`));
    if (m.horizon < 1 || m.horizon > 1000) errors.push("model.horizon: must be between 1 and 1000.");
    if (s.template === "matchup" && m.sampling !== "independent")
      errors.push("model.sampling: a matchup draws each team's score on its own, so sampling must be independent.");
    if (m.sampling === "bootstrapRows" && !m.inputs.some((i) => i.column !== undefined))
      errors.push("model.sampling: bootstrapRows needs at least one input with a column.");
  }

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
  if (m.kind === "rows") {
    const threePoint = m.lowColumn !== undefined && m.modeColumn !== undefined && m.highColumn !== undefined;
    if (m.amountColumn !== undefined && !threePoint) {
      params.push({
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
    }
    if (m.probabilityColumn !== undefined) {
      params.push({
        id: "probabilityMultiplier",
        label: "Probability adjustment",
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
    if (threePoint) {
      params.push({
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
    }
  } else if (m.kind === "compound") {
    // Contract flip: ai-model-proposer implements the compound knobs (§10) in wave 2.
    throw new Error("defaultParameters: compound models are not yet supported.");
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
        max: 60,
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
    if (spec.template !== "matchup" && m.inputs.some((i) => i.column !== undefined)) {
      params.push({
        id: "sampling",
        label: "Sampling",
        help: "Replaying whole past rows keeps columns that move together in step.",
        group: "Model",
        kind: "select",
        bind: "model.sampling",
        options: [
          { value: "independent", label: "Each input on its own" },
          { value: "bootstrapRows", label: "Replay whole past rows" },
        ],
      });
    }
  }
  return params;
}

