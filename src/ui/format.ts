import type { ParameterDef, Unit } from "../engine/types";

function trim(n: number, d: number): string {
  return n.toFixed(d).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

export function compactNumber(v: number): string {
  const a = Math.abs(v);
  const s = v < 0 ? "−" : "";
  if (a >= 1e9) return `${s}${trim(a / 1e9, 1)}B`;
  if (a >= 1e6) return `${s}${trim(a / 1e6, a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `${s}${trim(a / 1e3, a >= 1e5 ? 0 : 1)}k`;
  return `${s}${trim(a, a >= 100 ? 0 : a >= 10 ? 1 : 2)}`;
}

export function fullNumber(v: number, maxFrac = 1): string {
  const s = Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: maxFrac });
  return v < 0 && Number(s.replace(/,/g, "")) !== 0 ? `−${s}` : s;
}

function fmtPercentValue(pct: number): string {
  const a = Math.abs(pct);
  return `${pct < 0 ? "−" : ""}${a < 10 ? trim(a, 1) : Math.round(a)}%`;
}

export function fmtValue(v: number, unit: Unit | "multiplier" | "integer" | undefined, full = false): string {
  if (!Number.isFinite(v)) return "—";
  switch (unit) {
    case "currency": {
      const a = Math.abs(v);
      const sign = v < 0 ? "−" : "";
      return full || a < 1000 ? `${sign}$${fullNumber(a, a < 100 ? 2 : 0)}` : `${sign}$${compactNumber(a)}`;
    }
    case "percent":
      return fmtPercentValue(v * 100);
    case "days": {
      const n = full ? fullNumber(v) : Math.abs(v) >= 1000 ? compactNumber(v) : fullNumber(v, Math.abs(v) < 10 ? 1 : 0);
      return `${n} ${n === "1" ? "day" : "days"}`;
    }
    case "units":
      return `${full ? fullNumber(v) : Math.abs(v) >= 1000 ? compactNumber(v) : fullNumber(v, 0)} units`;
    case "multiplier":
      return `×${v.toFixed(2)}`;
    case "integer":
      return fullNumber(v, 0);
    default:
      return full || Math.abs(v) < 1000 ? fullNumber(v, Math.abs(v) < 100 ? 1 : 0) : compactNumber(v);
  }
}

/** Probability as shown in headlines: never 0% / 100%. */
export function fmtProbability(p: number): string {
  if (p < 0.01) return "Less than 1%";
  if (p > 0.99) return "More than 99%";
  return fmtPercentValue(p * 100);
}

const FREQ: [number, string][] = [
  [0.01, "1 in 100"],
  [0.05, "1 in 20"],
  [0.1, "1 in 10"],
  [0.2, "1 in 5"],
  [0.25, "1 in 4"],
  [1 / 3, "1 in 3"],
  [0.4, "2 in 5"],
  [0.5, "1 in 2"],
  [0.6, "3 in 5"],
  [2 / 3, "2 in 3"],
  [0.75, "3 in 4"],
  [0.8, "4 in 5"],
  [0.9, "9 in 10"],
  [0.95, "19 in 20"],
  [0.99, "99 in 100"],
];

export function chanceWords(p: number): string {
  let best = FREQ[0];
  for (const f of FREQ) if (Math.abs(f[0] - p) < Math.abs(best[0] - p)) best = f;
  return `about ${best[1]}`;
}

/** The amount-spread knob: v2 binds it to model.amountNoise.cv (v1 specs: model.amountCv). */
const isNoiseCv = (p: ParameterDef) => p.bind.endsWith("amountNoise.cv") || p.bind.endsWith("amountCv");

/** Slider / control value text for a parameter definition. */
export function fmtParam(p: ParameterDef, v: number): string {
  if (isNoiseCv(p)) return `±${Math.round(v * 100)}%`;
  return fmtValue(v, p.format, true);
}

export function paramSpoken(p: ParameterDef, v: number): string {
  if (isNoiseCv(p)) return `plus or minus ${Math.round(v * 100)} percent`;
  if (p.format === "multiplier") return `times ${v.toFixed(2)}`;
  return fmtParam(p, v);
}

const STAT_PAREN = /\s*\(([^()]*(?:correlation|MASE|\bp [≈<]|Brier)[^()]*)\)/g;

/** Moves bracketed statistics ("(correlation 0.62)", "(p ≈ 0.04)", "(MASE 0.84 vs 0.80)") out of plain text, into a list for "More details". */
export function splitStats(texts: string[]): { plain: string[]; details: string[] } {
  const details: string[] = [];
  const plain = texts.map((t) =>
    t.replace(STAT_PAREN, (_m, inner: string) => {
      details.push(inner.trim());
      return "";
    }),
  );
  return { plain, details };
}
