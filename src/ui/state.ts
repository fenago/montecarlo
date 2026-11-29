import { applyPatch, setAtPath } from "../engine/spec";
import type { Validation } from "../engine/validate";
import type {
  ColumnProfile,
  ColumnSetting,
  ContextChipId,
  CriticFinding,
  DataContext,
  Dataset,
  DistributionV2,
  HintEntry,
  JsonValue,
  ModelSpec,
  PrepOptions,
  Proposal,
  SimulationResult,
  SpecPatch,
  TimePrefs,
} from "../engine/types";
import { defaultPrep, defaultTimePrefs } from "../engine/migrate";
import { flagsFor } from "./ColumnsPanel";
import type { ColumnFix } from "./ColumnsPanel";
import { applyColumnFix, clearColumnFix, effectiveProfiles, emptyContext, mergeHints, newContext, removeHint, rederive, toggleChip } from "./context";

export type Venue = "a-home" | "neutral" | "b-home";

export interface RunState {
  status: "idle" | "running";
  progress: number;
  error: string | null;
  info: string | null;
}

export interface Toast {
  id: number;
  message: string;
  /** Restore the whole state as it was (data-level actions). */
  undo?: AppState;
  /** Undo one spec change (a check's fix, a shape): applied to the current spec so later edits survive. */
  undoPatch?: SpecPatch;
}

/** The held-back test and critic run by the worker for the proposal on screen. */
export interface QualityState {
  status: "idle" | "running" | "done" | "failed";
  validation?: Validation;
  checks?: CriticFinding[];
}

export interface AppState {
  dataset: Dataset | null;
  profiles: ColumnProfile[];
  sampleId: string | null;
  loadingData: string | null;
  dataError: string | null;
  matchupOpen: boolean;
  venue: Venue;
  matchupTeams: { a: string; b: string } | null;
  /** Everything the user told us at the Data step: notes, chips and hints, column settings, cleaning, time. */
  context: DataContext;
  /** Bumped by every user change to `context`; a proposal made at an older version is out of date. */
  contextVersion: number;
  proposedContextVersion: number | null;
  /** Sentences a chip added to the notes, so un-pressing it takes back only what it added. */
  chipText: Record<string, string>;
  chipAsk: "rowIsItem" | "rowIsPeriod" | null;
  /** Columns whose "Show them" list is open. */
  shownMixed: string[];
  quality: QualityState;
  dismissedChecks: string[];
  resultChecks: CriticFinding[];
  question: string;
  proposing: boolean;
  proposeError: string | null;
  proposal: Proposal | null;
  proposedQuestion: string | null;
  baseSpec: ModelSpec | null;
  spec: ModelSpec | null;
  accepted: boolean;
  view: "main" | "simulate";
  run: RunState;
  result: SimulationResult | null;
  resultSpec: ModelSpec | null;
  claudeEnabled: boolean;
  useClaude: boolean;
  toast: Toast | null;
  focus: { id: string; n: number };
}

export const initialState: AppState = {
  dataset: null,
  profiles: [],
  sampleId: null,
  loadingData: null,
  dataError: null,
  matchupOpen: false,
  venue: "neutral",
  matchupTeams: null,
  context: emptyContext(),
  contextVersion: 0,
  proposedContextVersion: null,
  chipText: {},
  chipAsk: null,
  shownMixed: [],
  quality: { status: "idle" },
  dismissedChecks: [],
  resultChecks: [],
  question: "",
  proposing: false,
  proposeError: null,
  proposal: null,
  proposedQuestion: null,
  baseSpec: null,
  spec: null,
  accepted: false,
  view: "main",
  run: { status: "idle", progress: 0, error: null, info: null },
  result: null,
  resultSpec: null,
  claudeEnabled: false,
  useClaude: false,
  toast: null,
  focus: { id: "", n: 0 },
};

