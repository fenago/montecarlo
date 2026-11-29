---
name: claude-structured-proposal
description: Call Claude from a Netlify Function to propose a ModelSpec as validated structured output. Use when building or changing /api/propose-model.
---

# Claude-powered proposal
- Server only: `netlify/functions/propose-model.mts`, key from `process.env.ANTHROPIC_API_KEY`. Use the official `@anthropic-ai/sdk`.
- Model `claude-opus-5-5`; `output_config: { effort: "medium", format: zodOutputFormat(ProposalSchema) }` with `client.messages.parse(...)`; `max_tokens: 16000`.
- Input: question, column profiles, ≤ 20 sample rows, and the template catalogue. System prompt: you are a Monte Carlo modelling expert; choose one template; use only given column names; explain in ≤ 80 plain words; list assumptions.
- Check `stop_reason` (`refusal`, `max_tokens`) before using `parsed_output`; then run the same `validateSpec()` as the client. Any failure → HTTP 422 with reason; the client falls back to the heuristic and says so.
- Never log the dataset. Return `{ spec, confidence, alternatives, source: "claude" }`.
