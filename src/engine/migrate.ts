/**
 * Spec migration and v2 defaults (owner: architect). Pure; no imports beyond the contract.
 *
 * `migrateSpec` turns any `LegacySpec` (a v1 spec, or a v2 spec with fields missing) into a `CanonicalSpec` (= ModelSpec
 * since wave 4: every v2 field present, the v1 fields removed). Every consumer (simulate, validate, critic, worker)
 * calls it on entry, so saved v1 models keep re-running.
 *
 * Policy (ADR 0004): migration PRESERVES v1 modelling judgements (independence, absolute three-point bounds, no
 * parameter uncertainty, the requested trial count) so a saved model re-runs the same, and the critic then flags them.
 * It FIXES only the two v1 defects that are mechanical errors rather than judgements:
 *   - normal.truncateAtZero (a point mass at 0) → proper truncation at 0;
 *   - lead-time-demand "demand × lead_time" (one daily draw times L) → the compound kind (Σ of L daily draws).
 * The v2 modelling defaults (ρ by template, P5/P95 bounds, …) are applied by the proposers, from `V2_DEFAULTS`.
 */
import { SPEC_VERSION } from "./types";
import type {
  CanonicalSpec,
  CompoundModel,
  Dependence,
  Distribution,
  LegacyCompoundModel,
  LegacyDistribution,
  LegacyRowsModel,
  LegacySpec,
  LegacyVariableInput,
  LegacyVariablesModel,
  ModelDef,
  PrepOptions,
  RowsModel,
  TemplateId,
  TimePrefs,
  VariableInput,
  VariablesModel,
} from "./types";

/** Defaults the proposers apply to NEW v2 specs (robust-modeling.md §10; ρ and bounds confirmed by Dr. Lee 2026-11-29). */
export const V2_DEFAULTS = {
  correlation: {
    "weighted-pipeline": 0.15,
    "three-point-rollup": 0.3,
    "uncertain-amount-rollup": 0.3,
  } as Partial<Record<TemplateId, number>>,
  correlationPresets: { none: 0, low: 0.15, medium: 0.3, high: 0.5 },
  stressRho: { independent: 0, strong: 0.5 },
  boundsMeaning: "p5-p95" as const,
  estimateBias: 1,
  amountCv: 0.1, // source "assumed" → critic C-25
  paramUncertainty: "auto" as const,
  serviceTarget: 0.95,
  trials: 10_000,
  autoTrials: true,
  convergenceHalfWidth: 0.01,
  maxTrials: 100_000,
};

export function defaultPrep(): PrepOptions {
  return { missing: "auto", outliers: "keep", duplicates: "auto" };
}

export function defaultTimePrefs(): TimePrefs {
  return { granularity: "auto", trend: "auto", seasonality: "auto" };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function migrateDist(d: LegacyDistribution): Distribution {
  if (d.type !== "normal" || !("truncateAtZero" in d)) return d;
  const { truncateAtZero, ...rest } = d;
  if (!truncateAtZero) return rest;
  return { ...rest, truncate: { ...(rest.truncate ?? {}), lower: rest.truncate?.lower ?? 0 } };
}

function migrateInput(i: LegacyVariableInput): VariableInput {
  return { ...i, dist: migrateDist(i.dist) };
}

function migrateRows(m: LegacyRowsModel): RowsModel {
  const { amountCv, ...rest } = m;
  return {
    ...rest,
    dependence: m.dependence ?? { method: "independent", source: "default" },
    boundsMeaning: m.boundsMeaning ?? "absolute",
    estimateBias: m.estimateBias ?? 1,
    amountNoise: m.amountNoise ?? { cv: amountCv !== undefined && Number.isFinite(amountCv) && amountCv > 0 ? amountCv : 0, discount: 0, source: "assumed" },
  };
}

const LEAD_RE = /lead|wait|delivery|days/i;

/** v1 lead-time-demand was `a * b` over two column inputs; return the compound equivalent, or null if it isn't that shape. */
function leadTimeToCompound(m: LegacyVariablesModel): CompoundModel | null {
  const match = /^\s*([a-z_][a-z0-9_]*)\s*\*\s*([a-z_][a-z0-9_]*)\s*$/.exec(m.expression);
  if (!match || m.inputs.length !== 2) return null;
  const [a, b] = [m.inputs.find((i) => i.id === match[1]), m.inputs.find((i) => i.id === match[2])];
  if (!a || !b || a === b) return null;
  const isLead = (i: LegacyVariableInput) => i.unit === "days" || LEAD_RE.test(i.id) || LEAD_RE.test(i.column ?? "");
  const [leadTime, demand] = isLead(b) && !isLead(a) ? [b, a] : isLead(a) && !isLead(b) ? [a, b] : [b, a];
  return {
    kind: "compound",
    demand: migrateInput(demand),
    leadTime: { ...migrateInput(leadTime), round: true },
    dailyMethod: "iid",
    serviceTarget: V2_DEFAULTS.serviceTarget,
    paramUncertainty: m.paramUncertainty ?? "off",
    ...(m.dependence ? { dependence: m.dependence } : {}),
  };
}

function migrateVariables(m: LegacyVariablesModel, template: TemplateId): ModelDef {
  if (template === "lead-time-demand" && !m.timeSeries) {
    const c = leadTimeToCompound(m);
    if (c) return c;
  }
  const { sampling, ...rest } = m;
  const dependence: Dependence = m.dependence ?? {
    method: sampling === "bootstrapRows" ? "bootstrapRows" : "independent",
    source: "default",
  };
  const out: VariablesModel = { ...rest, inputs: m.inputs.map(migrateInput), dependence, paramUncertainty: m.paramUncertainty ?? "off" };
  return out;
}

function migrateCompound(m: LegacyCompoundModel): CompoundModel {
  return { ...m, demand: migrateInput(m.demand), leadTime: migrateInput(m.leadTime) };
}

/**
 * Any spec ever saved (`LegacySpec`: v1, partial v2, or a current `ModelSpec`) → `CanonicalSpec` (= ModelSpec). Pure
 * apart from defaulting `context.asOf` to today when neither the spec nor `opts.asOf` has one. Never mutates its input.
 * Idempotent: migrateSpec(migrateSpec(s)) deep-equals migrateSpec(s). A no-op on current proposals (migrate.test.ts);
 * it stays permanently for saved v1 models.
 */
export function migrateSpec(spec: LegacySpec, opts: { asOf?: string } = {}): CanonicalSpec {
  const m = spec.model;
  const model: ModelDef =
    m.kind === "rows" ? migrateRows(m) : m.kind === "compound" ? migrateCompound(m) : migrateVariables(m, spec.template);
  const prep: PrepOptions = spec.prep ?? { ...defaultPrep(), duplicates: "keep" }; // v1 never dropped duplicates
  return {
    ...spec,
    version: SPEC_VERSION,
    model,
    prep,
    context: spec.context ?? { asOf: opts.asOf ?? today(), hints: [] },
    autoTrials: spec.autoTrials ?? false, // v1 ran exactly `trials`
  };
}
