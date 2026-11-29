import { proposeModel } from "../engine/propose";
import { validateSpec } from "../engine/spec";
import { readCfbMeta } from "../engine/sports/specs";
import type { ColumnProfile, DataContext, Dataset, PrepReport, Proposal } from "../engine/types";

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

export interface ProposeOptions {
  useClaude: boolean;
  /** What the user told us at the Data step. Reaches the built-in proposer always; reaches Claude only when `useClaude`. */
  context?: DataContext;
  /** The prep report for `dataset` (already prepared by the caller), passed through to the proposal. */
  prep?: PrepReport;
}

/** v2 proposeModel takes (question, prepared, profiles, context?, prep?); this wrapper keeps the call valid while it lands. */
type ProposeFn = (q: string, d: Dataset, p: ColumnProfile[], context?: DataContext, prep?: PrepReport) => Proposal;
const builtIn = proposeModel as unknown as ProposeFn;

/** The context Claude may see: notes, the applied hints and the column settings. Nothing else about the notes leaves the browser. */
export function claudeContext(context: DataContext) {
  return {
    notes: context.notes,
    hints: context.hints.filter((h) => !h.dismissed),
    columns: context.columns,
  };
}

export async function proposeModelSmart(question: string, dataset: Dataset, profiles: ColumnProfile[], opts: ProposeOptions): Promise<Proposal> {
  const local = () => builtIn(question, dataset, profiles, opts.context, opts.prep);
  // College-football matchups use the rating model, which only the built-in proposer knows; Claude never sees them.
  if (!opts.useClaude || readCfbMeta(dataset)) return local();
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), CLAUDE_TIMEOUT_MS);
    const sampleRows = dataset.rows.length <= 500 ? dataset.rows : dataset.rows.slice(0, 20);
    let res: Response;
    try {
      res = await fetch("/api/propose-model", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, profiles, sampleRows, ...(opts.context ? { context: claudeContext(opts.context) } : {}) }),
        signal: ctl.signal,
      });
    } finally {
      clearTimeout(t);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const proposal = (await res.json()) as Proposal;
    const v = validateSpec(proposal?.spec, profiles);
    if (!v.ok) throw new Error("invalid spec");
    return { ...proposal, spec: v.spec, source: "claude", ...(opts.prep && !proposal.prep ? { prep: opts.prep } : {}) };
  } catch {
    const p = local();
    return { ...p, notes: [...(p.notes ?? []), FALLBACK_NOTE] };
  }
}
