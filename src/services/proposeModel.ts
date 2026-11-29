import { proposeModel } from "../engine/propose";
import { validateSpec } from "../engine/spec";
import type { ColumnProfile, Dataset, Proposal } from "../engine/types";

export const CLAUDE_TIMEOUT_MS = 8000;
export const FALLBACK_NOTE = "Claude wasn't available, so we used the built-in proposer.";

/** GET /api/propose-model → whether a Claude key is configured. Any failure means "not enabled". */
export async function fetchClaudeEnabled(): Promise<boolean> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch("/api/propose-model", { signal: ctl.signal, headers: { accept: "application/json" } });
    clearTimeout(t);
    if (!res.ok) return false;
    const body = (await res.json()) as { enabled?: unknown };
    return body.enabled === true;
  } catch {
    return false;
  }
}

export async function proposeModelSmart(
  question: string,
  dataset: Dataset,
  profiles: ColumnProfile[],
  opts: { useClaude: boolean },
): Promise<Proposal> {
  if (!opts.useClaude) return proposeModel(question, dataset, profiles);
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), CLAUDE_TIMEOUT_MS);
    const sampleRows = dataset.rows.length <= 500 ? dataset.rows : dataset.rows.slice(0, 20);
    let res: Response;
    try {
      res = await fetch("/api/propose-model", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, profiles, sampleRows }),
        signal: ctl.signal,
      });
    } finally {
      clearTimeout(t);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const proposal = (await res.json()) as Proposal;
    const v = validateSpec(proposal?.spec, profiles);
    if (!v.ok) throw new Error("invalid spec");
    return { ...proposal, spec: v.spec, source: "claude" };
  } catch {
    const p = proposeModel(question, dataset, profiles);
    return { ...p, notes: [...(p.notes ?? []), FALLBACK_NOTE] };
  }
}
