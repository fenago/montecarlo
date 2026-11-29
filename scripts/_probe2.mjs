import { runnerImport } from "vite";
import { readFileSync } from "node:fs";
const { module: rt } = await runnerImport("/home/user/montecarlo/src/engine/sports/ratings.ts", { root: "/home/user/montecarlo", configFile: false, logLevel: "silent" });
const games = JSON.parse(readFileSync("data/cfb/2025-games.json","utf8")).games;
const o = { ...rt.DEFAULT_RATING_OPTIONS, ...JSON.parse(process.argv[2]||"{}") };
const { predictions } = rt.walkForward(games, o);
const by = new Map();
for (const p of predictions) { const a = by.get(p.round) ?? []; a.push(p); by.set(p.round, a); }
const rows=[];
for (const [k, ps] of by) {
  const m = (f) => ps.reduce((s,p)=>s+f(p),0)/ps.length;
  rows.push({ r:k, n:ps.length, rmseM: Math.sqrt(m(p=>(p.actualMargin-p.muMargin)**2)).toFixed(1), sdV: Math.sqrt(m(p=>p.vMargin)).toFixed(1), inS: m(p=>p.sigmaNoise).toFixed(1), meanResid: m(p=>p.actualMargin-p.muMargin).toFixed(1),
   rmseT: Math.sqrt(m(p=>(p.actualTotal-p.muTotal)**2)).toFixed(1), sdVT: Math.sqrt(m(p=>p.vTotal)).toFixed(1), inST: m(p=>p.sigmaNoiseTotal).toFixed(1), hfa: m(p=>p.hfa).toFixed(2), slope: m(p=>p.slope).toFixed(2) });
}
console.table(rows);
