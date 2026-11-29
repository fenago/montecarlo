import type { ColumnProfile, Dataset, ModelSpec, Proposal, SimulationResult } from "../engine/types";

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
  undo?: AppState;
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
  | { type: "proposed"; proposal: Proposal; question: string }
  | { type: "accept" }
  | { type: "editSpec"; spec: ModelSpec }
  | { type: "resetSpec" }
  | { type: "runDone"; result: SimulationResult; spec: ModelSpec }
  | { type: "startOver" }
  | { type: "restore"; snapshot: AppState }
  | { type: "progress"; p: number }
  | { type: "go"; step: number }
  | { type: "focus"; id: string };

let toastN = 0;
const clearDownstream: Partial<AppState> = {
  proposal: null,
  proposedQuestion: null,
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

export function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case "patch":
      return { ...s, ...a.patch };
    case "setDataset": {
      const hadModel = s.proposal !== null;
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
        question: a.question ?? s.question,
        focus: { id: "question-input", n: s.focus.n + 1 },
      };
      if (hadModel && a.question === undefined) next.toast = { id: ++toastN, message: "New data loaded. We kept your question — propose a model again to update.", undo: s };
      else if (hadModel) next.toast = { id: ++toastN, message: "New data loaded.", undo: s };
      return next;
    }
    case "proposed":
      return {
        ...s,
        proposing: false,
        proposeError: null,
        proposal: a.proposal,
        proposedQuestion: a.question,
        baseSpec: a.proposal.spec,
        spec: a.proposal.spec,
        accepted: false,
        view: "main",
        result: null,
        resultSpec: null,
        focus: { id: "proposal-heading", n: s.focus.n + 1 },
      };
    case "accept":
      return { ...s, accepted: true, view: "simulate", baseSpec: s.spec, focus: { id: "simulate-heading", n: s.focus.n + 1 } };
    case "editSpec":
      return { ...s, spec: a.spec, run: { ...s.run, info: null } };
    case "resetSpec":
      return { ...s, spec: s.baseSpec, toast: { id: ++toastN, message: "Controls reset to the proposed defaults." } };
    case "runDone":
      return { ...s, result: a.result, resultSpec: a.spec, run: { status: "idle", progress: 1, error: null, info: s.run.info } };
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
