import { simulate } from "./simulate";
import type { Dataset, ModelSpec } from "./types";

export type WorkerRequest = { spec: ModelSpec; dataset: Dataset };
export type WorkerResponse =
  | { type: "progress"; p: number }
  | {
      type: "done";
      result: Omit<import("./types").SimulationResult, "samples"> & { samples: Float64Array };
    }
  | { type: "error"; message: string };

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
};

ctx.onmessage = (e) => {
  const { spec, dataset } = e.data;
  let last = 0;
  try {
    const result = simulate(spec, dataset, (p) => {
      const now = Date.now();
      if (now - last >= 40 || p >= 1) {
        last = now;
        ctx.postMessage({ type: "progress", p });
      }
    });
    ctx.postMessage({ type: "done", result }, [result.samples.buffer]);
  } catch (err) {
    ctx.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
