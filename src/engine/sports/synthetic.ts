/**
 * Seeded synthetic league for tests: known offence/defence ratings and HFA, scores generated from
 *   pts_home = μ + o_h − d_a + HFA/2 + e₁,  pts_away = μ + o_a − d_h − HFA/2 + e₂,  e ~ N(0, σ/√2)
 * so the margin has residual SD σ and true margin rating r = o + d. Ties are broken by a 3-point "overtime".
 */
import { createRng } from "../rng";
import type { SeasonGame } from "./types";

export interface SyntheticLeague {
  games: SeasonGame[];
  rating: Map<string, number>; // r = o + d
  scoring: Map<string, number>; // t = o − d
  hfa: number;
  sigma: number;
  mu: number;
}

export function syntheticLeague(opts: {
  teams?: number;
  rounds?: number;
  sigma?: number;
  hfa?: number;
  mu?: number;
  ratingSd?: number;
  neutralShare?: number;
  seed?: number;
  start?: string;
} = {}): SyntheticLeague {
  const nTeams = opts.teams ?? 40;
  const rounds = opts.rounds ?? 12;
  const sigma = opts.sigma ?? 15;
  const hfa = opts.hfa ?? 3;
  const mu = opts.mu ?? 28;
  const sd = (opts.ratingSd ?? 14) / Math.SQRT2;
  const rng = createRng(opts.seed ?? 7);
  const ids = Array.from({ length: nTeams }, (_, i) => String(1000 + i));
  const off = new Map(ids.map((id) => [id, sd * rng.normal()]));
  const def = new Map(ids.map((id) => [id, sd * rng.normal()]));
  // centre so the league mean rating is 0
  const mo = [...off.values()].reduce((a, b) => a + b, 0) / nTeams;
  const md = [...def.values()].reduce((a, b) => a + b, 0) / nTeams;
  for (const id of ids) {
    off.set(id, off.get(id)! - mo);
    def.set(id, def.get(id)! - md);
  }
  const t0 = Date.parse(opts.start ?? "2025-08-30T19:00:00Z");
  const games: SeasonGame[] = [];
  const e = sigma / Math.SQRT2;
  let gid = 1;
  for (let w = 0; w < rounds; w++) {
    const order = [...ids];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (let k = 0; k + 1 < order.length; k += 2) {
      const h = order[k];
      const a = order[k + 1];
      const neutral = rng.next() < (opts.neutralShare ?? 0.1);
      const s = neutral ? 0 : 1;
      let hs = Math.max(0, Math.round(mu + off.get(h)! - def.get(a)! + (hfa / 2) * s + e * rng.normal()));
      let as = Math.max(0, Math.round(mu + off.get(a)! - def.get(h)! - (hfa / 2) * s + e * rng.normal()));
      if (hs === as) rng.next() < 0.5 ? (hs += 3) : (as += 3);
      games.push({
        id: String(gid++),
        season: 2025,
        seasonType: 2,
        week: w + 1,
        date: new Date(t0 + w * 7 * 86400000 + k * 60000).toISOString(),
        neutral,
        homeId: h,
        home: `Team ${h}`,
        homeScore: hs,
        awayId: a,
        away: `Team ${a}`,
        awayScore: as,
        homeConf: "1",
        awayConf: "1",
      });
    }
  }
  return {
    games,
    rating: new Map(ids.map((id) => [id, off.get(id)! + def.get(id)!])),
    scoring: new Map(ids.map((id) => [id, off.get(id)! - def.get(id)!])),
    hfa,
    sigma,
    mu,
  };
}
