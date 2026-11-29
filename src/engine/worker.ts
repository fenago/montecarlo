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
import type { Dataset, ModelSpec, PrepReport, ProgressFn, SimulationResult, ValidationReport } from "./types";
import * as validateModule from "./validate";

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
  const validation = validateModule.validateModel(canon, dataset);
  onProgress?.(1);
  return { prep: report, validation };
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
};

// Only a real worker listens; importing this module on the main thread (fallback path, tests) must not hijack `window`.
const inWorker = typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope;

if (inWorker) {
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