export type Action =
  | { type: "patch"; patch: Partial<AppState> }
  | { type: "setDataset"; dataset: Dataset; profiles: ColumnProfile[]; sampleId: string | null; question?: string; matchupTeams?: { a: string; b: string } | null }
  | { type: "proposed"; proposal: Proposal; question: string; contextVersion: number }
  | { type: "setNotes"; notes: string }
  | { type: "chip"; id: ContextChipId; on: boolean; value?: string }
  | { type: "askChip"; chip: AppState["chipAsk"] }
  | { type: "removeHint"; id: string }
  | { type: "setColumn"; name: string; patch: Partial<ColumnSetting> }
  | { type: "setPrep"; patch: Partial<PrepOptions> }
  | { type: "setTime"; patch: Partial<TimePrefs> }
  | { type: "resetPrep" }
  | { type: "fixColumn"; name: string; fix: ColumnFix }
  | { type: "fixAll" }
  | { type: "undoFix"; name: string }
  | { type: "assessing" }
  | { type: "assessed"; validation: Validation; checks: CriticFinding[] }
  | { type: "assessFailed" }
  | { type: "dismissCheck"; key: string }
  | { type: "restoreCheck"; key: string }
  | { type: "applyFix"; key: string; fix: number }
  | { type: "undoPatch"; patch: SpecPatch }
  | { type: "useShape"; fitId: string; dist: DistributionV2 }
  | { type: "accept" }
  | { type: "editSpec"; spec: ModelSpec }
  | { type: "resetSpec" }
  | { type: "runDone"; result: SimulationResult; spec: ModelSpec; checks?: CriticFinding[] }
  | { type: "startOver" }
  | { type: "restore"; snapshot: AppState }
  | { type: "progress"; p: number }
  | { type: "go"; step: number }
  | { type: "focus"; id: string };

let toastN = 0;
const clearDownstream: Partial<AppState> = {
  proposal: null,
  proposedQuestion: null,
  proposedContextVersion: null,
  quality: { status: "idle" },
  dismissedChecks: [],
  resultChecks: [],
  baseSpec: null,
  spec: null,
  accepted: false,
  view: "main",
  result: null,
  resultSpec: null,
  proposeError: null,
  proposing: false,
  run: initialState.run,
};

/** A user change to the Data-step context: the proposal on screen no longer matches it. */
const touched = (s: AppState, context: DataContext, extra: Partial<AppState> = {}): AppState => ({ ...s, context, contextVersion: s.contextVersion + 1, ...extra });

const TREND_PATH = "model.timeSeries.trend";
const SEASON_PATH = "model.timeSeries.seasonality";

/** The checks the UI shows for a proposal: the worker's after its first assess, the proposer's until then. Result checks excluded. */
export function checksOf(s: AppState): CriticFinding[] {
  return (s.quality.checks ?? s.proposal?.checks ?? []).filter((c) => !c.needsResult);
}

/** The findings behind the key, from the proposal's checks or from the checks of the last run. */
function findFinding(s: AppState, key: string): CriticFinding | undefined {
  return [...checksOf(s), ...s.resultChecks].find((c) => c.key === key);
}

/** Same spec edit mirrored into the Data-step time preferences (criterion 44): growth and seasonal live in both places. */
function mirrorTime(s: AppState, spec: ModelSpec): DataContext {
  const ts = spec.model.kind === "variables" ? spec.model.timeSeries : undefined;
  if (!ts) return s.context;
  const t = s.context.time;
  if (t.trend === ts.trend && t.seasonality === ts.seasonality) return s.context;
  return { ...s.context, time: { ...t, trend: ts.trend, seasonality: ts.seasonality } };
}

