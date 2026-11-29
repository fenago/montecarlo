/** Test fixtures: small inline datasets + hand-rolled profiles shaped like the four samples. */
import type { CellValue, ColumnProfile, ColumnType, Dataset, NumericStats, RoleHint } from "./types";

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function stats(values: number[]): NumericStats {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(s.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1)) : 0;
  const skew = sd > 0 ? s.reduce((a, v) => a + ((v - mean) / sd) ** 3, 0) / n : 0;
  return {
    count: n,
    min: s[0],
    max: s[n - 1],
    mean,
    sd,
    p5: quantile(s, 0.05),
    p25: quantile(s, 0.25),
    p50: quantile(s, 0.5),
    p75: quantile(s, 0.75),
    p95: quantile(s, 0.95),
    skew,
  };
}

type ColSpec = { name: string; type: ColumnType; roles: RoleHint[] };

export function makeDataset(name: string, cols: ColSpec[], rows: CellValue[][]): { dataset: Dataset; profiles: ColumnProfile[] } {
  const columns = cols.map((c) => c.name);
  const recs = rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]])) as Record<string, CellValue>);
  const profiles: ColumnProfile[] = cols.map((c, i) => {
    const vals = rows.map((r) => r[i]).filter((v) => v !== null && v !== "");
    const nums = vals.filter((v): v is number => typeof v === "number");
    const isNumeric = nums.length === vals.length && ["number", "currency", "percent", "probability"].includes(c.type);
    return {
      name: c.name,
      type: c.type,
      count: vals.length,
      missing: rows.length - vals.length,
      distinct: new Set(vals).size,
      ...(isNumeric ? { numeric: stats(nums) } : {}),
      discrete: isNumeric && nums.every((n) => Number.isInteger(n)) && new Set(nums).size <= 30,
      roles: c.roles,
      sample: vals.slice(0, 5),
    };
  });
  return { dataset: { name, columns, rows: recs, warnings: [] }, profiles };
}

export const salesPipeline = makeDataset(
  "sales_pipeline.csv",
  [
    { name: "deal", type: "text", roles: ["label"] },
    { name: "stage", type: "category", roles: [] },
    { name: "amount", type: "currency", roles: ["amount"] },
    { name: "win_probability", type: "probability", roles: ["probability"] },
    { name: "close_month", type: "date", roles: ["period"] },
  ],
  [
    ["Acme Corp renewal", "Negotiation", 30000, 0.7, "2026-12"],
    ["Globex expansion", "Proposal", 125000, 0.15, "2026-12"],
    ["Initech platform", "Qualified", 210000, 0.1, "2027-01"],
    ["Umbrella analytics", "Negotiation", 52000, 0.55, "2026-12"],
    ["Hooli migration", "Proposal", 88000, 0.3, "2027-01"],
    ["Stark retainer", "Negotiation", 41000, 0.8, "2026-12"],
    ["Wayne upgrade", "Qualified", 64000, 0.2, "2027-02"],
    ["Tyrell pilot", "Proposal", 19000, 0.45, "2027-01"],
    ["Soylent rollout", "Qualified", 150000, 0.1, "2027-02"],
    ["Cyberdyne support", "Negotiation", 27000, 0.65, "2026-12"],
  ],
);

export const projectEstimates = makeDataset(
  "project_estimates.csv",
  [
    { name: "task", type: "text", roles: ["label"] },
    { name: "optimistic_days", type: "number", roles: ["low", "duration"] },
    { name: "most_likely_days", type: "number", roles: ["mode", "duration"] },
    { name: "pessimistic_days", type: "number", roles: ["high", "duration"] },
  ],
  [
    ["Requirements workshop", 3, 5, 9],
    ["Architecture design", 4, 6, 12],
    ["Data model", 3, 5, 8],
    ["Auth & permissions", 5, 8, 15],
    ["Reporting", 6, 10, 18],
    ["Testing", 8, 12, 25],
  ],
);

const months = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, "0")}`);
const revenue = [206300, 180000, 199100, 216300, 225000, 231400, 210500, 240100, 252300, 238900, 260400, 275000];
const expenses = [157100, 141400, 151200, 168400, 170200, 176300, 162000, 181500, 189900, 180100, 195300, 204800];
const customers = [31, 25, 34, 26, 30, 29, 33, 35, 28, 31, 36, 38];

export const monthlyFinancials = makeDataset(
  "monthly_financials.csv",
  [
    { name: "month", type: "date", roles: ["period"] },
    { name: "revenue", type: "currency", roles: ["amount"] },
    { name: "expenses", type: "currency", roles: ["amount"] },
    { name: "new_customers", type: "number", roles: ["quantity"] },
  ],
  months.map((m, i) => [m, revenue[i], expenses[i], customers[i]]),
);

const demand = [30, 49, 54, 79, 41, 38, 62, 45, 51, 120, 44, 39, 57, 48, 52, 36];
const leadTimes = [14, 15, 14, 12, 16, 14, 13, 15, 21, 14, 12, 15, 14, 17, 13, 14];

export const inventoryDemand = makeDataset(
  "inventory_demand.csv",
  [
    { name: "date", type: "date", roles: ["period"] },
    { name: "units_demanded", type: "number", roles: ["quantity"] },
    { name: "lead_time_days", type: "number", roles: ["duration"] },
  ],
  demand.map((d, i) => [`2026-06-${String(i + 1).padStart(2, "0")}`, d, leadTimes[i]]),
);

/** Two-team college-football style data: one row per completed game per team. */
export function cfbMatchup(gamesA = 7, gamesB = 7) {
  const a: [string, number, string, number, number][] = [
    ["Texas", 1, "home", 38, 17],
    ["Rice", 2, "away", 45, 10],
    ["Oklahoma", 3, "neutral", 24, 27],
    ["Baylor", 4, "home", 31, 14],
    ["TCU", 5, "away", 28, 21],
    ["Kansas", 6, "home", 52, 3],
    ["Iowa St", 7, "away", 20, 24],
  ];
  const b: [string, number, string, number, number][] = [
    ["Auburn", 1, "away", 27, 24],
    ["LSU", 2, "home", 17, 20],
    ["Ole Miss", 3, "home", 35, 13],
    ["Tennessee", 4, "away", 24, 31],
    ["Florida", 5, "neutral", 30, 10],
    ["Missouri", 6, "home", 21, 17],
    ["Kentucky", 7, "away", 41, 7],
  ];
  const rows = [
    ...a.slice(0, gamesA).map(([opp, w, ha, pf, pa]) => ["Georgia Bulldogs", opp, w, ha, pf, pa]),
    ...b.slice(0, gamesB).map(([opp, w, ha, pf, pa]) => ["Alabama Crimson Tide", opp, w, ha, pf, pa]),
  ];
  return makeDataset(
    "cfb",
    [
      { name: "team", type: "category", roles: [] },
      { name: "opponent", type: "category", roles: [] },
      { name: "week", type: "number", roles: ["period"] },
      { name: "home_away", type: "category", roles: [] },
      { name: "points_for", type: "number", roles: [] },
      { name: "points_against", type: "number", roles: [] },
    ],
    rows,
  );
}
