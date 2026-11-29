import { simulate } from "../engine/simulate";
import type { Dataset, ModelSpec, ProgressFn, SimulationResult } from "../engine/types";
import type { WorkerResponse } from "../engine/worker";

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

export function runSimulation(
  spec: ModelSpec,
  dataset: Dataset,
  onProgress: ProgressFn,
): { promise: Promise<SimulationResult>; cancel(): void } {
  if (typeof Worker === "undefined") {
    let cancelled = false;
    const promise = new Promise<SimulationResult>((resolve, reject) => {
      setTimeout(() => {
        try {
          const r = simulate(spec, dataset, onProgress);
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
      },
    };
  }

  let worker: Worker | null = null;
  let rejectFn: (e: Error) => void = () => {};
  const promise = new Promise<SimulationResult>((resolve, reject) => {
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
      else if (m.type === "done") {
        w.terminate();
        resolve(m.result);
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
    w.postMessage({ spec, dataset });
  });
  return {
    promise,
    cancel: () => {
      (worker as Worker | null)?.terminate();
      rejectFn(new CancelledError());
    },
  };
}
