// Lives in lib/ so Netlify doesn't deploy it as a function.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { ProposalChoiceSchema } from "../../../src/engine/spec";
import { cfbMatchup, projectEstimates, salesPipeline } from "../../../src/engine/propose.fixtures";
import { interpretNotes } from "../../../src/engine/hints";

const parse = vi.fn();
vi.mock("@anthropic-ai/sdk", async (orig) => {
  const actual = await orig<typeof import("@anthropic-ai/sdk")>();
  class FakeAnthropic {
    beta = { messages: { parse } };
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
  matchup: null,
  confidence: "high",
  alternatives: [],
  hints: [],
  timeSeries: null,
  dependence: null,
  window: null,
  boundsMeaning: null,
  aggregateKind: null,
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
    const f = betaZodOutputFormat(ProposalChoiceSchema);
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

  it("rejects more than 500 rows", async () => {
    const rows = Array.from({ length: 501 }, () => ({ amount: 1 }));
    expect((await handler(post({ ...validBody, sampleRows: rows }))).status).toBe(400);
  });

  it("returns a validated Claude proposal, shows Claude 20 rows, uses fallbacks", async () => {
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
    expect(args.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(args.fallbacks).toBe("default");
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

  it("builds a matchup spec server-side from Claude's column choices", async () => {
    const { dataset, profiles } = cfbMatchup();
    parse.mockResolvedValue({
      stop_reason: "end_turn",
      parsed_output: {
        ...goodChoice,
        template: "matchup",
        title: "Game simulation — Georgia Bulldogs vs Alabama Crimson Tide",
        explanation: "Each simulated game blends each team's scoring with the other's defence.",
        columns: { label: null, amount: null, probability: null, low: null, mode: null, high: null },
        output: { label: "Georgia Bulldogs win margin", unit: "number" },
        target: { value: 0, direction: "above", label: "Win" },
        matchup: { teamColumn: "team", pointsFor: "points_for", pointsAgainst: "points_against", teamA: "Georgia Bulldogs", teamB: "Alabama Crimson Tide" },
      },
    });
    const res = await handler(post({ question: "Georgia vs Alabama?", profiles, sampleRows: dataset.rows }));
    expect(res.status).toBe(200);
    const p = await res.json();
    // Georgia PF 238/7 and Alabama PA 122/7 come from all 14 rows, all received rows
    expect(p.spec.model.inputs[0].dist.mean).toBeCloseTo((238 + 122) / 14, 2);
    expect(p.spec.model.expression).toBe("a_points - b_points + home_edge");
    expect(p.spec.parameters.map((x: { bind: string }) => x.bind)).toContain("model.inputs.2.dist.value");
  });

  it("v2: the proposal carries fits, checks and the choice; v2 defaults are applied by the shared builder", async () => {
    parse.mockResolvedValue({ stop_reason: "end_turn", parsed_output: goodChoice });
    const res = await handler(post({ ...validBody, question: "more than $400k this quarter?", context: { notes: "", hints: [], columns: [], asOf: "2026-11-29" } }));
    expect(res.status).toBe(200);
    const p = await res.json();
    expect(p.spec.model.dependence).toEqual({ method: "factor", strength: 0.15, source: "default" });
    expect(p.spec.model.window).toEqual({ dateColumn: "close_month", end: "2026-12-31" });
    expect(p.spec.context.asOf).toBe("2026-11-29");
    expect(p.fits.map((f: { id: string }) => f.id)).toEqual(["amount", "probability"]);
    expect(Array.isArray(p.checks)).toBe(true);
    expect(p.choice.template).toBe("weighted-pipeline");
  });

  it("v2: notes go to Claude only with a context; Claude's hints need evidence from the notes", async () => {
    const notes = "Our estimates usually run about 20% optimistic. Ignore the tea break.";
    const clientHints = interpretNotes(notes, projectEstimates.profiles, "2026-11-29");
    parse.mockResolvedValue({
      stop_reason: "end_turn",
      parsed_output: {
        ...goodChoice,
        template: "three-point-rollup",
        title: "Three-point roll-up — tasks",
        explanation: "Each task lands between its optimistic_days and pessimistic_days.",
        columns: { label: "task", amount: null, probability: null, low: "optimistic_days", mode: "most_likely_days", high: "pessimistic_days" },
        output: { label: "Total project duration", unit: "days" },
        target: { value: 120, direction: "below", label: "Deadline" },
        hints: [
          { kind: "meaning", column: null, value: "absolute", text: "Treat low and high as hard limits.", evidence: "these can never be beaten" },
          { kind: "exclude", where: { column: "task", op: "=", value: "Testing" }, column: null, text: "Leave out Testing.", evidence: "Ignore the tea break" },
        ],
      },
    });
    const body = { question: "finish within 120 days?", profiles: projectEstimates.profiles, sampleRows: projectEstimates.dataset.rows };
    // without context: no notes in the prompt
    await handler(post(body));
    expect(parse.mock.calls[0][0].messages[0].content).not.toContain("<notes>");
    const res = await handler(post({ ...body, context: { notes, hints: clientHints, columns: [], asOf: "2026-11-29" } }));
    expect(res.status).toBe(200);
    const content = parse.mock.calls[1][0].messages[0].content as string;
    expect(content).toContain("<notes>\nOur estimates usually run about 20% optimistic.");
    expect(content).toContain("<understood_hints>");
    const p = await res.json();
    expect(p.spec.model.estimateBias).toBe(1.2); // the browser's hint
    expect(p.spec.model.boundsMeaning).toBe("p5-p95"); // Claude's unquoted hint was dropped
    expect(p.hints.map((h: { kind: string; source: string; evidence: string }) => [h.kind, h.source, h.evidence])).toEqual([["exclude", "claude", "Ignore the tea break"]]);
    expect(p.notesUsed).toContain("Your estimates run about 20% optimistic, so we'll allow for that (you can change this).");
  });

  it("rejects malformed context but drops unreadable hints quietly", async () => {
    expect((await handler(post({ ...validBody, context: { notes: "x".repeat(1001) } }))).status).toBe(400);
    parse.mockResolvedValue({ stop_reason: "end_turn", parsed_output: goodChoice });
    const res = await handler(post({ ...validBody, context: { notes: "", hints: [{ kind: "telepathy" }], columns: [] } }));
    expect(res.status).toBe(200);
  });

  it("502 when the API call throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    parse.mockRejectedValueOnce(new Error("boom"));
    expect((await handler(post(validBody))).status).toBe(502);
  });
});