export function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case "patch":
      return { ...s, ...a.patch };
    case "setDataset": {
      const hadModel = s.proposal !== null;
      const context = newContext(a.dataset, a.profiles, s.context.notes);
      const next: AppState = {
        ...s,
        ...clearDownstream,
        dataset: a.dataset,
        profiles: a.profiles,
        sampleId: a.sampleId,
        loadingData: null,
        dataError: null,
        matchupOpen: false,
        matchupTeams: a.matchupTeams ?? null,
        context,
        contextVersion: s.contextVersion + 1,
        chipText: {},
        chipAsk: null,
        shownMixed: [],
        question: a.question ?? s.question,
        // A36/A59: own file -> notes field; sample or matchup -> question field.
        focus: { id: a.sampleId || a.matchupTeams ? "question-input" : "notes-input", n: s.focus.n + 1 },
      };
      if (hadModel && a.question === undefined) next.toast = { id: ++toastN, message: "New data loaded. We kept your question and notes — propose a model again to update.", undo: s };
      else if (hadModel) next.toast = { id: ++toastN, message: "New data loaded.", undo: s };
      return next;
    }
    case "proposed": {
      // Claude's hints (and the resolved state of ours) are merged into the context without marking anything out of date.
      const context = mergeHints(s.context, a.proposal.hints);
      return {
        ...s,
        context,
        proposing: false,
        proposeError: null,
        proposal: a.proposal,
        proposedQuestion: a.question,
        proposedContextVersion: a.contextVersion,
        baseSpec: a.proposal.spec,
        spec: a.proposal.spec,
        accepted: false,
        view: "main",
        result: null,
        resultSpec: null,
        quality: { status: "idle" },
        dismissedChecks: [],
        resultChecks: [],
        focus: { id: "proposal-heading", n: s.focus.n + 1 },
      };
    }
    case "accept":
      return { ...s, accepted: true, view: "simulate", baseSpec: s.spec, focus: { id: "simulate-heading", n: s.focus.n + 1 } };
    case "editSpec":
      return { ...s, spec: a.spec, context: mirrorTime(s, a.spec), run: { ...s.run, info: null } };
    case "resetSpec":
      return { ...s, spec: s.baseSpec, context: s.baseSpec ? mirrorTime(s, s.baseSpec) : s.context, toast: { id: ++toastN, message: "Controls reset to the proposed defaults." } };
    case "runDone":
      return { ...s, result: a.result, resultSpec: a.spec, resultChecks: a.checks ?? [], run: { status: "idle", progress: 1, error: null, info: s.run.info } };
    case "progress":
      return { ...s, run: { ...s.run, progress: a.p } };
    case "startOver":
      return {
        ...initialState,
        claudeEnabled: s.claudeEnabled,
        useClaude: s.useClaude,
        toast: { id: ++toastN, message: "Started over.", undo: s },
        focus: { id: "data-heading", n: s.focus.n + 1 },
      };
    case "restore":
      return { ...a.snapshot, toast: null, focus: { id: "", n: s.focus.n + 1 } };
    case "go": {
      const ids = ["", "data-heading", "question-heading", "proposal-heading", "simulate-heading"];
      return { ...s, view: a.step === 4 ? "simulate" : "main", focus: { id: ids[a.step], n: s.focus.n + 1 } };
    }
    case "focus":
      return { ...s, focus: { id: a.id, n: s.focus.n + 1 } };

    // ---------- Data step: notes, chips, columns, cleaning ----------
    case "setNotes":
      if (!s.dataset) return s;
      return touched(s, rederive(s.context, a.notes, s.dataset, s.profiles));
    case "chip": {
      if (!s.dataset) return s;
      const r = toggleChip(s.context, s.chipText, a.id, a.on, a.value, s.dataset, s.profiles);
      return touched(s, r.ctx, { chipText: r.chipText, chipAsk: null });
    }
    case "askChip":
      return { ...s, chipAsk: a.chip };
    case "removeHint":
      return touched(s, removeHint(s.context, a.id));
    case "setColumn": {
      if (!s.dataset) return s;
      const columns = s.context.columns.map((c) => (c.name === a.name ? { ...c, ...a.patch } : c));
      return touched(s, rederive({ ...s.context, columns }, s.context.notes, s.dataset, s.profiles));
    }
    case "setPrep":
      return touched(s, { ...s.context, prep: { ...s.context.prep, ...a.patch } });
    case "setTime": {
      const time = { ...s.context.time, ...a.patch };
      const context = { ...s.context, time };
      // Growth and seasonal are one setting shared with Controls: with a model on screen they change it directly.
      const ts = s.spec && s.spec.model.kind === "variables" ? s.spec.model.timeSeries : undefined;
      const only = Object.keys(a.patch).every((k) => k === "trend" || k === "seasonality");
      if (ts && only && s.spec) {
        let spec = s.spec;
        if (a.patch.trend !== undefined) spec = setAtPath(spec, TREND_PATH, a.patch.trend);
        if (a.patch.seasonality !== undefined) spec = setAtPath(spec, SEASON_PATH, a.patch.seasonality);
        return { ...s, context, spec, baseSpec: s.accepted ? s.baseSpec : spec };
      }
      return touched(s, context);
    }
    case "resetPrep":
      return touched(s, { ...s.context, prep: defaultPrep(), time: defaultTimePrefs() }, { toast: { id: ++toastN, message: "Preparation reset to the defaults.", undo: s } });
    case "fixColumn": {
      if (a.fix === "dontUse") {
        const columns = s.context.columns.map((c) => (c.name === a.name ? { ...c, include: false } : c));
        return touched(s, { ...s.context, columns });
      }
      if (a.fix === "showValues") return { ...s, shownMixed: s.shownMixed.includes(a.name) ? s.shownMixed : [...s.shownMixed, a.name] };
      return touched(s, { ...s.context, prep: applyColumnFix(s.context.prep, a.name, a.fix) });
    }
    case "fixAll": {
      let prep = s.context.prep;
      let n = 0;
      const eff = effectiveProfiles(s.profiles, s.context);
      for (const p of eff) {
        for (const f of flagsFor(p, s.dataset?.rows.length ?? 0)) {
          if (f.key === "missing") (prep = applyColumnFix(prep, p.name, "fillMedian")), n++;
          else if (f.key === "outliers") (prep = applyColumnFix(prep, p.name, "cap")), n++;
        }
      }
      if (prep.duplicates !== "drop") prep = { ...prep, duplicates: "drop" };
      return touched(s, { ...s.context, prep }, { toast: { id: ++toastN, message: `Applied ${n || 1} recommended ${n === 1 || n === 0 ? "fix" : "fixes"}. Your file is unchanged.`, undo: s } });
    }
    case "undoFix": {
      const shown = s.shownMixed.filter((c) => c !== a.name);
      return touched(s, { ...s.context, prep: clearColumnFix(s.context.prep, a.name) }, { shownMixed: shown });
    }

    // ---------- Step 3: quality, checks, fits ----------
    case "assessing":
      return { ...s, quality: { ...s.quality, status: "running" } };
    case "assessed":
      return { ...s, quality: { status: "done", validation: a.validation, checks: a.checks } };
    case "assessFailed":
      return { ...s, quality: { status: "failed" } };
    case "dismissCheck":
      return s.dismissedChecks.includes(a.key) ? s : { ...s, dismissedChecks: [...s.dismissedChecks, a.key] };
    case "restoreCheck":
      return { ...s, dismissedChecks: s.dismissedChecks.filter((k) => k !== a.key) };
    case "applyFix": {
      const f = findFinding(s, a.key);
      const fix = f?.fixes?.[a.fix];
      if (!f || !fix || !s.spec) return s;
      const done = applyPatch(s.spec, fix.patch);
      return {
        ...s,
        spec: done.spec,
        baseSpec: s.accepted ? s.baseSpec : done.spec,
        context: mirrorTime(s, done.spec),
        toast: { id: ++toastN, message: `${fix.label}: done.`, undoPatch: done.undo },
      };
    }
    case "undoPatch": {
      if (!s.spec) return s;
      const done = applyPatch(s.spec, a.patch);
      return { ...s, spec: done.spec, baseSpec: s.accepted ? s.baseSpec : done.spec, context: mirrorTime(s, done.spec), toast: null };
    }
    case "useShape": {
      if (!s.spec || !s.proposal) return s;
      const m = s.spec.model;
      const base = m.kind === "variables" ? { at: m.inputs.findIndex((i) => i.id === a.fitId), path: "model.inputs" } : m.kind === "compound" ? { at: 0, path: a.fitId === m.demand.id ? "model.demand" : a.fitId === m.leadTime.id ? "model.leadTime" : "" } : null;
      if (!base) return s;
      const path = m.kind === "variables" ? (base.at >= 0 ? `model.inputs.${base.at}` : "") : base.path;
      if (!path) return s;
      const family = a.dist.type === "empirical" && a.dist.smooth ? "empirical-smooth" : a.dist.type;
      const patch: SpecPatch = [
        { path: `${path}.dist`, value: a.dist as unknown as JsonValue },
        { path: `${path}.fitMode`, value: family === "constant" ? "manual" : family },
      ];
      const done = applyPatch(s.spec, patch);
      const fits = (s.proposal.fits ?? []).map((f) => {
        if (f.id !== a.fitId || !f.dist) return f;
        const chosen = f.alternatives.find((x) => x.dist === a.dist);
        return { ...f, dist: a.dist, alternatives: [{ dist: f.dist, verdict: f.gof.verdict }, ...f.alternatives.filter((x) => x !== chosen)] };
      });
      return {
        ...s,
        spec: done.spec,
        baseSpec: s.accepted ? s.baseSpec : done.spec,
        proposal: { ...s.proposal, fits },
        toast: { id: ++toastN, message: "Changed the shape.", undoPatch: done.undo },
      };
    }
  }
}

export function currentStep(s: AppState): number {
  if (!s.dataset) return 1;
  if (s.view === "simulate" && s.accepted) return 4;
  if (s.proposal) return 3;
  return 2;
}

export function isStale(s: AppState): boolean {
  return s.result !== null && s.spec !== s.resultSpec;
}

/** Why the proposal on screen no longer matches what the user has said, if it doesn't. */
export function outdatedReason(s: AppState): "question" | "data" | "both" | null {
  if (!s.proposal) return null;
  const q = s.proposedQuestion !== s.question;
  const d = s.proposedContextVersion !== s.contextVersion;
  return q && d ? "both" : q ? "question" : d ? "data" : null;
}

export type { HintEntry };
