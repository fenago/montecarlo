/**
 * Simulation worker. Messages: `{ type: "run" | "assess", spec, dataset, fits?, question? }` where `dataset` is the RAW upload.
 *   run:    migrateSpec → prepareForSpec → simulate                 → progress*, done { result, prep, checks }
 *   assess: migrateSpec → prepareForSpec → validateModel → critique → progress*, assessed { prep, validation, checks }
 * `fits` (the proposal's FitReports) lets the worker run the model critic: `assess` returns every check, `run` returns the
 * checks that need a result (C-16, C-26, C-30). A message without `type` is a v1 `run`. The worker is the only
 * engine-side file that imports src/data/prepare.ts. `execRun` / `execAssess` are exported so the no-Worker fallback in
 * services/runSimulation.ts runs the same code.
 */
import { prepareForSpec } from "../data/prepare";
import { profileDataset } from "../data/profile";
import { critique } from "./critic";
import { migrateSpec } from "./migrate";
import { simulate } from "./simulate";
import { validateModel } from "./validate";
import type { CriticFinding, Dataset, FitReport, ModelSpec, PrepReport, ProgressFn, SimulationResult, ValidationReport } from "./types";

export type AssessResult = { prep: PrepReport; validation: Omit<ValidationReport, "grade" | "reasons">; checks: CriticFinding[] };
export type RunResult = { result: SimulationResult; prep: PrepReport; checks: CriticFinding[] };
/** What the critic needs besides the spec and the data. */
export type CriticContext = { fits?: FitReport[]; question?: string };

export type WorkerRequest = { type?: "run" | "assess"; spec: ModelSpec; dataset: Dataset } & CriticContext;
export type WorkerResponse =
  | { type: "progress"; p: number }
  | { type: "done"; result: SimulationResult; prep: PrepReport; checks: CriticFinding[] }
  | { type: "assessed"; prep: PrepReport; validation: AssessResult["validation"]; checks: CriticFinding[] }
  | { type: "error"; message: string };

/** The rating-model matchups keep their v1 shape and are not criticised. */
const criticised = (spec: ModelSpec, ctx: CriticContext): ctx is Required<Pick<CriticContext, "fits">> & CriticContext => spec.template !== "matchup" && ctx.fits !== undefined;

export function execRun(spec: ModelSpec, raw: Dataset, onProgress?: ProgressFn, ctx: CriticContext = {}): RunResult {
  const canon = migrateSpec(spec);
  const { dataset, report } = prepareForSpec(raw, canon);
  const result = simulate(canon, dataset, onProgress);
  const checks = criticised(canon, ctx)
    ? critique({ spec: canon, dataset, profiles: profileDataset(dataset), prep: report, fits: ctx.fits, result, ...(ctx.question ? { question: ctx.question } : {}) }).filter((f) => f.needsResult)
    : [];
  return { result, prep: report, checks };
}

export function execAssess(spec: ModelSpec, raw: Dataset, onProgress?: ProgressFn, ctx: CriticContext = {}): AssessResult {
  const canon = migrateSpec(spec);
  const { dataset, report } = prepareForSpec(raw, canon);
  onProgress?.(0.1);
  const validation = validateModel(canon, dataset);
  onProgress?.(1);
  const checks = criticised(canon, ctx)
    ? critique({ spec: canon, dataset, profiles: profileDataset(dataset), prep: report, fits: ctx.fits, validation, ...(ctx.question ? { question: ctx.question } : {}) }).filter((f) => !f.needsResult)
    : [];
  return { prep: report, validation, checks };
}

// Only a real worker listens; importing this module on the main thread (fallback path, tests, SSR) must not touch `self`.
const inWorker = typeof WorkerGlobalScope !== "undefined" && typeof self !== "undefined" && self instanceof WorkerGlobalScope;

if (inWorker) {
  const scope = self as unknown as {
    onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
    postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
  };
  scope.onmessage = (e) => {
    const { type = "run", spec, dataset, fits, question } = e.data;
    const ctx: CriticContext = { ...(fits ? { fits } : {}), ...(question ? { question } : {}) };
    let last = 0;
    const progress: ProgressFn = (p) => {
      const now = Date.now();
      if (now - last >= 40 || p >= 1) {
        last = now;
        scope.postMessage({ type: "progress", p });
      }
    };
    try {
      if (type === "assess") {
        const r = execAssess(spec, dataset, progress, ctx);
        scope.postMessage({ type: "assessed", prep: r.prep, validation: r.validation, checks: r.checks });
      } else {
        const r = execRun(spec, dataset, progress, ctx);
        scope.postMessage({ type: "done", result: r.result, prep: r.prep, checks: r.checks }, [r.result.samples.buffer]);
      }
    } catch (err) {
      scope.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };
}
