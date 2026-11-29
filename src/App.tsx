import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { parseFile } from "./data/parse";
import { profileDataset } from "./data/profile";
import { loadSample, SAMPLES } from "./data/samples";
import { loadMatchup, matchupQuestion } from "./data/sources/collegeFootball";
import type { CfbTeam } from "./data/sources/collegeFootball";
import { CRITIC_CHECKS } from "./engine/critic";
import { setAtPath } from "./engine/spec";
import { cfbHomeEdge, readCfbMeta } from "./engine/sports/specs";
import type { Site } from "./engine/sports/types";
import type { ColumnProfile, ContextChipId, DataContext, Dataset, ModelSpec, PrepReport } from "./engine/types";
import { gradeModel } from "./engine/validate";
import { fetchClaudeEnabled, prepareDataStep, proposeModelSmart } from "./services/proposeModel";
import { assessModel, CancelledError, runModel, RunError } from "./services/runSimulation";
import { ChecksList } from "./ui/ChecksList";
import { ColumnsPanel, DataHealth, flagsFor } from "./ui/ColumnsPanel";
import { Button, Icon, Stepper } from "./ui/components";
import { ContextPanel } from "./ui/ContextPanel";
import type { ChipAsk } from "./ui/ContextPanel";
import { effectiveProfiles, fixCount, fixedColumns, fixNotes, newContext } from "./ui/context";
import { Controls } from "./ui/Controls";
import { DataPanel } from "./ui/DataPanel";
import { FitsPanel } from "./ui/FitsPanel";
import { LIVE_ERROR, MatchupPanel } from "./ui/MatchupPanel";
import { PrepPanel } from "./ui/PrepPanel";
import type { PrepDetected } from "./ui/PrepPanel";
import { ProposalCard } from "./ui/ProposalCard";
import { QualityCard } from "./ui/QualityCard";
import { QuestionPanel } from "./ui/QuestionPanel";
import { Results } from "./ui/Results";
import { checksOf, currentStep, initialState, isStale, outdatedReason, reducer } from "./ui/state";
import type { Venue } from "./ui/state";

const NUMERIC = new Set(["number", "currency", "percent", "probability"]);

const PLACEHOLDER: Record<string, string> = {
  sales_pipeline: "e.g. Each row is a deal in our Q3 pipeline. Amounts are in USD. Deals in the same industry tend to close together.",
  project_estimates: "e.g. Each row is a task. Days are working days. Our estimates usually run about 20% optimistic.",
  monthly_financials: "e.g. Each row is a month. Amounts are in USD. December is always our busiest month, and revenue has grown steadily.",
  inventory_demand: "e.g. Each row is a day. Demand spikes on public holidays. Lead times got longer after we changed supplier in March.",
  matchup: "e.g. Each row is one game. Early-season games matter less. The starting quarterback was injured for weeks 4–6.",
  default: "e.g. Each row is a month of sales in euros. March 2023 had a one-off bulk order.",
};

