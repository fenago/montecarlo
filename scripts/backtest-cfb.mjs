#!/usr/bin/env node
/**
 * Walk-forward backtest of the college-football rating model (owner: sports-analytics-modeler).
 *
 *   npm run backtest:cfb                       # default: data/cfb/2025-games.json, committed hyperparameters
 *   npm run backtest:cfb -- --tune             # re-run the grid search on weeks 4–8 and report with the winner
 *   npm run backtest:cfb -- --data path.json   # another season file ({ games: [...] } or [...])
 *   npm run backtest:cfb -- --out file.json    # where to write the JSON (default docs/research/college-football-backtest.json)
 *
 * Prints markdown tables to stdout and writes the full report (incl. reliability bins) as JSON.
 * The TypeScript engine is loaded through Vite's module runner, so no build step is needed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const dataPath = resolve(root, arg("--data", "data/cfb/2025-games.json"));
const outPath = resolve(root, arg("--out", "docs/research/college-football-backtest.json"));
const doTune = args.includes("--tune");

const load = async (p) => (await runnerImport(resolve(root, p), { root, configFile: false, logLevel: "silent" })).module;
const report = await load("src/engine/sports/report.ts");
const backtest = await load("src/engine/sports/backtest.ts");
const ratings = await load("src/engine/sports/ratings.ts");

const raw = JSON.parse(readFileSync(dataPath, "utf8"));
const games = Array.isArray(raw) ? raw : raw.games;
const source = `${raw.source ?? "unknown source"} — ${dataPath.replace(root + "/", "")}`;
if (!Array.isArray(games) || games.length === 0) {
  console.error(`No games in ${dataPath}`);
  process.exit(1);
}

let options = ratings.DEFAULT_RATING_OPTIONS;
const t0 = Date.now();
if (doTune) {
  const res = backtest.tune(games);
  options = res.best;
  const inf = (x) => (Number.isFinite(x) ? x : "∞");
  console.log(`## Grid search on weeks 4–8 (${res.margin.length} margin configs, ${Date.now() - t0} ms)\n`);
  console.log("| λ | half-life | cap | λ_H | Brier | log loss | MAE |\n|---:|---:|---:|---:|---:|---:|---:|");
  for (const r of res.margin.slice(0, 12))
    console.log(`| ${r.options.lambda} | ${inf(r.options.halfLifeWeeks)} | ${inf(r.options.cap)} | ${r.options.lambdaHfa} | ${r.brier.toFixed(4)} | ${r.logLoss.toFixed(4)} | ${r.mae.toFixed(2)} |`);
  console.log("\n| λ_total | total MAE |\n|---:|---:|");
  for (const r of res.total) console.log(`| ${r.options.lambdaTotal} | ${r.totalMae.toFixed(2)} |`);
  console.log("\n| totals dof + bias term | κ_margin | κ_total | margin log score | total log score | total ±1σ coverage |\n|---|---:|---:|---:|---:|---:|");
  for (const r of res.spread)
    console.log(`| ${r.options.totalBiasDof ? "yes" : "no"} | ${r.options.ratingVarScale} | ${r.options.totalVarScale} | ${r.logScore.toFixed(4)} | ${r.logScoreTotal.toFixed(4)} | ${(100 * r.coverageTotal).toFixed(1)}% |`);
  console.log(`\nTotals σ: shrinkage-bias dof term ${options.totalBiasDof ? "adopted" : "NOT adopted"} (rule: adopt only if weeks 4–8 ±1σ total coverage ≥ ${100 * backtest.TOTAL_BIAS_DOF_MIN_COVERAGE}% at its best κ_T).`);
  const d = ratings.DEFAULT_RATING_OPTIONS;
  const same = ["lambda", "halfLifeWeeks", "cap", "lambdaHfa", "lambdaTotal", "ratingVarScale", "totalVarScale", "totalBiasDof"].every((k) => options[k] === d[k]);
  console.log(`\nWinner: ${report.optionsText(options)}.`);
  console.log(same ? "Matches the committed DEFAULT_RATING_OPTIONS.\n" : "DIFFERS from the committed DEFAULT_RATING_OPTIONS — update src/engine/sports/ratings.ts if intended.\n");
}

const rep = report.buildReport(games, source, options);
console.log(`## Walk-forward backtest (${Date.now() - t0} ms)\n`);
console.log(report.reportMarkdown(rep));

// JSON: Infinity → "Infinity" so the file round-trips
writeFileSync(outPath, JSON.stringify(rep, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v), 2) + "\n");
console.log(`\nWrote ${outPath.replace(root + "/", "")}`);
if (!rep.mcCheck.withinThreeSe) {
  console.error("Monte Carlo cross-check failed.");
  process.exit(1);
}
