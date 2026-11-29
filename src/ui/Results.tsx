import { useState } from "react";
import type { CSSProperties } from "react";
import { cfbSpecInfo } from "../engine/sports/specs";
import { RESULT_CHECKS } from "../engine/critic";
import type { CriticFinding, Dataset, ModelSpec, SimulationResult, StressPoint } from "../engine/types";
import { ChecksList } from "./ChecksList";
import { Button, MetricTile } from "./components";
import { chanceWords, fmtProbability, fmtValue, fullNumber } from "./format";
import { CfbContext } from "./CfbContext";
import { Histogram } from "./Histogram";

interface Props {
  result: SimulationResult;
  spec: ModelSpec;
  dataset: Dataset;
  question: string;
  stale: boolean;
  onRerun: () => void;
  onCopied: () => void;
  headingId: string;
  /** Checks that need a result (C-16, C-26, C-30), the dismissed keys, and what to do with them. */
  checks?: CriticFinding[];
  dismissed?: string[];
  onApplyCheck?: (key: string, fix: number) => void;
  onDismissCheck?: (key: string) => void;
  onRestoreCheck?: (key: string) => void;
}

export function matchupTeams(spec: ModelSpec): { a: string; b: string } | null {
  if (spec.template !== "matchup" || spec.model.kind !== "variables") return null;
  const a = spec.model.inputs.find((i) => i.id === "a_points");
  const b = spec.model.inputs.find((i) => i.id === "b_points");
  if (a && b) return { a: a.label.replace(/ points$/, ""), b: b.label.replace(/ points$/, "") };
  // Rating-model matchups (inputs rating_edge, home_edge, noise): the team names live in the input label.
  const info = cfbSpecInfo(spec);
  return info && info.market === "margin" ? { a: info.a, b: info.b } : null;
}

const TWO_WORD_MASCOTS = ["crimson tide","golden gophers","red raiders","fighting irish","blue devils","tar heels","yellow jackets","scarlet knights","green wave","golden bears","sun devils","wolf pack","demon deacons","horned frogs","mean green","black knights","nittany lions","fighting illini","golden eagles","red wolves","rainbow warriors","mountain hawks","ragin' cajuns","blue raiders","golden flashes","thundering herd","runnin' rebels","red storm","golden hurricane","blue hens","war eagles","gamecocks","bluejays"];

export function shortTeam(name: string): string {
  const w = name.trim().split(/\s+/);
  const last2 = w.slice(-2).join(" ").toLowerCase();
  if (w.length >= 3 && TWO_WORD_MASCOTS.includes(last2)) return w.slice(0, -2).join(" ");
  return w.length >= 3 ? w.slice(0, -1).join(" ") : w.length === 2 ? w[0] : name;
}

function marginText(v: number, t: { a: string; b: string }): string {
  const n = Math.round(Math.abs(v));
  if (n === 0) return "Even";
  return v > 0 ? `${shortTeam(t.a)} by ${n}` : `${shortTeam(t.b)} by ${n}`;
}

function strength(rho: number): string {
  const a = Math.abs(rho);
  return a >= 0.5 ? "Strong influence" : a >= 0.2 ? "Moderate influence" : "Small influence";
}

/** A chance for ranges ("36%"): one decimal under 10%, never "Less than". */
function pctText(p: number): string {
  const v = p * 100;
  return `${v < 10 ? v.toFixed(1).replace(/\.0$/, "") : Math.round(v)}%`;
}

function countWhere(samples: Float64Array, pred: (v: number) => boolean): number {
  let c = 0;
  for (let i = 0; i < samples.length; i++) if (pred(samples[i])) c++;
  return c / samples.length;
}

