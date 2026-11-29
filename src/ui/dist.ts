import type { ColumnProfile, Distribution, DistributionType, VariableInput } from "../engine/types";

export const DIST_LABELS: Record<DistributionType, string> = {
  normal: "Bell curve (Normal)",
  lognormal: "Skewed, never negative (Lognormal)",
  triangular: "Low / likely / high (Triangular)",
  pert: "Low / likely / high, smooth (PERT)",
  uniform: "Anything in a range (Uniform)",
  empirical: "Replay your history (Historical)",
  constant: "Fixed (no uncertainty)",
  // Contract flip (architect): minimal labels; frontend-engineer / ux-designer own the final copy in wave 2.
  gamma: "Skewed, never negative (Gamma)",
  studentT: "Bell curve with wider tails, for little data (Student-t)",
};

export const DIST_HELP: Record<DistributionType, string> = {
  normal: "Most values sit near the typical value; big swings either way are rare and equally likely.",
  lognormal: "Usually modest, occasionally much larger, never below zero. Good for sales, costs and durations with a long tail.",
  triangular: "Straight-line blend of your lowest, most likely and highest guesses. Extremes get noticeable weight.",
  pert: "Like Triangular but leans more toward \"most likely\". The usual choice for expert estimates.",
  uniform: "Every value between low and high is equally likely. Use when you only know the limits.",
  empirical: "Picks real values from your column at random. No shape is assumed; the future looks like your past.",
  constant: "Uses one value every time. Use for things you know for sure.",
  gamma: "Usually modest, sometimes larger, never below zero. A lighter tail than Lognormal.",
  studentT: "Like a bell curve, but allows for bigger surprises because there is little data to go on.",
};

export interface ParamDef {
  key: string;
  label: string;
  help: string;
}

export function paramsFor(type: DistributionType): ParamDef[] {
  switch (type) {
    case "normal":
      return [
        { key: "mean", label: "Typical value", help: "The middle of the bell; the value you'd expect on average." },
        { key: "sd", label: "Spread", help: "How far values typically land from the typical value. About 2 in 3 land within one spread." },
      ];
    case "lognormal":
      return [
        { key: "mean", label: "Average", help: "The long-run average, including the occasional big value." },
        { key: "sd", label: "Spread", help: "Bigger spread means a longer tail of high values." },
      ];
    case "triangular":
    case "pert":
      return [
        { key: "min", label: "Lowest plausible", help: "The lowest value you'd realistically expect." },
        { key: "mode", label: "Most likely", help: "The value you'd bet on if you had to pick one." },
        { key: "max", label: "Highest plausible", help: "The highest value you'd realistically expect." },
      ];
    case "uniform":
      return [
        { key: "min", label: "Low", help: "Nothing below this." },
        { key: "max", label: "High", help: "Nothing above this." },
      ];
    case "constant":
      return [{ key: "value", label: "Fixed value", help: "Used in every simulated future." }];
    case "empirical":
      return [];
    case "gamma":
      return [
        { key: "shape", label: "Shape", help: "Small values give a long tail; large values look like a bell curve." },
        { key: "scale", label: "Scale", help: "Stretches the curve. The average is shape × scale." },
      ];
    case "studentT":
      return [
        { key: "mean", label: "Typical value", help: "The middle of the curve." },
        { key: "scale", label: "Spread", help: "How far values typically land from the typical value." },
        { key: "df", label: "Tail weight", help: "Lower numbers mean bigger surprises are more likely." },
      ];
  }
}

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
    case "gamma": {
      const mean = d.shape * d.scale;
      const sd = Math.sqrt(d.shape) * d.scale;
      return { center: mean, sd, lo: Math.max(0, mean - 2 * sd), hi: mean + 2 * sd };
    }
    case "studentT": {
      // Display moments only (logScale is approximated on the natural scale); wave 2 replaces this with quantile().
      const sd = d.df > 2 ? d.scale * Math.sqrt(d.df / (d.df - 2)) : d.scale * 2;
      const center = d.logScale ? Math.exp(d.mean) : d.mean;
      const s = d.logScale ? center * sd : sd;
      return { center, sd: s, lo: center - 2 * s, hi: center + 2 * s };
    }
  }
}

const r = (n: number) => Number(n.toPrecision(6));

/** Switch distribution type, carrying the typical value and range across. */
export function convertDist(input: VariableInput, to: DistributionType, profiles: ColumnProfile[]): Distribution {
  const from = input.dist;
  if (from.type === to) return from;
  const m = moments(from, input, profiles);
  const sd = m.sd > 0 ? m.sd : Math.max(Math.abs(m.center) * 0.1, (input.range.max - input.range.min) / 20 || 1);
  switch (to) {
    case "normal":
      return { type: "normal", mean: r(m.center), sd: r(sd), truncateAtZero: input.range.min >= 0 };
    case "lognormal":
      return { type: "lognormal", mean: r(Math.max(m.center, sd * 0.1, 1e-6)), sd: r(sd) };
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
      return { type: "empirical", column: input.column ?? "" };
    case "gamma": {
      const mean = Math.max(m.center, 1e-6);
      const shape = (mean / sd) ** 2;
      return { type: "gamma", shape: r(shape), scale: r(mean / shape) };
    }
    case "studentT":
      return { type: "studentT", mean: r(m.center), scale: r(sd), df: 5 };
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
    default:
      break;
  }
  return errs;
}
