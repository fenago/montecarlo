import type { Dataset } from "../engine/types";
import { BACKTEST_DETAILS, orientContext, readCfbMeta } from "../engine/sports/specs";
import { CFB_CONTEXT_MORE } from "../engine/sports/predict";
import { Note } from "./components";

const ratingText = (v: number) => `${Math.abs(v).toFixed(1)} points ${v < 0 ? "worse" : "better"} than an average team`;
const niceDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

/**
 * Where a college-football answer comes from: the data source and its date, fallback warnings, and how the two teams
 * rate (rank among FBS teams, points better than average, how many games the rating rests on).
 */
export function CfbContext({ dataset, aName, headingId }: { dataset: Dataset; aName: string; headingId: string }) {
  const meta = readCfbMeta(dataset);
  const notes = [...new Set([...(meta?.warnings ?? []), ...dataset.warnings])];
  if (!meta && notes.length === 0) return null;
  const ctx = meta ? orientContext(meta, aName).ctx : null;
  return (
    <div className="card card--glass stack stack--sm">
      <h3 className="card__title" id={headingId}>
        {meta ? "Where these ratings come from" : "About this data"}
      </h3>
      {meta && ctx && (
        <>
          <p className="card__text">
            {meta.source === "fixture" ? "Saved results" : "Live ESPN results"} as of {niceDate(meta.asOf)}, {meta.season} season. Ratings use {meta.gamesUsed} completed games involving FBS teams, adjusted for who each team played and where.
          </p>
          <dl className="facts" aria-labelledby={headingId}>
            {[ctx.a, ctx.b].map((t) => (
              <div className="fact" key={t.id}>
                <dt className="fact__label">{t.name}</dt>
                <dd className="fact__value">
                  #{t.rank} of {ctx.fbsTeams} FBS teams · {ratingText(t.rating)} (give or take {t.se.toFixed(1)}) · {t.games} game{t.games === 1 ? "" : "s"}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {meta && (
        <details className="disclosure">
          <summary className="disclosure__summary">More details</summary>
          <div className="disclosure__body stack stack--sm">
          <p className="card__text">{BACKTEST_DETAILS}</p>
          <p className="card__text">{CFB_CONTEXT_MORE}</p>
          </div>
        </details>
      )}
      {notes.map((n) => (
        <Note key={n} tone="warning">
          {n}
        </Note>
      ))}
    </div>
  );
}
