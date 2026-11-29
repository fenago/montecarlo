import { runnerImport } from "vite";
import { readFileSync } from "node:fs";
const { module: bt } = await runnerImport("/home/user/montecarlo/src/engine/sports/backtest.ts", { root: "/home/user/montecarlo", configFile: false, logLevel: "silent" });
const games = JSON.parse(readFileSync("data/cfb/2025-games.json","utf8")).games;
let t0=Date.now();
const rows = bt.runBacktest(games);
console.log("ms", Date.now()-t0, rows.length);
for (const seg of ["burnin","tune","test"]) {
  const r = rows.filter(x=>bt.segmentOf(x)===seg);
  console.log(seg); console.table(bt.scoreModels(r).map(s=>({m:s.model,n:s.n,brier:s.brier.toFixed(4),ll:s.logLoss.toFixed(4),acc:s.accuracy.toFixed(3),mae:s.mae.toFixed(2),rmse:s.rmse.toFixed(2),ece:s.ece.toFixed(3),tmae:s.totalMae.toFixed(2)})));
  console.log(bt.distributionCheck(r,"margin"), bt.distributionCheck(r,"total"));
}
