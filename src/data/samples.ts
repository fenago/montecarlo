/** Bundled sample datasets (files live in public/samples). */
import type { Dataset } from "../engine/types";
import { parseText } from "./parse";

export interface SampleInfo {
  id: string;
  name: string;
  file: string; // "/samples/x.csv"
  description: string;
  question: string;
}

export const SAMPLES: SampleInfo[] = [
  {
    id: "sales_pipeline",
    name: "Sales pipeline",
    file: "/samples/sales_pipeline.csv",
    description: "24 open deals with stage, amount ($15k–$220k), win probability and expected close month.",
    question: "What is the probability we close more than $400,000 this quarter?",
  },
  {
    id: "project_estimates",
    name: "Project estimates",
    file: "/samples/project_estimates.csv",
    description: "15 project tasks with optimistic, most likely and pessimistic durations in days.",
    question: "How likely are we to finish within 120 days?",
  },
  {
    id: "monthly_financials",
    name: "Monthly financials",
    file: "/samples/monthly_financials.csv",
    description: "36 months of revenue, expenses and new customers for a growing business.",
    question: "What will total profit be over the next 12 months?",
  },
  {
    id: "inventory_demand",
    name: "Inventory demand",
    file: "/samples/inventory_demand.csv",
    description: "120 days of daily unit demand and supplier lead times.",
    question: "What's the risk of a stockout if we hold 900 units?",
  },
];

export function getSample(id: string): SampleInfo | undefined {
  return SAMPLES.find((s) => s.id === id);
}

/** Fetch a bundled sample and parse it. Honours Vite's BASE_URL when the app is served from a sub-path. */
export async function loadSample(id: string): Promise<Dataset> {
  const info = getSample(id);
  if (!info) throw new Error(`Unknown sample "${id}"`);
  const base = (import.meta.env?.BASE_URL ?? "/").replace(/\/$/, "");
  const res = await fetch(base + info.file);
  if (!res.ok) throw new Error(`Could not load sample ${info.name} (HTTP ${res.status})`);
  return parseText(await res.text(), info.name);
}

export interface LiveSourceInfo {
  id: string;
  name: string;
  description: string;
}

/** Live (network) sources, loaded through our own Netlify Functions rather than bundled files. */
export const LIVE_SOURCES: LiveSourceInfo[] = [
  {
    id: "college-football",
    name: "College football (live)",
    description: "Pick two teams — we pull this season's scores from ESPN.",
  },
];
