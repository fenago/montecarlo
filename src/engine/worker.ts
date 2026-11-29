/**
 * Simulation worker. Messages: `{ type: "run" | "assess", spec, dataset }` where `dataset` is the RAW upload.
 *   run:    migrateSpec → prepareForSpec → simulate            → progress*, done { result, prep }
 *   assess: migrateSpec → prepareForSpec → validateModel       → progress*, assessed { prep, validation }
 * A message without `type` is a v1 `run`. The worker is the only engine-side file that imports src/data/prepare.ts.
 * `execRun` / `execAssess` are exported so the no-Worker fallback in services/runSimulation.ts runs the same code.
 */
import { prepareForSpec } from "../data/prepare";
import { migrateSpec } from "./migrate";
import { simulate } from "./simulate";
import type { CanonicalSpec, Dataset, ModelSpec, PrepReport, ProgressFn, SimulationResult, ValidationReport } from "./types";

type Validation = Omit<ValidationReport, "grade" | "reasons">;
type ValidateFn = (spec: CanonicalSpec, prepared: Dataset, opts?: { trials?: number; seed?: number }) => Validation;
/**
 * validate.ts (statistician, wave 2) may land after this file. The eager glob is a static import when the file exists
 * and an empty map when it does not, so the build stays green either way. TODO: replace with
 * `import { validateModel } from "./validate"` once it is committed.
 */
const validateModule = import.meta.glob<{ validateModel: ValidateFn }>("./validate.ts", { eager: true });
function validateModel(spec: CanonicalSpec, prepared: Dataset): Validation {
  const mod = Object.values(validateModule)[0];
  if (!mod) throw new Error("Model validation isn't available in this build yet.");
  return mod.validateModel(spec, prepared);
}

export type AssessResult = { prep: PrepReport; validation: Omit<ValidationReport, "grade" | "reasons"> };
export type RunResult = { result: SimulationResult; prep: PrepReport };

export type WorkerRequest = { type?: "run" | "assess"; spec: ModelSpec; dataset: Dataset };
export type WorkerResponse =
  | { type: "progress"; p: number }
  | { type: "done"; result: SimulationResult; prep: PrepReport }
  | { type: "assessed"; prep: PrepReport; validation: AssessResult["validation"] }
  | { type: "error"; message: string };

export function execRun(spec: ModelSpec, raw: Dataset, onProgress?: ProgressFn): RunResult {
  const canon = migrateSpec(spec);
  const { dataset, report } = prepareForSpec(raw, canon);
  const result = simulate(canon, dataset, onProgress);
  return { result, prep: report };
}

export function execAssess(spec: ModelSpec, raw: Dataset, onProgress?: ProgressFn): AssessResult {
  const canon = migrateSpec(spec);
  const { dataset, report } = prepareForSpec(raw, canon);
  onProgress?.(0.1);
  const validation = validateModel(canon, dataset);
  onProgress?.(1);
  return { prep: report, validation };
}

// Only a real worker listens; importing this module on the main thread (fallback path, tests, SSR) must not touch `self`.
const inWorker = typeof WorkerGlobalScope !== "undefined" && typeof self !== "undefined" && self instanceof WorkerGlobalScope;

if (inWorker) {
  const scope = self as unknown as {
    onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
    postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
  };
  scope.onmessage = (e) => {
    const { type = "run", spec, dataset } = e.data;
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
        const r = execAssess(spec, dataset, progress);
        scope.postMessage({ type: "assessed", prep: r.prep, validation: r.validation });
      } else {
        const r = execRun(spec, dataset, progress);
        scope.postMessage({ type: "done", result: r.result, prep: r.prep }, [r.result.samples.buffer]);
      }
    } catch (err) {
      scope.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };
}
