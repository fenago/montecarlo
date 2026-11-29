import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { LIVE_SOURCES, SAMPLES } from "../data/samples";
import type { CellValue, ColumnProfile, Dataset } from "../engine/types";
import { Button, Icon, Note } from "./components";
import { fullNumber } from "./format";

const NUMERIC = new Set(["number", "currency", "percent", "probability"]);
const TYPE_LABEL: Record<string, string> = { number: "number", currency: "currency", percent: "percent", probability: "0–1", date: "date", category: "category", text: "text", id: "ID" };

export function typeBreakdown(profiles: ColumnProfile[]): string {
  const counts = new Map<string, number>();
  for (const p of profiles) counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
  const order = ["number", "currency", "percent", "probability", "date", "category", "text", "id"];
  return order
    .filter((t) => counts.has(t))
    .map((t) => `${counts.get(t)} ${NUMERIC.has(t) && t === "number" ? "numeric" : TYPE_LABEL[t]}`)
    .join(", ");
}

function cell(v: CellValue, p: ColumnProfile | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "number") {
    if (p?.type === "currency") return `$${fullNumber(v, 2)}`;
    if (p?.type === "percent") return `${fullNumber(v, 1)}%`;
    return fullNumber(v, 4);
  }
  return String(v);
}

interface Props {
  dataset: Dataset | null;
  profiles: ColumnProfile[];
  loading: string | null;
  error: string | null;
  sampleId: string | null;
  matchupActive: boolean;
  onFile: (f: File) => void;
  onSample: (id: string) => void;
  onMatchup: () => void;
  headingId: string;
  /** Health line, columns, notes and preparation: rendered between the file card and the preview. */
  children?: ReactNode;
  /** Rows to preview instead of the upload's (the working copy after cleaning fixes). */
  previewRows?: Record<string, CellValue>[];
}

export function DataPanel(p: Props) {
  const [drag, setDrag] = useState(false);
  const [all, setAll] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ds = p.dataset;
  const source = p.previewRows ?? ds?.rows ?? [];
  const rows = ds ? (all ? source.slice(0, 500) : source.slice(0, 6)) : [];
  const byName = new Map(p.profiles.map((c) => [c.name, c]));

  return (
    <section className="panel" aria-labelledby={p.headingId}>
      <div className="panel__head">
        <h2 className="panel__title" id={p.headingId} tabIndex={-1}>
          Your data
        </h2>
        <p className="panel__subtitle">CSV, Excel or JSON. One row per item or per period, with a header row. Everything stays in your browser.</p>
      </div>

      {ds ? (
        <div className="file-card">
          <span className="file-card__icon">
            <Icon name="check" />
          </span>
          <div className="file-card__body">
            <span className="file-card__name">{ds.name}</span>
            <span className="file-card__meta">
              {fullNumber(ds.rows.length, 0)} rows · {ds.columns.length} columns · {typeBreakdown(p.profiles)}
            </span>
          </div>
          <Button variant="quiet" size="sm" onClick={() => input.current?.click()}>
            Replace
          </Button>
        </div>
      ) : (
        <label
          className={`dropzone${drag ? " dropzone--active" : ""}`}
          data-active={drag}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            const f = e.dataTransfer.files[0];
            if (f) p.onFile(f);
          }}
        >
          <span className="dropzone__icon">
            <Icon name="upload" />
          </span>
          <span className="dropzone__title">{p.loading ? p.loading : "Drop a file here, or choose one"}</span>
          <span className="dropzone__hint">CSV, Excel or JSON. Everything stays in your browser.</span>
        </label>
      )}
      <input
        ref={input}
        className="visually-hidden"
        id="file-input"
        type="file"
        accept=".csv,.tsv,.txt,.json,.xlsx,.xls"
        aria-label="Choose a file"
        tabIndex={ds ? -1 : 0}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) p.onFile(f);
          e.target.value = "";
        }}
      />
      {!ds && (
        <div>
          <Button variant="secondary" onClick={() => input.current?.click()}>
            Choose a file
          </Button>
        </div>
      )}

      {p.loading && ds && (
        <p className="text-secondary" role="status">
          <span className="spinner" aria-hidden="true" /> {p.loading}
        </p>
      )}
      {p.error && (
        <div className="note note--error" role="alert">
          <Icon name="alert" />
          <div className="note__body">
            <span className="note__text">{p.error}</span>
          </div>
        </div>
      )}

      <div className="chips" role="group" aria-label="Sample datasets">
        <span className="chips__label">Or try a sample:</span>
        {SAMPLES.map((s) => (
          <button key={s.id} type="button" className={`chip${p.sampleId === s.id ? " chip--active" : ""}`} aria-pressed={p.sampleId === s.id} title={s.description} onClick={() => p.onSample(s.id)}>
            {s.name}
          </button>
        ))}
        {LIVE_SOURCES.map((s) => (
          <button key={s.id} type="button" className={`chip${p.matchupActive ? " chip--active" : ""}`} aria-pressed={p.matchupActive} title={s.description} onClick={p.onMatchup}>
            {s.name}
          </button>
        ))}
      </div>

      {ds && ds.warnings.length > 0 && (
        <Note tone="warning" title="A few things to know about this file">
          {ds.warnings.join(" ")}
        </Note>
      )}

      {ds && p.children}

      {ds && (
        <>
          <div className="table-wrap" role="region" aria-label="Data preview" tabIndex={0} style={{ "--table-max-h": "360px" } as React.CSSProperties}>
            <table className="table">
              <thead>
                <tr>
                  {ds.columns.map((c) => {
                    const pr = byName.get(c);
                    return (
                      <th key={c} scope="col" className={pr && NUMERIC.has(pr.type) ? "table__num" : undefined}>
                        {c} <span className="table__type">{pr ? TYPE_LABEL[pr.type] : ""}</span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    {ds.columns.map((c) => (
                      <td key={c} className={byName.get(c) && NUMERIC.has(byName.get(c)!.type) ? "table__num" : undefined}>
                        {cell(r[c], byName.get(c))}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {source.length > 6 && (
            <div>
              <Button variant="quiet" size="sm" onClick={() => setAll(!all)}>
                {all ? "Show fewer rows" : `Show all ${fullNumber(source.length, 0)} rows`}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
