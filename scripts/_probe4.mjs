import { runnerImport } from "vite";
import { readFileSync } from "node:fs";
const { module: bt } = await runnerImport("/home/user/montecarlo/src/engine/sports/backtest.ts", { root: "/home/user/montecarlo", configFile: false, logLevel: "silent" });
const games = JSON.parse(readFileSync("data/cfb/2025-games.json","utf8")).games;
const t0=Date.now();
const res = bt.tune(games);
console.log("ms",Date.now()-t0, JSON.stringify(res.best));
const f=(r)=>({lam:r.options.lambda,H:r.options.halfLifeWeeks,cap:r.options.cap,lH:r.options.lambdaHfa,lT:r.options.lambdaTotal,k:r.options.ratingVarScale,kT:r.options.totalVarScale,brier:r.brier.toFixed(4),mae:r.mae.toFixed(2),tmae:r.totalMae.toFixed(2),ls:r.logScore.toFixed(4),lsT:r.logScoreTotal.toFixed(4)});
console.table(res.margin.slice(0,8).map(f)); console.table(res.total.map(f)); console.table(res.spread.map(f));
