import { useCallback, useEffect, useReducer, useRef } from "react";
import { parseFile } from "./data/parse";
import { profileDataset } from "./data/profile";
import { loadSample, SAMPLES } from "./data/samples";
import { loadMatchup, matchupQuestion } from "./data/sources/collegeFootball";
import type { CfbTeam } from "./data/sources/collegeFootball";
import { setAtPath } from "./engine/spec";
import { cfbHomeEdge, readCfbMeta } from "./engine/sports/specs";
import type { Site } from "./engine/sports/types";
import type { ColumnProfile, Dataset, ModelSpec } from "./engine/types";
import { fetchClaudeEnabled, proposeModelSmart } from "./services/proposeModel";
import { CancelledError, runSimulation, RunError } from "./services/runSimulation";
import { Button, Icon, Stepper } from "./ui/components";
import { Controls } from "./ui/Controls";
import { DataPanel } from "./ui/DataPanel";
import { LIVE_ERROR, MatchupPanel } from "./ui/MatchupPanel";
import { ProposalCard } from "./ui/ProposalCard";
import { QuestionPanel } from "./ui/QuestionPanel";
import { Results } from "./ui/Results";
import { currentStep, initialState, isStale, reducer } from "./ui/state";
import type { Venue } from "./ui/state";

const NUMERIC = new Set(["number", "currency", "percent", "probability"]);

const SITE: Record<Venue, Site> = { "a-home": 1, neutral: 0, "b-home": -1 };

/** Point the home-edge input at the chosen venue, using the fitted home-field advantage when the ratings are there. */
function applyVenue(spec: ModelSpec, teams: { a: string; b: string } | null, venue: Venue, dataset: Dataset): ModelSpec {
  if (spec.template !== "matchup" || spec.model.kind !== "variables" || !teams) return spec;
  const idx = spec.model.inputs.findIndex((i) => i.id === "home_edge" && i.dist.type === "constant");
  if (idx < 0) return spec;
  const meta = readCfbMeta(dataset);
  let edge: number;
  if (meta) edge = cfbHomeEdge(meta, teams.a, SITE[venue]);
  else {
    // Older game-log model without fitted ratings: keep the flat 2.5-point home edge.
    const label = spec.model.inputs[idx].label;
    const aSide = label.endsWith(teams.a) ? 1 : label.endsWith(teams.b) ? -1 : 1;
    edge = (venue === "neutral" ? 0 : (venue === "a-home" ? 2.5 : -2.5)) * aSide;
  }
  return setAtPath(spec, `model.inputs.${idx}.dist`, { type: "constant", value: edge });
}

