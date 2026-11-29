/**
 * /api/propose-model — Claude-powered ModelSpec proposal.
 *   GET  → { enabled: boolean }  (whether ANTHROPIC_API_KEY is configured)
 *   POST { question, profiles, sampleRows (≤ 500; first 20 go to Claude) } → 200 Proposal (source "claude") | 4xx/5xx { error, details? }
 * Claude returns a ProposalChoice (template + columns + expression + wording); the full spec is built
 * server-side with the offline proposer's builder and checked with validateSpec.
 * Never logs request data.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { Config } from "@netlify/functions";
import { z } from "zod";
import { buildSpecFromChoice, ProposalBuildError } from "../../src/engine/propose";
import { ColumnProfileSchema, ProposalChoiceSchema, validateSpec } from "../../src/engine/spec";
import type { ColumnProfile, Dataset, Proposal } from "../../src/engine/types";
import { buildUserMessage, SYSTEM_PROMPT } from "./lib/prompt";

const MAX_BODY_BYTES = 200_000;
const MAX_PROMPT_ROWS = 20; // rows shown to Claude
const MAX_ROWS = 500; // rows accepted for server-side stats (matchup, correlation)
const MODEL = "claude-opus-5-5";

const CellSchema = z.union([z.string().max(1000), z.number(), z.null()]);
const RequestSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  profiles: z.array(ColumnProfileSchema).min(1).max(200),
  sampleRows: z.array(z.record(z.string(), CellSchema)).max(MAX_ROWS).default([]),
});

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export default async (req: Request): Promise<Response> => {
  const enabled = Boolean(process.env.ANTHROPIC_API_KEY);
  if (req.method === "GET") return json(200, { enabled });
  if (req.method !== "POST") return json(405, { error: "Use GET or POST." });
  if (!enabled) return json(503, { error: "Claude isn't set up on this site, so the built-in proposer will be used." });

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return json(413, { error: "That request is too large. Send profiles and at most 20 sample rows." });
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES)
    return json(413, { error: "That request is too large. Send profiles and at most 20 sample rows." });

  let body: z.infer<typeof RequestSchema>;
  try {
    const parsed = RequestSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return json(400, { error: "The request is missing a question or column profiles.", details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
    body = parsed.data;
  } catch {
    return json(400, { error: "The request body isn't valid JSON." });
  }
  const profiles = body.profiles as ColumnProfile[];
  const allRows = body.sampleRows;
  const promptRows = allRows.slice(0, MAX_PROMPT_ROWS);

  let message;
  try {
    const client = new Anthropic();
    message = await client.beta.messages.parse({
      model: MODEL,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // on a policy decline the API re-runs on a server-chosen fallback model
      max_tokens: 16000,
      output_config: { effort: "medium", format: betaZodOutputFormat(ProposalChoiceSchema) },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: buildUserMessage(body.question, profiles, promptRows) }],
    });
  } catch (err) {
    const status = err instanceof Anthropic.APIError ? err.status : undefined;
    // Log only the failure kind, never the request data.
    console.error("propose-model: Claude call failed", status ?? (err instanceof Error ? err.name : "unknown"));
    if (err instanceof Anthropic.RateLimitError) return json(502, { error: "Claude is busy right now. Try again in a minute." });
    return json(502, { error: "We couldn't reach Claude." });
  }

  // The fallback model can itself refuse, so the refusal check stays.
  if (message.stop_reason === "refusal") return json(422, { error: "Claude declined to propose a model for this question." });
  if (message.stop_reason === "max_tokens") return json(502, { error: "Claude's answer was cut off." });
  const choice = message.parsed_output;
  if (!choice) return json(502, { error: "Claude's answer couldn't be read." });

  const dataset: Dataset = {
    name: "sample",
    columns: profiles.map((p) => p.name),
    rows: allRows, // all received rows: per-team matchup stats and correlations use the full data
    warnings: [],
  };
  let spec;
  try {
    spec = buildSpecFromChoice(choice, dataset, profiles);
  } catch (err) {
    if (err instanceof ProposalBuildError) return json(422, { error: `Claude's model didn't fit the data: ${err.message}` });
    throw err;
  }
  const checked = validateSpec(spec, profiles);
  if (!checked.ok) return json(422, { error: "Claude's model didn't pass validation.", details: checked.errors });

  const proposal: Proposal = {
    spec: checked.spec,
    confidence: choice.confidence,
    alternatives: choice.alternatives,
    source: "claude",
  };
  return json(200, proposal);
};

export const config: Config = { path: "/api/propose-model" };
