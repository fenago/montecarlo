import { useEffect, useMemo, useState } from "react";
import { defaultSeason, fetchTeams } from "../data/sources/collegeFootball";
import type { CfbTeam } from "../data/sources/collegeFootball";
import { Button, Icon, Segmented } from "./components";
import type { Venue } from "./state";

export const LIVE_ERROR = "Live scores need the Netlify functions — run `netlify dev` or use the deployed site.";

interface Props {
  venue: Venue;
  onVenue: (v: Venue) => void;
  loading: boolean;
  onLoad: (a: CfbTeam, b: CfbTeam, season: number) => Promise<string | null>;
  onClose: () => void;
  headingId: string;
}

export function MatchupPanel({ venue, onVenue, loading, onLoad, onClose, headingId }: Props) {
  const [teams, setTeams] = useState<CfbTeam[] | null>(null);
  const [teamsError, setTeamsError] = useState(false);
  const base = defaultSeason();
  const seasons = [base, base - 1, base - 2];
  const [season, setSeason] = useState(base);
  const [aName, setAName] = useState("");
  const [bName, setBName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchTeams()
      .then((t) => {
        if (!alive) return;
        if (!Array.isArray(t) || t.length === 0) throw new Error("bad response");
        setTeams(t);
      })
      .catch(() => alive && setTeamsError(true));
    return () => {
      alive = false;
    };
  }, []);

  const find = (n: string) => teams?.find((t) => t.name.toLowerCase() === n.trim().toLowerCase());
  const a = useMemo(() => find(aName), [aName, teams]); // eslint-disable-line react-hooks/exhaustive-deps
  const b = useMemo(() => find(bName), [bName, teams]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    setError(null);
    if (!a || !b) return setError("Pick both teams from the list.");
    if (a.id === b.id) return setError("Pick two different teams.");
    const err = await onLoad(a, b, season);
    if (err) setError(err);
  };

  return (
    <section className="panel" aria-labelledby={headingId}>
      <div className="panel__head">
        <span className="eyebrow">Live data · ESPN</span>
        <h2 className="panel__title" id={headingId} tabIndex={-1}>
          College football matchup
        </h2>
        <p className="panel__subtitle">Pick two teams. We pull every completed game this season and simulate the matchup thousands of times.</p>
      </div>
      {teamsError && (
        <div className="note note--warning" role="alert">
          <Icon name="alert" />
          <div className="note__body">
            <span className="note__text">{LIVE_ERROR}</span>
          </div>
        </div>
      )}
      <div className="stack">
        <div className="field">
          <label className="field__label" htmlFor="cfb-season">
            Season
          </label>
          <select id="cfb-season" className="input input--select" value={season} onChange={(e) => setSeason(Number(e.target.value))}>
            {seasons.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div className="row row--start row--wrap">
          {[
            { id: "cfb-a", label: "Team A", v: aName, set: setAName, team: a },
            { id: "cfb-b", label: "Team B", v: bName, set: setBName, team: b },
          ].map((f) => (
            <div className="field" key={f.id} style={{ flex: "1 1 12rem" }}>
              <label className="field__label" htmlFor={f.id}>
                {f.label}
              </label>
              <div className="row row--sm">
                {f.team?.logo && <img className="team-logo" src={f.team.logo} alt="" />}
                <input
                  id={f.id}
                  className="input"
                  list="cfb-teams"
                  value={f.v}
                  onChange={(e) => f.set(e.target.value)}
                  placeholder="Start typing a team"
                  autoComplete="off"
                  disabled={!teams}
                />
              </div>
            </div>
          ))}
        </div>
        <datalist id="cfb-teams">
          {(teams ?? []).map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        <div className="field">
          <span className="field__label" id="cfb-venue">
            Where is the game?
          </span>
          <Segmented
            label="Where is the game?"
            value={venue}
            onChange={(v) => onVenue(v as Venue)}
            options={[
              { value: "a-home", label: "Team A at home" },
              { value: "neutral", label: "Neutral site" },
              { value: "b-home", label: "Team B at home" },
            ]}
          />
          <span className="field__hint">Sets the starting home-field edge (±2.5 points). You can fine-tune it later.</span>
        </div>
        {error && (
          <p className="field__error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="panel__footer">
        <span className="field__hint">Only scores are fetched. Nothing you upload is sent.</span>
        <Button variant="secondary" onClick={onClose}>
          Use a file instead
        </Button>
        <Button variant="primary" disabled={!teams || loading} onClick={submit}>
          {loading ? "Loading games…" : "Load games & propose model"}
        </Button>
      </div>
    </section>
  );
}
