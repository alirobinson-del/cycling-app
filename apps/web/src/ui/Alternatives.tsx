import { type AltGroup, type Alternative, alternativesFor, buildSession } from "@coach/core";
import { useMemo, useState } from "react";
import { cue } from "../cue";
import type { App } from "../state";
import { Wave } from "./Wave";

const LABEL: Record<AltGroup, string> = { similar: "Similar load", easier: "Easier", harder: "Dial it up" };

/** Swipeable alternatives for one day. Every card fits the day and keeps the plan within the rules. */
export function Alternatives({ app, date, onDone }: { app: App; date: string; onDone?: (msg: string) => void }) {
  const [group, setGroup] = useState<AltGroup>("similar");
  const [picked, setPicked] = useState<Alternative | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alts = useMemo(
    () => alternativesFor(date, app.derived.horizon.flatMap((d) => d.sessions), app.derived.ctx, app.settings.ftp),
    [date, app.derived, app.settings.ftp],
  );
  const list = alts[group];

  const confirm = async () => {
    if (!picked) return;
    setBusy(true);
    const err = await app.trySwap(date, picked.libraryId, picked.params);
    setBusy(false);
    if (err) {
      setError(err);
      cue("tick");
      return;
    }
    cue("confirm");
    setPicked(null);
    onDone?.(picked.libraryId ? `Swapped to ${picked.name}.${app.derived.fromServer ? " It syncs to your Bolt overnight." : ""}` : "Made it a rest day.");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }} onClick={(e) => e.stopPropagation()}>
      <div role="tablist" aria-label="Kind of alternative" className="row" style={{ gap: 6 }}>
        {(Object.keys(LABEL) as AltGroup[]).map((g) => (
          <button key={g} role="tab" aria-selected={group === g} className="chip press" aria-pressed={group === g} style={{ minHeight: 40, padding: "0 12px" }} onClick={() => { cue("tick"); setGroup(g); setPicked(null); setError(null); }}>
            {LABEL[g]} <span className="small" style={{ marginLeft: 4, color: "inherit", opacity: 0.7 }}>{alts[g].length}</span>
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <span className="small">Nothing in this group fits today's time and your training rules.</span>
      ) : (
        <div className="carousel" role="list">
          {list.map((a) => {
            const on = picked?.name === a.name && JSON.stringify(picked.params) === JSON.stringify(a.params);
            return (
              <button key={`${a.name}-${JSON.stringify(a.params)}`} role="listitem" className="alt-card press" aria-pressed={on} onClick={() => { cue("tick"); setPicked(on ? null : a); setError(null); }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span style={{ fontWeight: 700 }}>{a.name}</span>
                  {a.isKey && <span className="tag" style={{ fontSize: 11, padding: "2px 6px" }}>Key</span>}
                </div>
                {a.libraryId ? <Wave workout={buildSession(a.libraryId, a.params)} height={30} animate={false} /> : <div style={{ height: 30 }} />}
                <span className="small" style={{ fontSize: 13, lineHeight: 1.4 }}>{a.headline}</span>
                <span className="mono small" style={{ marginTop: "auto", color: "var(--text)" }}>{a.minutes} min · TSS {a.tss}</span>
              </button>
            );
          })}
        </div>
      )}
      {picked && (
        <button className="btn primary press arrive" disabled={busy} onClick={confirm}>
          {busy ? "Swapping…" : picked.libraryId ? `Swap to ${picked.name}` : "Make it a rest day"}
        </button>
      )}
      {error && <span className="warn-text" role="alert">{error}</span>}
    </div>
  );
}
