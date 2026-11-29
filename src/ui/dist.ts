import { quantile } from "../engine/distributions";
import type { ColumnProfile, Distribution, DistributionType, Truncate, VariableInput } from "../engine/types";

/** What the shape picker offers: the engine's families, plus "smoothed history" (empirical with `smooth`). */
export type ShapeChoice = DistributionType | "empirical-smooth";

export function shapeOf(d: Distribution): ShapeChoice {
  return d.type === "empirical" && d.smooth ? "empirical-smooth" : d.type;
}

export const DIST_LABELS: Record<ShapeChoice, string> = {
  normal: "Bell curve (Normal)",
  lognormal: "Skewed, never negative (Lognormal)",
  triangular: "Low / likely / high (Triangular)",
  pert: "Low / likely / high, smooth (PERT)",
  uniform: "Anything in a range (Uniform)",
  empirical: "Replay your history (Historical)",
  "empirical-smooth": "Replay your history, smoothed",
  constant: "Fixed (no uncertainty)",
  gamma: "Skewed, never negative, lighter tail (Gamma)",
  studentT: "Bell curve with wider tails, for little data (Student-t)",
};

export const DIST_HELP: Record<ShapeChoice, string> = {
  normal: "Most values sit near the typical value; big swings either way are rare and equally likely.",
  lognormal: "Usually modest, occasionally much larger, never below zero. Good for sales, costs and durations with a long tail.",
  triangular: "Straight-line blend of your lowest, most likely and highest guesses. Extremes get noticeable weight.",
  pert: "Like Triangular but leans more toward \"most likely\". The usual choice for expert estimates.",
  uniform: "Every value between low and high is equally likely. Use when you only know the limits.",
  empirical: "Picks real values from your column at random. No shape is assumed; the future looks like your past.",
  "empirical-smooth": "Picks real values from your column and blurs them slightly, so the future can land between past values. Whole-number columns stay whole numbers.",
  constant: "Uses one value every time. Use for things you know for sure.",
  gamma: "Usually modest, sometimes larger, never below zero, with a lighter tail than Lognormal. Set it by its average and spread.",
  studentT: "Like a bell curve, but allows for bigger surprises because there is little data to go on.",
};

/** One editable number of a distribution. `get`/`set` map between what the person sees and the engine's fields. */
export interface ParamDef {
  key: string;
  label: string;
  help: string;
  get(d: Distribution): number;
  set(d: Distribution, v: number): Distribution;
  /** "unit" = formatted in the input's unit; "plain" = a bare number (tail weight). */
  format?: "unit" | "plain";
  /** Slider range override; default is the input's range. */
  range?(input: VariableInput, d: Distribution): { min: number; max: number; step?: number };
}

const field = (key: string, label: string, help: string): ParamDef => ({
  key,
  label,
  help,
  get: (d) => (d as unknown as Record<string, number>)[key],
  set: (d, v) => ({ ...d, [key]: v }) as Distribution,
});

const gammaMean = (d: Distribution) => (d.type === "gamma" ? d.shape * d.scale : 0);
const gammaSd = (d: Distribution) => (d.type === "gamma" ? Math.sqrt(d.shape) * d.scale : 0);
const r = (n: number) => Number(n.toPrecision(6));

function gammaFrom(d: Distribution, mean: number, sd: number): Distribution {
  if (d.type !== "gamma") return d;
  const m = Math.max(mean, 1e-9);
  const s = Math.max(sd, m * 0.01);
  const shape = (m / s) ** 2;
  return { ...d, shape: r(shape), scale: r(m / shape) };
}

