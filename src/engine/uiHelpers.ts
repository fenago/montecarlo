/**
 * UI-safe engine helpers. Owner: statistician.
 *
 * Only types and tiny pure code: the sole import is type-only from `./types`, so the UI can use these without pulling
 * simulate.ts / validate.ts (and their fitting, time-series and dependence code) into the main bundle.
 * simulate.ts and validate.ts re-export everything here, so engine code and tests can keep importing from them.
 *
 *  MIN_TRIALS, MAX_TRIALS        trial-count bounds
 *  stressVerdict, STRESS_VERDICT correlation stress-band verdict (§5.3a)
 *  holdoutVerdict                one holdout verdict for the grade and the validation line (§8.4a)
 *  qualityDetails, gradeModel    the §8.4 grade table with plain-words reasons
 */
import type { CriticFinding, FitReport, SimulationResult, StressPoint, ValidationReport } from "./types";

export type { StressPoint };

export const MIN_TRIALS = 100;
export const MAX_TRIALS = 200_000;

const Z975 = 1.959963984540054;

export type Validation = Omit<ValidationReport, "grade" | "reasons">;

// =====================================================================================================================
// correlation stress band (§5.3a)
// =====================================================================================================================

/** Stress-band thresholds (copy.md §8.2, confirmed in robust-modeling.md §5.3a). */
export const STRESS_VERDICT = {
  /** P(target) between the two lines differs by at least this (absolute, 5 points). */
  points: 0.05,
  /** …or, for a rare event (both chances under 10% or both over 90%), at least 2 points and a doubling of the tail. */
  rarePoints: 0.02,
  rareRatio: 2,
  /** P5–P95 widths differ by at least this factor (larger ÷ smaller ≥ 1.2). */
  widthRatio: 1.2,
} as const;

export interface StressVerdict {
  /** copy.md `stress.verdict.small` / `stress.verdict.large`. */
  verdict: "small" | "large";
  /** |P(target) strong − P(target) independent|, when there is a target. */
  pointsApart?: number;
  /** larger ÷ smaller P5–P95 width of the two lines (1 = identical). */
  widthRatio: number;
}

/**
 * Does "how much things move together" matter for this answer? "large" when the two stress lines' P(target) differ by
 * ≥ 5 points (≥ 2 points and a doubled tail for rare events), or their 9-in-10 ranges differ in width by ≥ 20%.
 * Both lines use the same random numbers (common random numbers), so the comparison is far less noisy than two
 * independent 2,000-trial runs.
 */
export function stressVerdict(stress: { independent: StressPoint; strong: StressPoint }): StressVerdict {
  const { independent: a, strong: b } = stress;
  const wa = a.p95 - a.p5;
  const wb = b.p95 - b.p5;
  const lo = Math.min(wa, wb);
  const hi = Math.max(wa, wb);
  const widthRatio = hi <= 0 ? 1 : lo <= 0 ? Infinity : hi / lo;
  const EPS = 1e-9; // thresholds are inclusive; guard 0.45 − 0.4 = 0.04999…
  let large = widthRatio >= STRESS_VERDICT.widthRatio - EPS;
  let pointsApart: number | undefined;
  if (a.p !== undefined && b.p !== undefined) {
    pointsApart = Math.abs(b.p - a.p);
    if (pointsApart >= STRESS_VERDICT.points - EPS) large = true;
    const rareLow = a.p < 0.1 && b.p < 0.1;
    const rareHigh = a.p > 0.9 && b.p > 0.9;
    if ((rareLow || rareHigh) && pointsApart >= STRESS_VERDICT.rarePoints - EPS) {
      const qa = rareLow ? a.p : 1 - a.p;
      const qb = rareLow ? b.p : 1 - b.p;
      const qlo = Math.min(qa, qb);
      if (qlo <= 0 || Math.max(qa, qb) / qlo >= STRESS_VERDICT.rareRatio - EPS) large = true;
    }
  }
  return { verdict: large ? "large" : "small", ...(pointsApart !== undefined ? { pointsApart } : {}), widthRatio };
}

// =====================================================================================================================
// grade (§8.4)
// =====================================================================================================================

export type Reason = { ok: boolean; text: string; level: "C" | "B" | "A" };
export type Holdout = NonNullable<ValidationReport["holdout"]>;

/** Number of held-back points behind coverage80 (hits80 / coverage80; hVal when nothing was caught). */
function heldBack(ho: Pick<Holdout, "coverage80" | "hits80" | "hVal">): number {
  return ho.coverage80 > 0 ? Math.round(ho.hits80 / ho.coverage80) : ho.hVal;
}

/** Half-width of the binomial 95% band around the nominal 80% for H held-back points (§8.1). */
function coverageBand(H: number): number {
  return Z975 * Math.sqrt((0.8 * 0.2) / Math.max(1, H));
}

/**
 * "Better than same as last period" (§8.4): the model's MASE is below the naive last-value forecast's MASE on the same
 * held-back periods. (MASE's scale is the in-sample one-step naive error, so for multi-step horizons even the naive
 * forecast itself scores above 1; comparing with 1 would fail almost every multi-period model. §13.2.)
 */
