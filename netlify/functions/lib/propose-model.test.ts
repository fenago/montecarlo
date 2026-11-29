// Lives in lib/ so Netlify doesn't deploy it as a function.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ProposalChoiceSchema } from "../../../src/engine/spec";
import { salesPipeline } from "../../../src/engine/propose.fixtures";

const parse = vi.fn();
vi.mock("@anthropic-ai/sdk", async (orig) => {
  const actual = await orig<typeof import("@anthropic-ai/sdk")>();
  class FakeAnthropic {
    messages = { parse };
    static APIError = actual.default.APIError;
    static RateLimitError = actual.default.RateLimitError;
  }
  return { ...actual, default: FakeAnthropic };
});

const { default: handler } = await import("../propose-model.mjs");

const goodChoice = {
  template: "weighted-pipeline",
  title: "Weighted pipeline — each deal closes or it doesn't",
  explanation: "In every trial, each of your 10 deals wins with its own win_probability. A winning deal brings in its amount, give or take 10%.",
  assumptions: ["Deals win independently."],
  columns: { label: "deal", amount: "amount", probability: "win_probability", low: null, mode: null, high: null },
  inputs: [],
  expression: null,
  horizon: null,
  periodLabel: null,
  aggregate: null,
  output: { label: "Total won amount", unit: "currency" },
  target: { value: 400000, direction: "above", label: null },
  confidence: "high",
  alternatives: [],
};

function post(body: unknown) {
  return new Request("http://x/api/propose-model", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
}
const validBody = { question: "more than $400k?", profiles: salesPipeline.profiles, sampleRows: salesPipeline.dataset.rows };

describe("propose-model function", () => {
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "test";
    parse.mockReset();
  });
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("builds a JSON schema from the choice schema", () => {
    const f = zodOutputFormat(ProposalChoiceSchema);
    expect(f.type).toBe("json_schema");
  });

  it("GET reports whether a key is configured", async () => {
    expect(await (await handler(new Request("http://x", { method: "GET" }))).json()).toEqual({ enabled: true });
    delete process.env.ANTHROPIC_API_KEY;
    expect(await (await handler(new Request("http://x", { method: "GET" }))).json()).toEqual({ enabled: false });
  });

  it("503 without a key", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect((await handler(post(validBody))).status).toBe(503);
  });

  it("rejects bad and oversized bodies", async () => {
    expect((await handler(post("{nope"))).status).toBe(400);
    expect((await handler(post({ question: "" }))).status).toBe(400);
    expect((await handler(post({ ...validBody, pad: "x".repeat(210_000) }))).status).toBe(413);
  });

  it("returns a validated Claude proposal and caps sample rows at 20", async () => {
    parse.mockResolvedValue({ stop_reason: "end_turn", parsed_output: goodChoice });
    const rows = Array.from({ length: 50 }, () => salesPipeline.dataset.rows[0]);
    const res = await handler(post({ ...validBody, sampleRows: rows }));
    expect(res.status).toBe(200);
    const p = await res.json();
    expect(p.source).toBe("claude");
    expect(p.spec.template).toBe("weighted-pipeline");
    expect(p.spec.target).toEqual({ value: 400000, direction: "above" });
    const args = parse.mock.calls[0][0];
    expect(args.model).toBe("claude-opus-5-5");
    expect(args.output_config.effort).toBe("medium");
    expect(args.messages[0].content).toContain('sample_rows count="20"');
  });

  it("422 on refusal, unknown columns or invalid specs; 502 on truncation", async () => {
    parse.mockResolvedValueOnce({ stop_reason: "refusal", parsed_output: null });
    expect((await handler(post(validBody))).status).toBe(422);
    parse.mockResolvedValueOnce({ stop_reason: "max_tokens", parsed_output: null });
    expect((await handler(post(validBody))).status).toBe(502);
    parse.mockResolvedValueOnce({ stop_reason: "end_turn", parsed_output: { ...goodChoice, columns: { ...goodChoice.columns, amount: "price" } } });
    expect((await handler(post(validBody))).status).toBe(422);
    parse.mockResolvedValueOnce({ stop_reason: "end_turn", parsed_output: { ...goodChoice, explanation: "word ".repeat(90) } });
    const res = await handler(post(validBody));
    expect(res.status).toBe(422);
    expect((await res.json()).details.join()).toMatch(/80 words/);
  });

  it("502 when the API call throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    parse.mockRejectedValueOnce(new Error("boom"));
    expect((await handler(post(validBody))).status).toBe(502);
  });
});