const NOUN_ASK: ChipAsk = {
  chip: "rowIsItem",
  question: "Each row is one…",
  options: ["Deal", "Task", "Project", "Item"].map((v) => ({ value: v.toLowerCase(), label: v })),
};
const PERIOD_ASK: ChipAsk = {
  chip: "rowIsPeriod",
  question: "Each row covers one…",
  options: ["Day", "Week", "Month", "Quarter", "Year"].map((v) => ({ value: v.toLowerCase(), label: v })),
};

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
    }, s.toast.undo || s.toast.undoPatch ? 10000 : 4000);
    return () => clearTimeout(t);
  }, [s.toast?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const propose = useCallback(
    async (
      question: string,
      dataset: Dataset,
      profiles: ColumnProfile[],
      matchup?: { teams: { a: string; b: string }; venue: Venue } | null,
      // A dataset loaded in this same event has not reached `stateRef` yet: the caller passes the context it will have.
      fresh?: { context: DataContext; contextVersion: number },
    ) => {
      const id = ++reqId.current;
      const { context, contextVersion } = fresh ?? stateRef.current;
      dispatch({ type: "patch", patch: { proposing: true, proposeError: null } });
      try {
        let proposal = await proposeModelSmart(question, dataset, profiles, { useClaude: stateRef.current.useClaude && stateRef.current.claudeEnabled, context });
        if (id !== reqId.current) return;
        if (matchup) proposal = { ...proposal, spec: applyVenue(proposal.spec, matchup.teams, matchup.venue, dataset) };
        dispatch({ type: "proposed", proposal, question, contextVersion });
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
      void propose(q, ds, profiles, { teams: { a: a.name, b: b.name }, venue: stateRef.current.venue }, { context: newContext(ds, profiles, stateRef.current.context.notes), contextVersion: stateRef.current.contextVersion + 1 });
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
    const h = runModel(spec, st.dataset, (p) => dispatch({ type: "progress", p }), st.proposal?.fits ? { fits: st.proposal.fits, question: st.proposedQuestion ?? st.question } : {});
    runHandle.current = h;
    const ran = spec;
    h.promise
      .then(({ result, checks }) => dispatch({ type: "runDone", result, spec: ran, checks }))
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
  const outdated = outdatedReason(s);
  const showSimulate = step === 4 && s.spec && s.baseSpec && s.dataset;

  // ----- Data step: the working copy (cleaning fixes + applied hints), recomputed shortly after the user stops changing things -----
  const cfb = s.dataset ? readCfbMeta(s.dataset) !== null : false;
  const [working, setWorking] = useState<{ report: PrepReport; rows: Dataset["rows"] } | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  useEffect(() => {
    if (!s.dataset || cfb) {
      setWorking(null);
      return;
    }
    const ds = s.dataset;
    const t = setTimeout(() => {
      try {
        const r = prepareDataStep(ds, s.context);
        setWorking({ report: r.report, rows: r.dataset.rows });
      } catch {
        setWorking(null);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [s.dataset, s.context.prep, s.context.hints, s.context.time.timeColumn, s.context.time.granularity, cfb]); // eslint-disable-line react-hooks/exhaustive-deps

  const eff = useMemo(() => effectiveProfiles(s.profiles, s.context), [s.profiles, s.context.columns]); // eslint-disable-line react-hooks/exhaustive-deps
  const settled = useMemo(() => fixedColumns(s.context.prep), [s.context.prep]);
  const fixes = fixCount(s.context.prep);
  const flagCount = eff.reduce((n, p) => n + (settled.has(p.name) ? 0 : flagsFor(p, s.dataset?.rows.length ?? 0).length), 0);
  const dupCount = s.context.prep.duplicates === "drop" ? 0 : (working?.report.duplicates.filter((d) => d.exact && d.action === "keep").length ?? 0);
  const notes = useMemo(() => (working ? fixNotes(s.context.prep, working.report, s.profiles) : {}), [working, s.context.prep, s.profiles]);
  const mixedNotes = Object.fromEntries(
    s.shownMixed.map((c) => {
      const vals = [...new Set((s.dataset?.rows ?? []).map((r) => r[c]).filter((v) => typeof v === "string" && v.trim() !== "" && !Number.isFinite(Number(String(v).replace(/[$,%\s]/g, "")))))].slice(0, 5);
      return [c, `Not numbers: ${vals.join(", ") || "none found"}. We used the values that are numbers.`];
    }),
  );
  const dateCols = eff.filter((p) => p.type === "date").map((p) => p.name);
  const rowIsPeriod = s.context.hints.some((h) => !h.dismissed && h.kind === "rowMeaning" && h.is === "period");
  const spec3 = s.spec && s.spec.model.kind === "variables" ? s.spec.model.timeSeries : undefined;
  const timeShown = spec3 ? { ...s.context.time, trend: spec3.trend, seasonality: spec3.seasonality } : s.context.time;
  const timeProfile = eff.find((p) => p.type === "date");
  const seriesFit = s.proposal?.fits?.find((f) => f.series);
  const detected: PrepDetected = {
    ...(timeProfile?.granularity && timeProfile.granularity !== "irregular" ? { granularity: timeProfile.granularity } : {}),
    ...(timeProfile ? { timeColumn: timeProfile.name } : {}),
    ...(seriesFit?.series ? { trendNote: seriesFit.series.reason } : {}),
  };
  const ask: ChipAsk | undefined = s.chipAsk === "rowIsItem" ? NOUN_ASK : s.chipAsk === "rowIsPeriod" ? PERIOD_ASK : undefined;
  const onChip = (id: ContextChipId, on: boolean) => {
    if (on && id === "rowIsItem") dispatch({ type: "askChip", chip: "rowIsItem" });
    else if (on && id === "rowIsPeriod" && !detected.granularity) dispatch({ type: "askChip", chip: "rowIsPeriod" });
    else dispatch({ type: "chip", id, on });
  };

  // ----- Step 3: held-back test and critic, run in the worker whenever the model on screen changes -----
  const trust = !!s.proposal && !!s.proposal.fits && s.proposal.spec.template !== "matchup";
  useEffect(() => {
    if (!trust || !s.spec || !s.dataset || showSimulate) return;
    dispatch({ type: "assessing" });
    const job = assessModel(s.spec, s.dataset, () => {}, { fits: s.proposal!.fits, question: s.proposedQuestion ?? s.question });
    job.promise
      .then((r) => dispatch({ type: "assessed", validation: r.validation, checks: r.checks }))
      .catch((e: unknown) => {
        if (!(e instanceof CancelledError)) dispatch({ type: "assessFailed" });
      });
    return () => job.cancel();
  }, [trust, s.spec, s.dataset, s.proposal, !!showSimulate]); // eslint-disable-line react-hooks/exhaustive-deps
  const allChecks = checksOf(s);
  const activeChecks = allChecks.filter((c) => !s.dismissedChecks.includes(c.key));
  const dismissedChecks = allChecks.filter((c) => s.dismissedChecks.includes(c.key));
  const passedChecks = Math.max(0, CRITIC_CHECKS.length - new Set(allChecks.map((c) => c.id)).size);
  const report = useMemo(
    () => (s.quality.status === "done" && s.quality.validation && s.proposal?.fits ? { ...s.quality.validation, ...gradeModel({ validation: s.quality.validation, fits: s.proposal.fits, checks: s.quality.checks ?? [] }) } : undefined),
    [s.quality, s.proposal?.fits],
  );
  const shapeIds = new Set(s.spec?.model.kind === "variables" ? s.spec.model.inputs.map((i) => i.id) : s.spec?.model.kind === "compound" ? [s.spec.model.demand.id, s.spec.model.leadTime.id] : []);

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
                  checks={s.resultChecks}
                  dismissed={s.dismissedChecks}
                  onApplyCheck={(key, fix) => dispatch({ type: "applyFix", key, fix })}
                  onDismissCheck={(key) => dispatch({ type: "dismissCheck", key })}
                  onRestoreCheck={(key) => dispatch({ type: "restoreCheck", key })}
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
                  previewRows={fixes > 0 && !showOriginal && working ? working.rows : undefined}
                >
                  {!cfb && (
                    <>
                      <DataHealth
                        flagCount={flagCount}
                        duplicates={dupCount}
                        fixesApplied={fixes}
                        onFixAll={() => dispatch({ type: "fixAll" })}
                        showingOriginal={showOriginal}
                        onToggleOriginal={setShowOriginal}
                      />
                      <ColumnsPanel
                        profiles={eff}
                        settings={s.context.columns}
                        rows={s.dataset?.rows.length ?? 0}
                        settled={settled}
                        fixNotes={{ ...notes, ...mixedNotes }}
                        onChange={(name, patch) => dispatch({ type: "setColumn", name, patch })}
                        onFix={(name, fix) => dispatch({ type: "fixColumn", name, fix })}
                        onUndoFix={(name) => dispatch({ type: "undoFix", name })}
                      />
                      <ContextPanel
                        notesId="notes-input"
                        notes={s.context.notes}
                        onNotes={(v) => dispatch({ type: "setNotes", notes: v })}
                        hints={s.context.hints}
                        onChip={onChip}
                        onRemoveHint={(id) => dispatch({ type: "removeHint", id })}
                        placeholder={PLACEHOLDER[s.sampleId ?? (s.matchupTeams ? "matchup" : "default")] ?? PLACEHOLDER.default}
                        claudeAvailable={s.claudeEnabled}
                        ask={ask}
                        onAsk={(chip, value) => dispatch({ type: "chip", id: chip, on: true, value })}
                        onCancelAsk={() => dispatch({ type: "askChip", chip: null })}
                      />
                      <PrepPanel
                        prep={s.context.prep}
                        time={timeShown}
                        dateColumns={dateCols}
                        showTime={dateCols.length > 0 || rowIsPeriod}
                        detected={detected}
                        onPrep={(patch) => dispatch({ type: "setPrep", patch })}
                        onTime={(patch) => dispatch({ type: "setTime", patch })}
                        onReset={() => dispatch({ type: "resetPrep" })}
                      />
                    </>
                  )}
                </DataPanel>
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
                {trust && s.proposal && s.dataset && (
                  <>
                    <QualityCard report={report} pending={s.quality.status === "idle" || s.quality.status === "running"} failed={s.quality.status === "failed"} />
                    <ChecksList
                      findings={activeChecks}
                      dismissed={dismissedChecks}
                      passed={passedChecks}
                      onApply={(key, fix) => dispatch({ type: "applyFix", key, fix })}
                      onDismiss={(key) => dispatch({ type: "dismissCheck", key })}
                      onRestore={(key) => dispatch({ type: "restoreCheck", key })}
                    />
                    {s.proposal.fits && s.proposal.fits.length > 0 && (
                      <div className="card card--glass fits-card">
                        <FitsPanel fits={s.proposal.fits} canUse={(id) => shapeIds.has(id)} onUseShape={(fitId, dist) => dispatch({ type: "useShape", fitId, dist })} />
                      </div>
                    )}
                  </>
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
            {(s.toast.undo || s.toast.undoPatch) && (
              <div className="note__actions">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => (s.toast!.undo ? dispatch({ type: "restore", snapshot: s.toast!.undo }) : dispatch({ type: "undoPatch", patch: s.toast!.undoPatch! }))}
                >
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
