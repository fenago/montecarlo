/**
 * /api/propose-model — Claude-powered proposal (contract v2).
 *   GET  → { enabled: boolean }  (whether ANTHROPIC_API_KEY is configured)
 *   POST { question, profiles, sampleRows (≤ 500; first 20 go to Claude), context?: { notes, hints, columns, asOf? } }
 *        → 200 Proposal v2 (source "claude", hints each with evidence, notesUsed, fits, checks) + `choice`
 *        | 4xx/5xx { error, details? }
 * `context` is sent by the browser only when the user has the Claude switch on; nothing else about the notes leaves it.
 * Claude returns a ProposalChoice v2 (template + columns + wording + hints + time-series / dependence / window choices);
 * the full spec is built server-side with the offline proposer's builder and checked with validateSpec. `choice` is
 * returned too so the browser can rebuild the same proposal on its full prepared dataset (buildProposalFromChoice).
 * Never logs request data.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { Config } from "@netlify/functions";
import { z } from "zod";
import { defaultPrep, defaultTimePrefs } from "../../src/engine/migrate";
import { buildProposalFromChoice, ProposalBuildError } from "../../src/engine/propose";
import { ColumnProfileSchema, HintEntrySchema, ProposalChoiceSchema, validateSpec } from "../../src/engine/spec";
import type { ColumnProfile, ColumnSetting, DataContext, Dataset, HintEntry, Proposal } from "../../src/engine/types";
import { buildUserMessage, SYSTEM_PROMPT } from "./lib/prompt";

const MAX_BODY_BYTES = 200_000;
const MAX_PROMPT_ROWS = 20; // rows shown to Claude
const MAX_ROWS = 500; // rows accepted for server-side stats (fits, correlation, matchup)
const MAX_NOTES = 1000;
const MODEL = "claude-opus-5-5";

const CellSchema = z.union([z.string().max(1000), z.number(), z.null()]);
const ColumnSettingSchema = z.object({
  name: z.string().min(1).max(200),
  role: z.enum(["amount", "probability", "low", "mode", "high", "period", "quantity", "duration", "label", "group", "outcome", "actual"]).optional(),
  unit: z.enum(["currency", "number", "percent", "days", "units"]).optional(),
  currencySymbol: z.string().max(4).optional(),
  include: z.boolean(),
});
const ContextSchema = z.object({
  notes: z.string().max(MAX_NOTES).default(""),
  hints: z.array(z.unknown()).max(100).default([]),
  columns: z.array(ColumnSettingSchema).max(200).default([]),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const RequestSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  profiles: z.array(ColumnProfileSchema).min(1).max(200),
  sampleRows: z.array(z.record(z.string(), CellSchema)).max(MAX_ROWS).default([]),
  context: ContextSchema.optional(),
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
  // The browser's hints: keep only well-formed entries (never patched).
  const clientHints: HintEntry[] = (body.context?.hints ?? []).flatMap((h) => {
    const r = HintEntrySchema.safeParse(h);
    return r.success ? [r.data as HintEntry] : [];
  });
  const asOf = body.context?.asOf ?? new Date().toISOString().slice(0, 10);
  const promptContext = body.context ? { notes: body.context.notes, hints: clientHints, columns: body.context.columns as ColumnSetting[] } : undefined;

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
      messages: [{ role: "user", content: buildUserMessage(body.question, profiles, promptRows, promptContext, asOf) }],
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
    rows: allRows, // all received rows: fits, correlations and matchup stats use them
    warnings: [],
  };
  const context: DataContext = {
    notes: body.context?.notes ?? "",
    hints: clientHints,
    columns: (body.context?.columns ?? []) as ColumnSetting[],
    prep: defaultPrep(),
    time: defaultTimePrefs(),
    asOf,
  };
  let built;
  try {
    // Claude's hints count only when their evidence is quoted from the notes (or the question); see the builder.
    built = buildProposalFromChoice(choice, dataset, profiles, { question: body.question, context });
  } catch (err) {
    if (err instanceof ProposalBuildError) return json(422, { error: `Claude's model didn't fit the data: ${err.message}` });
    throw err;
  }
  const checked = validateSpec(built.spec, profiles);
  if (!checked.ok) return json(422, { error: "Claude's model didn't pass validation.", details: checked.errors });

  const proposal: Proposal = {
    spec: checked.spec,
    confidence: choice.confidence,
    alternatives: choice.alternatives,
    source: "claude",
    fits: built.fits,
    checks: built.checks,
    notesUsed: built.notesUsed,
    hints: built.hints.filter((h) => h.source === "claude"),
  };
  return json(200, { ...proposal, choice });
};

export const config: Config = { path: "/api/propose-model" };