function beatsNaive(ho: Pick<Holdout, "mase" | "baselines">): boolean {
  const ref = ho.baselines.naive.mase;
  return Number.isFinite(ho.mase) && (Number.isFinite(ref) ? ho.mase < ref : ho.mase < 1);
}

/** The one holdout verdict the grade, its reasons and the UI's validation line all read (robust-modeling.md §8.4a). */
export interface HoldoutVerdict {
  /**
   * Coverage of the 80% range, judged against the binomial 95% band around 80% for this many held-back points:
   * `asExpected` inside the band · `tooNarrow` below it · `farTooNarrow` below it and under 50% · `tooWide` every
   * point caught and above the band (only possible from 16 points).
   */
  coverage: "asExpected" | "tooNarrow" | "farTooNarrow" | "tooWide";
  /** The actual held-back total fell outside 90% of the simulated totals (PIT < 0.05 or > 0.95). */
  totalOutside: false | "below" | "above";
  /** MASE below the naive "same as last period" forecast's MASE. */
  beatsNaive: boolean;
  /** Coverage as expected, the total inside, and beats naive: the holdout counts as passed (grade A possible). */
  passed: boolean;
  /** "6 of 9" */
  hits: string;
  heldBack: number;
  /** copy.md key of the validation line (§5.2; `quality.reason.outsideAll` when the total fell outside). */
  lineKey: "validation.result.asExpected" | "validation.result.tooNarrow" | "validation.result.tooWide" | "quality.reason.outsideAll";
  /** The validation line in plain words (copy.md §5.2), consistent with the grade reasons. */
  line: string;
}

export function holdoutVerdict(ho: Holdout): HoldoutVerdict {
  const H = heldBack(ho);
  const band = coverageBand(H);
  const pit = ho.pitTotal;
  const totalOutside: HoldoutVerdict["totalOutside"] = pit < 0.05 ? "below" : pit > 0.95 ? "above" : false;
  const coverage: HoldoutVerdict["coverage"] =
    ho.coverage80 < 0.8 - band ? (ho.coverage80 < 0.5 ? "farTooNarrow" : "tooNarrow") : ho.coverage80 > 0.8 + band && ho.hits80 >= H ? "tooWide" : "asExpected";
  const naiveOk = beatsNaive(ho);
  const per = `${ho.periodLabel}s`;
  const hits = `${ho.hits80} of ${H}`;
  let lineKey: HoldoutVerdict["lineKey"];
  let line: string;
  if (totalOutside) {
    lineKey = "quality.reason.outsideAll";
    line = `When we tested on your last ${ho.hVal} ${per}, the real total landed outside almost every simulated future.`;
  } else if (coverage === "tooNarrow" || coverage === "farTooNarrow") {
    lineKey = "validation.result.tooNarrow";
    line = `Tested on your last ${ho.hVal} ${per}: the likely range caught only ${hits} actual values. The real range is probably wider.`;
  } else if (coverage === "tooWide") {
    lineKey = "validation.result.tooWide";
    line = `Tested on your last ${ho.hVal} ${per}: the likely range caught all ${H}, and was much wider than needed. The real range is probably narrower.`;
  } else {
    lineKey = "validation.result.asExpected";
    line = `Tested on your last ${ho.hVal} ${per}: the likely range (8 in 10) caught ${hits} actual values. That's about what we'd expect.`;
  }
  return { coverage, totalOutside, beatsNaive: naiveOk, passed: coverage === "asExpected" && !totalOutside && naiveOk, hits, heldBack: H, lineKey, line };
}

/** A Brier score below a coin flip's 0.25 counts as calibrated outcome history (§8.4). */
const BRIER_COIN = 0.25;

const pct0 = (x: number) => `${Math.round(x * 100)}%`;

/**
 * The numbers behind the reasons, for "More details" only (copy.md §5.1 `quality.details.*`): MASE against naive, the
 * Brier score, coverage and the PIT of the total. Never in primary copy.
 */
export function qualityDetails(validation: Validation): string[] {
  const out: string[] = [];
  const ho = validation.holdout;
  if (ho) {
    const v = holdoutVerdict(ho);
    out.push(`Accuracy score (MASE): ${ho.mase.toFixed(2)}, vs ${ho.baselines.naive.mase.toFixed(2)} for 'same as last ${ho.periodLabel}'`);
    out.push(`80% range caught ${v.hits} held-back ${ho.periodLabel}s (${pct0(ho.coverage80)}); 95% range caught ${pct0(ho.coverage95)}`);
    out.push(`The real held-back total was above ${pct0(ho.pitTotal)} of simulated totals`);
    out.push(`Typical error: ${pct0(ho.mape)}${ho.wape !== undefined ? " (WAPE)" : " (MAPE)"}, vs ${pct0(ho.baselines.naive.mape)} for 'same as last ${ho.periodLabel}' and ${pct0(ho.baselines.iid.mape)} for replaying past ${ho.periodLabel}s`);
  }
  const brier = validation.calibration?.brier;
  if (brier !== undefined) out.push(`Calibration score (Brier): ${brier.toFixed(3)}; 0.25 is a coin flip`);
  return out;
}