function csvEscape(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildCsv(result: SimulationResult, spec: ModelSpec, question: string): string {
  const s = result.stats;
  const lines = [
    `# Question: ${question}`,
    `# Model: ${spec.title}`,
    `# Simulated futures: ${result.trials}, run #${spec.seed}`,
    `# Most likely,${s.p50}`,
    `# Downside (1 in 20),${s.p5}`,
    `# Upside (1 in 20),${s.p95}`,
  ];
  if (result.probability !== undefined) lines.push(`# Chance of target,${result.probability}`);
  lines.push(`future,${csvEscape(spec.output.label)}`);
  for (let i = 0; i < result.samples.length; i++) lines.push(`${i + 1},${result.samples[i]}`);
  return lines.join("\n") + "\n";
}

export function Results({ result, spec, dataset, question, stale, onRerun, onCopied, headingId, checks = [], dismissed = [], onApplyCheck, onDismissCheck, onRestoreCheck }: Props) {
  const [asTable, setAsTable] = useState(false);
  const st = result.stats;
  const unit = spec.output.unit;
  const mt = matchupTeams(spec);
  const cfb = cfbSpecInfo(spec);
  const isTotal = cfb?.market === "total";
  const target = spec.target;
  const degenerate = st.sd === 0 || st.min === st.max;

  const out = (v: number) => (mt ? marginText(v, mt) : fmtValue(v, unit));
  const axis = (v: number) => (mt ? (Math.round(v) > 0 ? `+${Math.round(v)}` : Math.round(v) < 0 ? `−${Math.abs(Math.round(v))}` : "0") : fmtValue(v, unit));
  const winP = mt ? countWhere(result.samples, (v) => v > 0) : undefined;
  const targetText = target ? (mt ? (target.value === 0 ? "" : `${Math.abs(target.value)} points`) : fmtValue(target.value, unit)) : "";
  const prob = result.probability;

  let headline: string;
  let sub: string;
  let answerLabel = "";
  let answerValue = "";
  if (mt && winP !== undefined && (!target || target.value === 0)) {
    headline = `${fmtProbability(winP)} chance ${mt.a} beats ${mt.b}`;
    sub = `That's ${chanceWords(winP)} simulated games.`;
    answerLabel = `Chance ${mt.a} wins`;
    answerValue = fmtProbability(winP);
  } else if (target && prob !== undefined && spec.template === "lead-time-demand" && target.direction === "above") {
    headline = `${fmtProbability(prob)} chance of a stockout`;
    sub = `Demand during the lead time is more than your ${targetText} in ${chanceWords(prob)} simulated futures.`;
    answerLabel = "Stockout risk";
    answerValue = fmtProbability(prob);
  } else if (isTotal && target && prob !== undefined) {
    const side = target.direction === "above" ? "over" : "under";
    headline = `${fmtProbability(prob)} chance the total goes ${side} ${targetText} points`;
    sub = `${cfb.a} and ${cfb.b} combine for ${target.direction === "above" ? `more than ${targetText} points` : `${targetText} points or fewer`} in ${chanceWords(prob)} simulated games.`;
    answerLabel = `Chance the total goes ${side} ${targetText}`;
    answerValue = fmtProbability(prob);
  } else if (target && prob !== undefined) {
    const phrase = mt ? `${mt.a} winning by ${target.direction === "above" ? `more than ${targetText}` : `${targetText} or fewer`}` : target.direction === "above" ? `more than ${targetText}` : `${targetText} or less`;
    headline = mt ? `${fmtProbability(prob)} chance of ${phrase}` : `${fmtProbability(prob)} chance of ${phrase}`;
    sub = `That's ${chanceWords(prob)} simulated futures.`;
    answerLabel = target.direction === "above" ? `Chance of more than ${targetText}` : `Chance of ${targetText} or less`;
    answerValue = fmtProbability(prob);
  } else {
    headline = `Most likely ${spec.output.label}: ${out(st.p50)}; 90% of futures fall between ${out(st.p5)} and ${out(st.p95)}`;
    sub = `Based on ${fullNumber(result.trials, 0)} simulated futures.`;
  }

  const ci = result.probabilityCI;
  const sm = result.serviceMetrics;
  const answerP = mt && winP !== undefined && (!target || target.value === 0) ? winP : prob;
  const outside = answerP !== undefined && (answerP === 0 || answerP === 1) && !mt;

  // chart
  const chartTarget = mt
    ? { value: target?.value ?? 0, direction: (target?.direction ?? "above") as "above" | "below", label: target && target.value !== 0 ? `Target ${targetText}` : "Even" }
    : target
      ? { value: target.value, direction: target.direction, label: `Target ${targetText}` }
      : undefined;
  const modeIdx = result.histogram.counts.indexOf(Math.max(...result.histogram.counts));
  const modeVal = (result.histogram.edges[modeIdx] + result.histogram.edges[modeIdx + 1]) / 2;
  const alt = `Bar chart of ${fullNumber(result.trials, 0)} simulated futures. Values range from ${out(st.min)} to ${out(st.max)}, peaking near ${out(modeVal)}.${
    answerP !== undefined ? ` ${fmtProbability(answerP)} of futures ${mt ? `have ${mt.a} winning` : `are ${target?.direction === "below" ? "at or under" : "above"} the target of ${targetText}`}.` : ""
  }`;

  // drivers
  const drivers = result.sensitivity.slice(0, 6);
  const top = drivers[0];
  const noDriver = !top || Math.abs(top.rho) < 0.2;

  // summary
  const parts: string[] = [];
  if (mt && winP !== undefined) parts.push(`You have roughly ${chanceWords(winP).replace("about ", "a ").replace(/(\d) in (\d+)/, "$1-in-$2")} chance that ${mt.a} beats ${mt.b}.`);
  else if (target && prob !== undefined)
    parts.push(`You have roughly ${chanceWords(prob).replace("about ", "a ").replace(/(\d) in (\d+)/, "$1-in-$2")} chance of ${target.direction === "above" ? `reaching more than ${targetText}` : `staying at or under ${targetText}`}.`);
  parts.push(`Most likely you'll land near ${out(st.p50)}; 9 in 10 futures fall between ${out(st.p5)} and ${out(st.p95)}.`);
  parts.push(noDriver ? "No single input dominates the outcome." : `${top.label.charAt(0).toUpperCase()}${top.label.slice(1)} matters more than anything else${spec.model.kind === "rows" ? " in your data" : ""}.`);
  const summary = parts.join(" ");

  const download = () => {
    const blob = new Blob([buildCsv(result, spec, question)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${dataset.name.replace(/[^\w.-]+/g, "_")}-simulation-run${spec.seed}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      onCopied();
    } catch {
      /* clipboard unavailable */
    }
  };

  const moe = answerP !== undefined ? 1.96 * Math.sqrt((answerP * (1 - answerP)) / result.trials) : 0;

  return (
    <section className={`results${stale ? " results--stale" : ""}`} aria-labelledby={headingId}>
      <h2 className="sr-only" id={headingId} tabIndex={-1}>
        Results
      </h2>
      {stale && (
        <div className="note note--warning stale-note" role="status">
          <div className="note__body">
            <strong className="note__title">Out of date</strong>
            <span className="note__text">Settings changed since this run.</span>
          </div>
          <div className="note__actions">
            <Button variant="secondary" size="sm" onClick={onRerun}>
              Run again to update
            </Button>
          </div>
        </div>
      )}
      <div className="headline" aria-live="polite">
        <p className="headline__text" data-testid="headline">
          {headline}
        </p>
        <p className="headline__sub">{sub}</p>
        {ci && !mt && (
          <p className="headline__sub" data-testid="probability-ci">
            Likely between {pctText(ci[0])} and {pctText(ci[1])}. Another run could land anywhere in this range. More simulated futures make it tighter.
          </p>
        )}
        {outside && <p className="headline__sub">Your target is outside every simulated future, so treat this as "very unlikely" (or "almost certain"), not impossible.</p>}
      </div>

      {mt && winP !== undefined && (
        <div className="card card--glass stack stack--sm">
          <div className="winbar" role="img" aria-label={`Win chances: ${mt.a} ${Math.round(winP * 100)} percent, ${mt.b} ${100 - Math.round(winP * 100)} percent`}>
            <div className="winbar__a" style={{ "--a": `${winP * 100}%` } as CSSProperties} />
          </div>
          <div className="winbar__legend">
            <span>
              {mt.a} {Math.round(winP * 100)}%
            </span>
            <span>
              {mt.b} {100 - Math.round(winP * 100)}%
            </span>
          </div>
        </div>
      )}

      <dl className="metrics">
        {answerLabel ? <MetricTile tone="accent" label={answerLabel} value={answerValue} /> : <MetricTile tone="accent" label="Average" value={out(st.mean)} />}
        <MetricTile text={!!mt} label={mt ? "Most likely margin" : "Most likely"} value={out(st.p50)} help="Half of the simulated futures came in below this, half above." />
        <MetricTile text={!!mt} label="Downside (1 in 20)" value={out(st.p5)} help="Only 1 in 20 futures came in lower than this. A cautious planning number." />
        <MetricTile text={!!mt} label="Upside (1 in 20)" value={out(st.p95)} help="Only 1 in 20 futures came in higher than this. A stretch outcome." />
      </dl>

      {degenerate ? (
        <div className="note note--warning" role="status">
          <div className="note__body">
            <span className="note__text">
              Every simulated future gave the same result, {out(st.mean)}. Nothing in this model is uncertain. Check that at least one input has a spread.
            </span>
          </div>
        </div>
      ) : (
        <section className="chart" aria-labelledby={`${headingId}-chart`}>
          <div className="chart__head">
            <h3 className="chart__title" id={`${headingId}-chart`}>
              {mt ? `Margin of victory for ${mt.a}` : `Range of ${spec.output.label}`}
            </h3>
            <span className="chart__meta">
              {fullNumber(result.trials, 0)} simulated futures · run #{spec.seed}
            </span>
            <Button variant="quiet" size="sm" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
              {asTable ? "Show as chart" : "Show as table"}
            </Button>
          </div>
          {asTable ? (
            <div className="table-wrap chart__table" role="region" aria-label="Histogram as a table" tabIndex={0}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Range</th>
                    <th scope="col" className="table__num">
                      Futures
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {result.histogram.counts.map((c, i) => (
                    <tr key={i}>
                      <td>
                        {out(result.histogram.edges[i])} to {out(result.histogram.edges[i + 1])}
                      </td>
                      <td className="table__num">{fullNumber(c, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Histogram edges={result.histogram.edges} counts={result.histogram.counts} target={chartTarget} fmt={axis} alt={alt} />
          )}
          {mt && <p className="chart__summary">Bars to the right of zero are games {mt.a} wins.</p>}
        </section>
      )}

      <div className="results__row">
        <div className="card card--glass">
          <h3 className="card__title">What drives the result</h3>
          {noDriver ? (
            <p className="card__text">No single input stands out. The range comes from many small uncertainties adding up.</p>
          ) : (
            <>
              <ul className="tornado">
                {drivers.map((d) => (
                  <li className="tornado__row" key={d.label}>
                    <span className="tornado__label" title={d.label}>
                      {d.label}
                    </span>
                    <span className="tornado__track">
                      <span className={`tornado__bar tornado__bar--${d.rho >= 0 ? "pos" : "neg"}`} style={{ "--value": Math.min(1, Math.abs(d.rho)) } as CSSProperties} />
                    </span>
                    <span className="tornado__value">
                      {d.rho >= 0 ? "+" : "−"}
                      {Math.abs(d.rho).toFixed(2)}
                      <span className="sr-only">
                        . {strength(d.rho)}: higher {d.label} gives a {d.rho >= 0 ? "higher" : "lower"} result.
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="tornado__dir">Longer bars matter more. Narrow these down and your range narrows too.</p>
            </>
          )}
        </div>
        <div className="card card--glass stack stack--sm">
          <h3 className="card__title">In plain English</h3>
          <p className="card__text">{summary}</p>
          <div className="row row--wrap row--sm">
            <Button variant="secondary" size="sm" onClick={download}>
              Download results CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={copy}>
              Copy summary
            </Button>
            <Button variant="secondary" size="sm" onClick={onRerun}>
              Run again
            </Button>
          </div>
        </div>
      </div>

      {sm && (
        <section className="card card--glass stack stack--sm" aria-labelledby={`${headingId}-service`}>
          <h3 className="card__title" id={`${headingId}-service`}>Planning your stock</h3>
          <dl className="metrics" data-testid="service-metrics">
            <MetricTile label="Stockout risk" value={fmtProbability(1 - sm.cycleServiceLevel)} help="The share of reorder cycles in which demand during the lead time is more than the stock you hold." />
            <MetricTile label="Units short, on average" value={fmtValue(sm.expectedShort, unit)} help="Averaged over every simulated future, including the many with no stockout. When you do run out, the gap is bigger." />
            <MetricTile
              label={`Reorder point (${Math.round(sm.serviceTarget * 100)}%)`}
              value={fmtValue(sm.reorderPoint, unit)}
              sub={`${fmtValue(sm.reorderPointCI[0], unit)} to ${fmtValue(sm.reorderPointCI[1], unit)}`}
              help="The stock level that covers demand while you wait, as often as your service target. Change the target under Assumptions."
            />
            <MetricTile label="Safety stock" value={fmtValue(sm.safetyStock, unit)} help={`Units above average lead-time demand. The textbook formula (z × spread) suggests ${fmtValue(sm.safetyStockNormal, unit)}. Ours comes from your actual demand, so it can differ.`} />
            {sm.fillRate !== undefined && <MetricTile label="Demand met from stock" value={fmtProbability(sm.fillRate)} help="The share of demand you can serve from stock." />}
          </dl>
        </section>
      )}

      {result.stress && !mt && <StressBand stress={result.stress} base={{ p: prob, p5: st.p5, p95: st.p95 }} fmt={out} headingId={`${headingId}-stress`} />}

      {(checks.length > 0 || dismissed.length > 0) && onApplyCheck && onDismissCheck && onRestoreCheck && (
        <ChecksList
          heading="Checks on this result"
          findings={checks.filter((c) => !dismissed.includes(c.key))}
          dismissed={checks.filter((c) => dismissed.includes(c.key))}
          passed={Math.max(0, RESULT_CHECKS.length - checks.length)}
          onApply={onApplyCheck}
          onDismiss={onDismissCheck}
          onRestore={onRestoreCheck}
        />
      )}

      {cfb && <CfbContext dataset={dataset} aName={cfb.a} headingId={`${headingId}-cfb`} />}

      <details className="disclosure">
        <summary className="disclosure__summary">More details</summary>
        <div className="disclosure__body stack stack--sm">
          <p>Average (mean): {out(st.mean)}</p>
          <p>
            10th / 25th / 75th / 90th percentile: {out(st.p10)} / {out(st.p25)} / {out(st.p75)} / {out(st.p90)}
          </p>
          {answerP !== undefined && (
            <p>
              With {fullNumber(result.trials, 0)} futures, the chance shown may shift by about ±{(moe * 100).toFixed(1)} percentage points between runs.
            </p>
          )}
          {result.percentileCI && (
            <p>
              Where the likely and the 1-in-20 values could really sit, allowing for simulation noise: most likely {out(result.percentileCI.p50[0])} to {out(result.percentileCI.p50[1])}; downside{" "}
              {out(result.percentileCI.p5[0])} to {out(result.percentileCI.p5[1])}; upside {out(result.percentileCI.p95[0])} to {out(result.percentileCI.p95[1])}.
            </p>
          )}
          {result.convergence && (
            <p data-testid="convergence">
              {result.convergence.extended ? `We kept simulating, up to ${fullNumber(result.trials, 0)} futures, until the chance was steady. ` : ""}
              {result.convergence.converged
                ? answerP !== undefined
                  ? `The chance is steady to about ±1 percentage point.`
                  : `The average is steady to about ±${fmtValue(1.96 * result.convergence.seMean, unit)}.`
                : answerP !== undefined && result.convergence.trialsForOnePt
                  ? `About ${fullNumber(result.convergence.trialsForOnePt, 0)} futures would make the chance steady to ±1 percentage point.`
                  : "More futures would make the numbers steadier."}
            </p>
          )}
          {result.dependenceNote && <p>{result.dependenceNote}</p>}
          <p>Ran in {(result.durationMs / 1000).toFixed(2)} s</p>
        </div>
      </details>
    </section>
  );
}

interface StressProps {
  stress: NonNullable<SimulationResult["stress"]>;
  base: { p?: number; p5: number; p95: number };
  fmt: (v: number) => string;
  headingId: string;
}

/** The answer when inputs are independent, as modelled, and strongly linked: how much "moving together" matters. */
function StressBand({ stress, base, fmt, headingId }: StressProps) {
  const rows: { label: string; pt: Pick<StressPoint, "p" | "p5" | "p95"> }[] = [
    { label: "Fully independent", pt: stress.independent },
    { label: "As modelled", pt: base },
    { label: "Strongly linked", pt: stress.strong },
  ];
  const hasP = rows.every((r) => r.pt.p !== undefined);
  const lo = Math.min(...rows.map((r) => r.pt.p ?? 0));
  const hi = Math.max(...rows.map((r) => r.pt.p ?? 0));
  const width = (r: { p5: number; p95: number }) => r.p95 - r.p5;
  const wMin = Math.min(...rows.map((r) => width(r.pt)));
  const wMax = Math.max(...rows.map((r) => width(r.pt)));
  const large = (hasP && hi - lo >= 0.05) || (wMin > 0 && wMax / wMin - 1 >= 0.2) || (wMin === 0 && wMax > 0);
  return (
    <section className="card card--glass stack stack--sm" aria-labelledby={headingId} data-testid="stress-band">
      <h3 className="card__title" id={headingId}>If things move together more, or less</h3>
      <p className="card__text">
        We assumed your inputs move together a little. Here's your answer if that's wrong.{" "}
        {large ? 'Your answer changes a lot, so it\'s worth setting how much they move together under "How inputs behave".' : "Your answer barely changes, so this assumption doesn't matter much."}
      </p>
      <div className="table-wrap" role="region" aria-label="Your answer if inputs move together less or more" tabIndex={0}>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Assumption</th>
              {hasP && <th scope="col" className="table__num">Chance</th>}
              <th scope="col" className="table__num">Downside (1 in 20)</th>
              <th scope="col" className="table__num">Upside (1 in 20)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                {hasP && <td className="table__num">{fmtProbability(r.pt.p as number)}</td>}
                <td className="table__num">{fmt(r.pt.p5)}</td>
                <td className="table__num">{fmt(r.pt.p95)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-secondary">Each of the two outer lines is a quick extra run with fewer simulated futures, so it's a little less precise than the main answer.</p>
    </section>
  );
}