export function App() {
  const [s, dispatch] = useReducer(reducer, initialState);
  const reqId = useRef(0);
  const runHandle = useRef<{ cancel(): void } | null>(null);
  const stateRef = useRef(s);
  stateRef.current = s;

  useEffect(() => {
    let alive = true;
    fetchClaudeEnabled().then((on) => alive && dispatch({ type: "patch", patch: { claudeEnabled: on } }));
    return () => {
      alive = false;
    };
  }, []);

  // focus management
  useEffect(() => {
    if (!s.focus.id) return;
    const t = setTimeout(() => {
      const el = document.getElementById(s.focus.id);
      if (el) {
        el.focus({ preventScroll: false });
        if (el instanceof HTMLTextAreaElement && s.focus.id === "question-input" && stateRef.current.proposal) el.select();
      }
    }, 30);
    return () => clearTimeout(t);
  }, [s.focus.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // toast auto-dismiss
  useEffect(() => {
    if (!s.toast) return;
    const id = s.toast.id;
    const t = setTimeout(() => {
      if (stateRef.current.toast?.id === id) dispatch({ type: "patch", patch: { toast: null } });
    }, s.toast.undo ? 10000 : 4000);
    return () => clearTimeout(t);
  }, [s.toast?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const propose = useCallback(
    async (question: string, dataset: Dataset, profiles: ColumnProfile[], matchup?: { teams: { a: string; b: string }; venue: Venue } | null) => {
      const id = ++reqId.current;
      dispatch({ type: "patch", patch: { proposing: true, proposeError: null } });
      try {
        let proposal = await proposeModelSmart(question, dataset, profiles, { useClaude: stateRef.current.useClaude && stateRef.current.claudeEnabled });
        if (id !== reqId.current) return;
        if (matchup) proposal = { ...proposal, spec: applyVenue(proposal.spec, matchup.teams, matchup.venue, dataset) };
        dispatch({ type: "proposed", proposal, question });
      } catch {
        if (id !== reqId.current) return;
        dispatch({
          type: "patch",
          patch: { proposing: false, proposeError: "We couldn't build a model from that question. Try naming a column and a target, like \"chance amount totals more than 400,000\"." },
        });
      }
    },
    [],
  );

  const useDataset = (ds: Dataset, sampleId: string | null, question?: string, teams?: { a: string; b: string } | null) => {
    const profiles = profileDataset(ds);
    reqId.current++;
    if (!profiles.some((p) => NUMERIC.has(p.type))) {
      dispatch({ type: "patch", patch: { loadingData: null, dataError: "We couldn't find any numbers in this file. Check the header row, or try a sample." } });
      return null;
    }
    dispatch({ type: "setDataset", dataset: ds, profiles, sampleId, question, matchupTeams: teams });
    return profiles;
  };

  const onFile = async (f: File) => {
    dispatch({ type: "patch", patch: { loadingData: `Reading ${f.name}…`, dataError: null } });
    try {
      const ds = await parseFile(f);
      useDataset(ds, null);
    } catch (e) {
      dispatch({ type: "patch", patch: { loadingData: null, dataError: e instanceof Error ? e.message : `We couldn't read ${f.name}.` } });
    }
  };

  const onSample = async (id: string) => {
    const info = SAMPLES.find((x) => x.id === id);
    if (!info) return;
    dispatch({ type: "patch", patch: { loadingData: `Loading the ${info.name} sample…`, dataError: null } });
    try {
      const ds = await loadSample(id);
      useDataset(ds, id, info.question);
    } catch {
      dispatch({ type: "patch", patch: { loadingData: null, dataError: "The sample didn't load. Check your connection and try again." } });
    }
  };

  const onMatchupLoad = async (a: CfbTeam, b: CfbTeam, season: number): Promise<string | null> => {
    dispatch({ type: "patch", patch: { loadingData: "Loading games…" } });
    try {
      const ds = await loadMatchup(a.id, b.id, season, { site: SITE[stateRef.current.venue] });
      const q = matchupQuestion(a.name, b.name);
      const profiles = useDataset(ds, null, q, { a: a.name, b: b.name });
      if (!profiles) return stateRef.current.dataError;
      void propose(q, ds, profiles, { teams: { a: a.name, b: b.name }, venue: stateRef.current.venue });
      return null;
    } catch (e) {
      dispatch({ type: "patch", patch: { loadingData: null } });
      const msg = e instanceof Error ? e.message : "";
      return /unavailable|reach/i.test(msg) ? `${msg} ${LIVE_ERROR}` : msg || LIVE_ERROR;
    }
  };

  const submitQuestion = () => {
    const st = stateRef.current;
    if (!st.dataset) return;
    const matchup = st.matchupTeams ? { teams: st.matchupTeams, venue: st.venue } : null;
    void propose(st.question, st.dataset, st.profiles, matchup);
  };

  const run = () => {
    const st = stateRef.current;
    if (!st.spec || !st.dataset || st.run.status === "running") return;
    let spec = st.spec;
    let info: string | null = null;
    if (st.result && st.spec === st.resultSpec) {
      spec = { ...spec, seed: Math.floor(Math.random() * 1_000_000) + 1 };
      info = `Same settings, fresh random draws (run #${spec.seed}). Small differences are normal.`;
    }
    dispatch({ type: "patch", patch: { spec, run: { status: "running", progress: 0, error: null, info } } });
    const h = runSimulation(spec, st.dataset, (p) => dispatch({ type: "progress", p }));
    runHandle.current = h;
    const ran = spec;
    h.promise
      .then((result) => dispatch({ type: "runDone", result, spec: ran }))
      .catch((e: unknown) => {
        const had = stateRef.current.result !== null;
        if (e instanceof CancelledError) {
          dispatch({
            type: "patch",
            patch: { run: { status: "idle", progress: 0, error: null, info: had ? "Stopped. Nothing changed — your earlier results are still shown." : "Stopped before finishing. Run again when you're ready." } },
          });
        } else {
          const crashed = e instanceof RunError && e.kind === "crashed";
          const msg = e instanceof Error ? e.message.replace(/\.$/, "") : "unknown error";
          dispatch({
            type: "patch",
            patch: {
              run: {
                status: "idle",
                progress: 0,
                info: null,
                error: crashed ? "The simulation stopped unexpectedly. Try fewer simulated futures, or reload the page." : `The model couldn't run: ${msg}. Go back to the model or adjust the highlighted setting.`,
              },
            },
          });
        }
      })
      .finally(() => {
        runHandle.current = null;
      });
  };

  useEffect(() => () => runHandle.current?.cancel(), []);

  const step = currentStep(s);
  const stale = isStale(s);
  useEffect(() => {
    const names = ["", "Data", "Question", "Model", s.result ? "Results" : "Simulate"];
    document.title = `${names[step]} — Monte Carlo Studio`;
  }, [step, s.result]);
  const outdated = s.proposal !== null && s.proposedQuestion !== s.question;
  const showSimulate = step === 4 && s.spec && s.baseSpec && s.dataset;

  const steps = [
    { n: 1, label: "1 · Data", done: !!s.dataset, reachable: true },
    { n: 2, label: "2 · Question", done: !!s.proposal, reachable: !!s.dataset },
    { n: 3, label: "3 · Model", done: s.accepted, reachable: !!s.proposal },
    { n: 4, label: "4 · Simulate", done: false, reachable: s.accepted },
  ];

  return (
    <>
      <div className="backdrop" aria-hidden="true">
        <div className="backdrop__blob" />
        <div className="backdrop__blob" />
        <div className="backdrop__blob" />
      </div>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        Skip to current step
      </a>
      <div className="app">
        <header className="topbar">
          <a className="topbar__brand" href="/">
            <img className="topbar__logo" src="/brand/drleeai-signature-void.svg" alt="DrLee.ai" width="103" height="32" />
            <span className="topbar__divider" aria-hidden="true"></span>
            <h1 className="topbar__title">Monte Carlo Studio</h1>
          </a>
          <nav className="topbar__nav" aria-label="Progress">
            <Stepper steps={steps} current={step} onGo={(n) => dispatch({ type: "go", step: n })} />
          </nav>
          <div className="topbar__actions">
            <Button variant="secondary" size="sm" onClick={() => dispatch({ type: "startOver" })} disabled={!s.dataset && !s.matchupOpen}>
              Start over
            </Button>
          </div>
        </header>

        <main id="main-content" tabIndex={-1}>
          {showSimulate ? (
            <div className="layout layout--sidebar">
              <Controls
                spec={s.spec!}
                baseSpec={s.baseSpec!}
                dataset={s.dataset!}
                profiles={s.profiles}
                running={s.run.status === "running"}
                progress={s.run.progress}
                hasResult={s.result !== null}
                stale={stale}
                runError={s.run.error}
                runInfo={s.run.info}
                onChange={(spec) => dispatch({ type: "editSpec", spec })}
                onReset={() => dispatch({ type: "resetSpec" })}
                onRun={run}
                onCancel={() => runHandle.current?.cancel()}
                onBack={() => dispatch({ type: "go", step: 3 })}
                headingId="simulate-heading"
              />
              {s.result && s.resultSpec ? (
                <Results
                  result={s.result}
                  spec={s.resultSpec}
                  dataset={s.dataset!}
                  question={s.question}
                  stale={stale}
                  onRerun={run}
                  onCopied={() => dispatch({ type: "patch", patch: { toast: { id: Date.now(), message: "Summary copied." } } })}
                  headingId="results-heading"
                />
              ) : (
                <section className="results" aria-label="Results">
                  <div className="empty-state glass glass--e1">
                    <h3 className="empty-state__title">No results yet</h3>
                    <p className="empty-state__text">Run the simulation to see your answer here.</p>
                    {s.run.status === "running" && <p className="text-secondary" role="status">Simulating…</p>}
                  </div>
                </section>
              )}
            </div>
          ) : (
            <div className="layout">
              {s.matchupOpen ? (
                <MatchupPanel
                  venue={s.venue}
                  onVenue={(v) => dispatch({ type: "patch", patch: { venue: v } })}
                  loading={s.loadingData !== null}
                  onLoad={onMatchupLoad}
                  onClose={() => dispatch({ type: "patch", patch: { matchupOpen: false } })}
                  headingId="data-heading"
                />
              ) : (
                <DataPanel
                  dataset={s.dataset}
                  profiles={s.profiles}
                  loading={s.loadingData}
                  error={s.dataError}
                  sampleId={s.sampleId}
                  matchupActive={s.matchupTeams !== null}
                  onFile={onFile}
                  onSample={onSample}
                  onMatchup={() => dispatch({ type: "patch", patch: { matchupOpen: true, dataError: null } })}
                  headingId="data-heading"
                />
              )}
              <div className="layout__col">
                <QuestionPanel
                  locked={!s.dataset}
                  question={s.question}
                  onChange={(q) => {
                    reqId.current++;
                    dispatch({ type: "patch", patch: { question: q, proposing: false } });
                  }}
                  onSubmit={submitQuestion}
                  proposing={s.proposing}
                  claudeEnabled={s.claudeEnabled}
                  useClaude={s.useClaude}
                  onClaude={(v) => dispatch({ type: "patch", patch: { useClaude: v } })}
                  error={s.proposeError}
                  headingId="question-heading"
                />
                {s.proposing && !s.proposal && (
                  <div className="proposal" aria-busy="true" aria-label="Loading proposal">
                    <div className="stack stack--sm">
                      <span className="skeleton skeleton--title" aria-hidden="true" />
                      <span className="skeleton skeleton--text" aria-hidden="true" />
                      <span className="skeleton skeleton--text" aria-hidden="true" />
                    </div>
                  </div>
                )}
                {s.proposal && s.dataset && (
                  <ProposalCard
                    proposal={s.proposal}
                    dataset={s.dataset}
                    outdated={outdated}
                    onAccept={() => dispatch({ type: "accept" })}
                    onRephrase={() => dispatch({ type: "focus", id: "question-input" })}
                    onProposeAgain={submitQuestion}
                    onTry={(alt) => {
                      const q = `${s.question.trim()} ${alt}`;
                      dispatch({ type: "patch", patch: { question: q } });
                      const matchup = s.matchupTeams ? { teams: s.matchupTeams, venue: s.venue } : null;
                      void propose(q, s.dataset!, s.profiles, matchup);
                    }}
                    headingId="proposal-heading"
                  />
                )}
              </div>
            </div>
          )}
        </main>
        <footer>
          <p className="footer-note">Your data stays in this browser. Nothing is uploaded or saved. Reloading the page clears it.</p>
        </footer>
      </div>
      <div className="toast-region" aria-live="polite">
        {s.toast && (
          <div className="note note--info note--toast" key={s.toast.id}>
            <Icon name="info" />
            <div className="note__body">
              <span className="note__text">{s.toast.message}</span>
            </div>
            {s.toast.undo && (
              <div className="note__actions">
                <Button variant="secondary" size="sm" onClick={() => dispatch({ type: "restore", snapshot: s.toast!.undo! })}>
                  Undo
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