export function paramsFor(d: Distribution): ParamDef[] {
  switch (d.type) {
    case "normal":
      return [
        field("mean", "Typical value", "The middle of the bell; the value you'd expect on average."),
        field("sd", "Spread", "How far values typically land from the typical value. About 2 in 3 land within one spread."),
      ];
    case "lognormal":
      return [
        field("mean", "Average", "The long-run average, including the occasional big value."),
        field("sd", "Spread", "Bigger spread means a longer tail of high values."),
      ];
    case "triangular":
    case "pert":
      return [
        field("min", "Lowest plausible", "The lowest value you'd realistically expect."),
        field("mode", "Most likely", "The value you'd bet on if you had to pick one."),
        field("max", "Highest plausible", "The highest value you'd realistically expect."),
      ];
    case "uniform":
      return [field("min", "Low", "Nothing below this."), field("max", "High", "Nothing above this.")];
    case "constant":
      return [field("value", "Fixed value", "Used in every simulated future.")];
    case "empirical":
      return [];
    case "gamma":
      return [
        {
          key: "mean",
          label: "Average",
          help: "The long-run average of the draws.",
          get: gammaMean,
          set: (g, v) => gammaFrom(g, v, gammaSd(g)),
        },
        {
          key: "spread",
          label: "Spread",
          help: "Bigger spread means a longer tail of high values.",
          get: gammaSd,
          set: (g, v) => gammaFrom(g, gammaMean(g), v),
          range: (input) => ({ min: 0, max: Math.max(input.range.max - input.range.min, 1) / 2 }),
        },
      ];
    case "studentT": {
      const log = d.logScale === true;
      return [
        log
          ? {
              key: "mean",
              label: "Typical value",
              help: "The middle of the curve (the median of the draws).",
              get: (x) => (x.type === "studentT" ? Math.exp(x.mean) : 0),
              set: (x, v) => (x.type === "studentT" ? { ...x, mean: r(Math.log(Math.max(v, 1e-9))) } : x),
            }
          : field("mean", "Typical value", "The middle of the curve."),
        log
          ? {
              ...field("scale", "Spread (as a share of the typical value)", "0.1 means values typically land within about 10% of the typical value."),
              format: "plain",
              range: () => ({ min: 0, max: 1, step: 0.01 }),
            }
          : field("scale", "Spread", "How far values typically land from the typical value."),
        {
          ...field("df", "Tail weight", "Lower numbers mean bigger surprises are more likely. Above about 30 it looks like an ordinary bell curve."),
          format: "plain",
          range: () => ({ min: 2.5, max: 50, step: 0.5 }),
        },
      ];
    }
  }
}

// ---------- truncation (a proper re-normalised limit, never a clamp) ----------

export const TRUNCATABLE: ReadonlySet<DistributionType> = new Set(["normal", "lognormal", "gamma", "studentT", "empirical"]);

/** The limits in force, including v1's `truncateAtZero` flag on a spec that hasn't been migrated. */
export function truncateOf(d: Distribution): Truncate {
  if (!TRUNCATABLE.has(d.type)) return {};
  const t = ("truncate" in d ? d.truncate : undefined) ?? {};
  if (d.type === "normal" && d.truncateAtZero && t.lower === undefined) return { ...t, lower: 0 };
  return t;
}

/** Set the limits; drops v1's flag and an empty truncate. */
export function withTruncate(d: Distribution, t: Truncate): Distribution {
  if (!TRUNCATABLE.has(d.type)) return d;
  const clean: Truncate = {};
  if (t.lower !== undefined) clean.lower = t.lower;
  if (t.upper !== undefined) clean.upper = t.upper;
  const { truncate: _old, ...rest } = d as Distribution & { truncate?: Truncate; truncateAtZero?: boolean };
  delete (rest as { truncateAtZero?: boolean }).truncateAtZero;
  return (Object.keys(clean).length ? { ...rest, truncate: clean } : rest) as Distribution;
}

// ---------- switching shape ----------

interface Moments {
  center: number;
  sd: number;
  lo: number;
  hi: number;
}

function moments(d: Distribution, input: VariableInput, profiles: ColumnProfile[]): Moments {
  const span = input.range.max - input.range.min;
  switch (d.type) {
    case "normal":
    case "lognormal":
      return { center: d.mean, sd: d.sd, lo: d.mean - 2 * d.sd, hi: d.mean + 2 * d.sd };
    case "triangular":
    case "pert":
      return { center: d.mode, sd: (d.max - d.min) / 4, lo: d.min, hi: d.max };
    case "uniform":
      return { center: (d.min + d.max) / 2, sd: (d.max - d.min) / 4, lo: d.min, hi: d.max };
    case "constant":
      return { center: d.value, sd: span / 10, lo: d.value - span / 5, hi: d.value + span / 5 };
    case "empirical": {
      const n = profiles.find((p) => p.name === d.column)?.numeric;
      if (n) return { center: n.mean, sd: n.sd, lo: n.p5, hi: n.p95 };
      return { center: (input.range.min + input.range.max) / 2, sd: span / 6, lo: input.range.min, hi: input.range.max };
    }
    case "gamma":
    case "studentT": {
      const q = (u: number) => quantile(d, u);
      const [lo, mid, hi] = [q(0.05), q(0.5), q(0.95)];
      const sd = d.type === "gamma" ? gammaSd(d) : (hi - lo) / 3.29;
      return { center: d.type === "gamma" ? gammaMean(d) : mid, sd, lo, hi };
    }
  }
}

