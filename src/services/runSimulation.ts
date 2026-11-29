import { execAssess, execRun } from "../engine/worker";
import type { AssessResult, CriticContext, RunResult, WorkerRequest, WorkerResponse } from "../engine/worker";
import type { Dataset, ModelSpec, ProgressFn, SimulationResult } from "../engine/types";

export class CancelledError extends Error {
  constructor() {
    super("cancelled");
    this.name = "CancelledError";
  }
}

/** Model errors carry a readable message; crashes use the crashed copy. */
export class RunError extends Error {
  constructor(
    message: string,
    public readonly kind: "model" | "crashed",
  ) {
    super(message);
    this.name = "RunError";
  }
}

export interface Job<T> {
  promise: Promise<T>;
  cancel(): void;
}

/**
 * One worker per job; `terminate()` cancels. Without `Worker` (tests, SSR) the same code runs on the main thread after a
 * macrotask, so a cancel that arrives first prevents the work from starting at all.
 */
function startJob<T>(
  type: "run" | "assess",
  spec: ModelSpec,
  raw: Dataset,
  onProgress: ProgressFn,
  pick: (m: Extract<WorkerResponse, { type: "done" | "assessed" }>) => T,
  inline: (progress: ProgressFn) => T,
  ctx: CriticContext = {},
): Job<T> {
  if (typeof Worker === "undefined") {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rejectFn: (e: Error) => void = () => {};
    const promise = new Promise<T>((resolve, reject) => {
      rejectFn = reject;
      timer = setTimeout(() => {
        try {
          const r = inline(onProgress);
          if (cancelled) reject(new CancelledError());
          else resolve(r);
        } catch (e) {
          reject(new RunError(e instanceof Error ? e.message : String(e), "model"));
        }
      }, 0);
    });
    return {
      promise,
      cancel: () => {
        cancelled = true;
        clearTimeout(timer);
        rejectFn(new CancelledError());
      },
    };
  }

  let worker: Worker | null = null;
  let rejectFn: (e: Error) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    rejectFn = reject;
    try {
      worker = new Worker(new URL("../engine/worker.ts", import.meta.url), { type: "module" });
    } catch {
      reject(new RunError("Worker blocked", "crashed"));
      return;
    }
    const w = worker;
    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const m = e.data;
      if (m.type === "progress") onProgress(m.p);
      else if (m.type === "done" || m.type === "assessed") {
        w.terminate();
        resolve(pick(m));
      } else {
        w.terminate();
        reject(new RunError(m.message, "model"));
      }
    };
    w.onerror = (ev) => {
      ev.preventDefault();
      w.terminate();
      reject(new RunError("The simulation stopped unexpectedly.", "crashed"));
    };
    const req: WorkerRequest = { type, spec, dataset: raw, ...ctx };
    w.postMessage(req);
  });
  return {
    promise,
    cancel: () => {
      (worker as Worker | null)?.terminate();
      rejectFn(new CancelledError());
    },
  };
}

/** Run a spec on the RAW dataset: migrate → prepare → simulate, off the main thread. Also returns the result checks (C-16, C-26, C-30) when `ctx.fits` is given. */
export function runModel(spec: ModelSpec, dataset: Dataset, onProgress: ProgressFn, ctx: CriticContext = {}): Job<RunResult> {
  return startJob(
    "run",
    spec,
    dataset,
    onProgress,
    (m) => (m.type === "done" ? { result: m.result, prep: m.prep, checks: m.checks ?? [] } : (undefined as never)),
    (progress) => execRun(spec, dataset, progress, ctx),
    ctx,
  );
}

/** Same as `runModel`, resolving to the SimulationResult only. */
export function runSimulation(spec: ModelSpec, dataset: Dataset, onProgress: ProgressFn): Job<SimulationResult> {
  const job = runModel(spec, dataset, onProgress);
  return { promise: job.promise.then((r) => r.result), cancel: job.cancel };
}

/** Holdout / calibration and the model critic for a spec on the RAW dataset, plus the PrepReport that run would use. */
export function assessModel(spec: ModelSpec, dataset: Dataset, onProgress: ProgressFn = () => {}, ctx: CriticContext = {}): Job<AssessResult> {
  return startJob(
    "assess",
    spec,
    dataset,
    onProgress,
    (m) => (m.type === "assessed" ? { prep: m.prep, validation: m.validation, checks: m.checks ?? [] } : (undefined as never)),
    (progress) => execAssess(spec, dataset, progress, ctx),
    ctx,
  );
}