/**
 * The model-quality grade (§8.4): the worst triggered level wins; A needs a passed holdout or calibrated outcome
 * history. Critic findings contribute through `caps`. "Key input" = |sensitivity ρ| ≥ 0.3 (matched on FitReport
 * label or id); without sensitivity every fitted input counts as key. Reasons follow copy.md §5.1 `quality.reason.*`;
 * the numbers behind them are in `details` (`qualityDetails`).
 */
export function gradeModel(input: {
  validation: Validation;
  fits: FitReport[];
  checks: CriticFinding[];
  sensitivity?: SimulationResult["sensitivity"];
}): Pick<ValidationReport, "grade" | "reasons"> & { details: string[] } {
  const { validation, fits, checks, sensitivity } = input;
  const reasons: Reason[] = [];
  const bad = (level: "C" | "B", text: string) => reasons.push({ ok: false, text, level });
  const good = (text: string) => reasons.push({ ok: true, text, level: "A" });

  const isKey = (f: FitReport): boolean => {
    if (!sensitivity) return true;
    const s = sensitivity.find((x) => x.label === f.label || x.label === f.id || (f.column !== undefined && x.label === f.column));
    return !!s && Math.abs(s.rho) >= 0.3;
  };
  const name = (f: FitReport) => f.column ?? f.label;

  // ---- critic findings ----
  const seen = new Set<string>();
  for (const c of checks) {
    if (!c.caps) continue;
    const text = c.message.split(/(?<=[.!?])\s/)[0];
    if (seen.has(text)) continue;
    seen.add(text);
    bad(c.caps, text);
  }

  // ---- holdout (one verdict: holdoutVerdict) ----
  const ho = validation.holdout;
  let passed = false;
  if (ho) {
    const v = holdoutVerdict(ho);
    const last = `your last ${ho.hVal} ${ho.periodLabel}s`;
    if (v.totalOutside) bad("C", `When we tested on ${last}, the real total landed outside almost every simulated future.`);
    if (v.coverage === "farTooNarrow") bad("C", `Tested on ${last}, the likely range (8 in 10) caught only ${v.hits}. The real range is much wider.`);
    else if (v.coverage === "tooNarrow") bad("B", `Tested on ${last}, the likely range (8 in 10) caught ${v.hits}. The real range may be wider.`);
    if (!v.beatsNaive) bad("B", `On ${last} it was no more accurate than guessing "same as last ${ho.periodLabel}".`);
    if (v.passed) {
      passed = true;
      good(`Tested on ${last}: the likely range caught ${v.hits}, and it beat "same as last ${ho.periodLabel}".`);
    }
  }
  const brier = validation.calibration?.brier;
  if (brier !== undefined) {
    if (brier < BRIER_COIN) {
      passed = true;
      good("Your recorded chances matched past outcomes well.");
    } else bad("B", "Your recorded chances did no better than a coin flip at predicting past outcomes.");
  } else if (!ho) {
    const why = validation.holdoutSkipped;
    bad("B", why ? `We had no history to test the model against: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : "We had no history to test the model against.");
  }

  // ---- inputs ----
  for (const f of fits) {
    const key = isKey(f);
    const fitted = f.source === "data";
    if (!key || !fitted) continue;
    if (f.gof.verdict === "poor" && f.n < 30) bad("C", `The shape for ${name(f)} fits poorly and rests on only ${f.n} values.`);
    if (f.n < 8) bad("C", f.n === 1 ? `${name(f)} drives the result but rests on a single value.` : `${name(f)} drives the result but rests on only ${f.n} values.`);
    else if (f.n < 30) bad("B", `${name(f)} drives the result and rests on ${f.n} values, so its range is uncertain.`);
    if (f.gof.verdict === "fair") bad("B", `The shape for ${name(f)} is only a fair match to your data.`);
  }

  // ---- A conditions ----
  if (!fits.some((f) => f.source === "data" && f.gof.verdict === "poor")) {
    const tested = fits.filter((f) => f.source === "data" && (f.gof.verdict === "good" || f.dist?.type === "empirical"));
    if (tested.length) good(`The shapes match your data well (${tested.map(name).slice(0, 3).join(", ")}).`);
  }

  const failed = reasons.filter((r) => !r.ok);
  const grade: "A" | "B" | "C" = failed.some((r) => r.level === "C") ? "C" : failed.length || !passed ? "B" : "A";
  if (grade === "B" && failed.length === 0) bad("B", "Nothing in your history could confirm the model yet.");
  const order = { C: 0, B: 1, A: 2 };
  const sorted = [...reasons.filter((r) => !r.ok).sort((a, b) => order[a.level] - order[b.level]), ...reasons.filter((r) => r.ok)];
  return { grade, reasons: sorted.map(({ ok, text }) => ({ ok, text })), details: qualityDetails(validation) };
}