/** Switch shape, carrying the typical value, the range and any limits across. */
export function convertDist(input: VariableInput, to: ShapeChoice, profiles: ColumnProfile[]): Distribution {
  const from = input.dist;
  if (shapeOf(from) === to) return from;
  const m = moments(from, input, profiles);
  const sd = m.sd > 0 ? m.sd : Math.max(Math.abs(m.center) * 0.1, (input.range.max - input.range.min) / 20 || 1);
  const carried = truncateOf(from);
  const lim = (d: Distribution): Distribution => withTruncate(d, Object.keys(carried).length ? carried : {});
  switch (to) {
    case "normal":
      return lim({ type: "normal", mean: r(m.center), sd: r(sd), ...(input.range.min >= 0 && !Object.keys(carried).length ? { truncate: { lower: 0 } } : {}) });
    case "lognormal":
      return lim({ type: "lognormal", mean: r(Math.max(m.center, sd * 0.1, 1e-6)), sd: r(sd) });
    case "triangular":
    case "pert": {
      if (from.type === "triangular" || from.type === "pert") return { type: to, min: from.min, mode: from.mode, max: from.max };
      if (from.type === "uniform") return { type: to, min: from.min, mode: r(m.center), max: from.max };
      return { type: to, min: r(m.center - 2 * sd), mode: r(m.center), max: r(m.center + 2 * sd) };
    }
    case "uniform":
      if (from.type === "triangular" || from.type === "pert") return { type: "uniform", min: from.min, max: from.max };
      return { type: "uniform", min: r(m.center - 2 * sd), max: r(m.center + 2 * sd) };
    case "constant":
      return { type: "constant", value: r(m.center) };
    case "empirical":
    case "empirical-smooth": {
      const column = from.type === "empirical" ? from.column : (input.column ?? "");
      const base: Distribution = { type: "empirical", column, ...(to === "empirical-smooth" ? { smooth: true } : {}), ...(from.type === "empirical" && from.discrete ? { discrete: true } : {}) };
      return lim(base);
    }
    case "gamma": {
      const mean = Math.max(m.center, 1e-6);
      const shape = (mean / sd) ** 2;
      return lim({ type: "gamma", shape: r(shape), scale: r(mean / shape) });
    }
    case "studentT":
      return lim({ type: "studentT", mean: r(m.center), scale: r(sd), df: 5 });
  }
}

export function distErrors(d: Distribution): string[] {
  const errs: string[] = [];
  switch (d.type) {
    case "normal":
      if (d.sd < 0) errs.push("Spread can't be negative.");
      break;
    case "lognormal":
      if (d.sd < 0) errs.push("Spread can't be negative.");
      if (d.mean <= 0) errs.push("The average must be above zero.");
      break;
    case "triangular":
    case "pert":
      if (!(d.min <= d.mode && d.mode <= d.max)) errs.push("\"Most likely\" must be between \"Lowest plausible\" and \"Highest plausible\".");
      break;
    case "uniform":
      if (!(d.min < d.max)) errs.push("\"Low\" must be less than \"High\".");
      break;
    case "gamma":
      if (!(d.shape > 0 && d.scale > 0)) errs.push("The average and spread must be above zero.");
      break;
    case "studentT":
      if (d.scale < 0) errs.push("Spread can't be negative.");
      if (!(d.df > 2)) errs.push("Tail weight must be above 2.");
      break;
    default:
      break;
  }
  const t = truncateOf(d);
  if (t.lower !== undefined && t.upper !== undefined && !(t.lower < t.upper)) errs.push("\"Never below\" must be less than \"Never above\".");
  return errs;
}
