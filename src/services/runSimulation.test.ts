import { describe, expect, it } from "vitest";
import type { Dataset, ModelSpec } from "../engine/types";
import { SPEC_VERSION } from "../engine/types";
import { assessModel, CancelledError, runSimulation, RunError } from "./runSimulation";

// Vitest runs in node: there is no Worker, so these exercise the main-thread fallback, which shares execRun/execAssess with the worker.
const raw: Dataset = {
  name: "d",
  columns: ["amount", "p"],
  rows: Array.from({ length: 30 }, (_, i) => ({ amount: 100 + (i % 7) * 10, p: 0.5 })),
  warnings: [],
};

const spec = (over: Partial<ModelSpec> = {}): ModelSpec => ({
  version: SPEC_VERSION,
  template: "weighted-pipeline",
  title: "t",
  explanation: "e",
  assumptions: [],
  model: {
    kind: "rows",
    amountColumn: "amount",
    probabilityColumn: "p",
    threePointShape: "pert",
    probabilityMultiplier: 1,
    dependence: { method: "independent", source: "default" },
    boundsMeaning: "p5-p95",
    estimateBias: 1,
    amountNoise: { cv: 0, discount: 0, source: "assumed" },
  },
  output: { label: "Total", unit: "currency" },
  trials: 2000,
  seed: 3,
  parameters: [],
  prep: { missing: "auto", outliers: "keep", duplicates: "keep" },
  context: { asOf: "2026-01-01", hints: [] },
  autoTrials: false,
  ...over,
});

describe("runSimulation (no-Worker fallback)", () => {
  it("migrates, prepares and simulates the raw dataset, reporting progress", async () => {
    const seen: number[] = [];
    const { result } = await runSimulation(spec(), raw, (p) => seen.push(p)).promise.then((result) => ({ result }));
    expect(result.trials).toBeGreaterThanOrEqual(2000);
    expect(result.samples).toBeInstanceOf(Float64Array);
    expect(result.stats.mean).toBeGreaterThan(0);
    expect(seen.length).toBeGreaterThan(0);
    expect(Math.max(...seen)).toBe(1);
  });

  it("does not mutate the raw dataset", async () => {
    const before = JSON.stringify(raw);
    await runSimulation(spec(), raw, () => {}).promise;
    expect(JSON.stringify(raw)).toBe(before);
  });

  it("cancel before the work starts rejects with CancelledError and never simulates", async () => {
    let progressed = false;
    const job = runSimulation(spec(), raw, () => (progressed = true));
    job.cancel();
    await expect(job.promise).rejects.toBeInstanceOf(CancelledError);
    await new Promise((r) => setTimeout(r, 10));
    expect(progressed).toBe(false);
  });

  it("a model error becomes a RunError with a readable message", async () => {
    const bad = spec({
      template: "single-metric",
      model: { kind: "variables", inputs: [{ id: "x", label: "X", dist: { type: "constant", value: 1 }, range: { min: 0, max: 2 } }], expression: "x + nope", horizon: 1, aggregate: "sum", dependence: { method: "independent", source: "default" }, paramUncertainty: "off" },
    });
    const err = await runSimulation(bad, raw, () => {}).promise.catch((e) => e);
    expect(err).toBeInstanceOf(RunError);
    expect((err as RunError).kind).toBe("model");
    expect((err as RunError).message.length).toBeGreaterThan(0);
  });
});

describe("assessModel (no-Worker fallback)", () => {
  it("can be cancelled", async () => {
    const job = assessModel(spec(), raw);
    job.cancel();
    await expect(job.promise).rejects.toBeInstanceOf(CancelledError);
  });
});
