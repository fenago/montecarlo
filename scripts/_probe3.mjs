import { runnerImport } from "vite";
import { readFileSync } from "node:fs";
const { module: rt } = await runnerImport("/home/user/montecarlo/src/engine/sports/ratings.ts", { root: "/home/user/montecarlo", configFile: false, logLevel: "silent" });
const { module: gm } = await runnerImport("/home/user/montecarlo/src/engine/sports/games.ts", { root: "/home/user/montecarlo", configFile: false, logLevel: "silent" });
const games = gm.cleanGames(JSON.parse(readFileSync("data/cfb/2025-games.json","utf8")).games).games;
const fbs = gm.fbsTeamIds(games); const ti = rt.buildIndex(fbs);
for (const [cap, lh, lam] of [[Infinity,1e-6,3],[Infinity,1e-6,1],[28,1e-6,3],[Infinity,10,3],[Infinity,1e-6,10]]) {
  const o = { ...rt.DEFAULT_RATING_OPTIONS, cap, lambdaHfa: lh, lambda: lam };
  const c = rt.fitCore(games, Date.parse("2026-02-01"), ti, o);
  const fbsOnly = games.filter(g=>fbs.has(g.homeId)&&fbs.has(g.awayId));
  const c2 = rt.fitCore(fbsOnly, Date.parse("2026-02-01"), ti, o);
  console.log({cap,lh,lam, hfa:(c.hfaRaw*c.slope).toFixed(2), slope:c.slope.toFixed(2), fcs:(c.ratingsRaw[ti.fcs]*c.slope).toFixed(1), sP:c.sPointsMargin.toFixed(2), hfaFbsOnly:c2.hfaRaw.toFixed(2)});
}
const nn = games.filter(g=>!g.neutral && fbs.has(g.homeId)&&fbs.has(g.awayId)); console.log("FBSvFBS home non-neutral mean margin", (nn.reduce((s,g)=>s+g.homeScore-g.awayScore,0)/nn.length).toFixed(2), nn.length);
