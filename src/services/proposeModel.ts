import { prepare, prepareForSpec } from "../data/prepare";
import { applyColumnSettings, profileDataset } from "../data/profile";
import { migrateSpec } from "../engine/migrate";
import { buildProposalFromChoice, proposeModel } from "../engine/propose";
import type { SpecPrep } from "../engine/propose";
import { validateSpec } from "../engine/spec";
import type { ProposalChoice } from "../engine/spec";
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
}

/** The context Claude may see: notes, the applied hints and the column settings. Nothing else about the notes leaves the browser. */
export function claudeContext(context: DataContext) {
  return {
    notes: context.notes,
    hints: context.hints.filter((h) => !h.dismissed),
    columns: context.columns,
    ...(context.asOf ? { asOf: context.asOf } : {}),
  };
}

/** The Data step's working copy: the user's cleaning settings and applied hints on the raw upload. The upload itself is never changed. */
export function prepareDataStep(dataset: Dataset, context: DataContext): { dataset: Dataset; report: PrepReport } {
  const g = context.time.granularity;
  return prepare(dataset, {
    prep: context.prep,
    hints: context.hints.filter((h) => !h.dismissed),
    ...(context.time.timeColumn !== undefined ? { timeColumn: context.time.timeColumn } : {}),
    ...(g !== "auto" && g !== "irregular" ? { granularity: g } : {}),
  });
}

/** Raw upload → the dataset the proposer sees (the user's cleaning settings and applied hints), its profiles and its PrepReport. */
export function prepareForProposal(dataset: Dataset, profiles: ColumnProfile[], context?: DataContext): { dataset: Dataset; profiles: ColumnProfile[]; prep?: PrepReport } {
  if (!context || readCfbMeta(dataset)) return { dataset, profiles };
  const { dataset: prepared, report } = prepareDataStep(dataset, context);
  return { dataset: prepared, profiles: applyColumnSettings(profileDataset(prepared), context.columns), prep: report };
}

/** Re-prepares the raw upload for a candidate spec so proposal-time checks see dollar figures. */
export function specPrepFor(raw: Dataset, context?: DataContext): SpecPrep | undefined {
  if (!context || readCfbMeta(raw)) return undefined;
  return (spec) => {
    const { dataset, report } = prepareForSpec(raw, migrateSpec(spec));
    return { dataset, report, profiles: applyColumnSettings(profileDataset(dataset), context.columns) };
  };
}

export async function proposeModelSmart(question: string, dataset: Dataset, profiles: ColumnProfile[], opts: ProposeOptions): Promise<Proposal> {
  const ready = prepareForProposal(dataset, profiles, opts.context);
  const specPrep = specPrepFor(dataset, opts.context);
  const local = () => proposeModel(question, ready.dataset, ready.profiles, opts.context, ready.prep, specPrep);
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
        // Notes leave the browser only here, and only because the Claude switch is on.
        body: JSON.stringify({ question, profiles: ready.profiles, sampleRows, ...(opts.context ? { context: claudeContext(opts.context) } : {}) }),
        signal: ctl.signal,
      });
    } finally {
      clearTimeout(t);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // The server also returns the `choice` Claude made: strip it and rebuild the same proposal on the FULL prepared data
    // (the server only saw up to 500 rows), so fits, checks and the spec describe the data the simulation will use.
    const { choice, ...sent } = (await res.json()) as Proposal & { choice?: ProposalChoice };
    let proposal: Proposal = sent;
    if (choice) {
      const built = buildProposalFromChoice(choice, ready.dataset, ready.profiles, {
        question,
        ...(opts.context ? { context: opts.context } : {}),
        ...(ready.prep ? { prep: ready.prep } : {}),
        ...(specPrep ? { specPrep } : {}),
      });
      proposal = { ...sent, spec: built.spec, fits: built.fits, checks: built.checks, notesUsed: built.notesUsed, prep: built.prep, hints: built.hints };
    }
    const v = validateSpec(proposal?.spec, ready.profiles);
    if (!v.ok) throw new Error("invalid spec");
    return { ...proposal, spec: v.spec, source: "claude", ...(ready.prep && !proposal.prep ? { prep: ready.prep } : {}) };
  } catch {
    const p = local();
    return { ...p, notes: [...(p.notes ?? []), FALLBACK_NOTE] };
  }
}
