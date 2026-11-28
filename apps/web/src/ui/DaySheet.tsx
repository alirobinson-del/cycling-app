import { type AltGroup, type Alternative, alternativesFor, buildSession, describeWorkout, LIBRARY_BY_ID, sessionLevel, summarise } from "@coach/core";
import { useCallback, useMemo, useState } from "react";
import { cue } from "../cue";
import { type App, dayLabel, sessionName } from "../state";
import { MinutesStepper, Segmented, Sheet } from "./Sheet";
import { Wave } from "./Wave";

const GROUPS: { value: AltGroup; label: string }[] = [
  { value: "similar", label: "Similar" },
  { value: "easier", label: "Easier" },
  { value: "harder", label: "Harder" },
];

const weekday = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;

/** One day: how long you can ride, and which ride. Opened from Today and from Plan. */
export function DaySheet({ app, date, onClose, onDone, start = "ride" }: { app: App; date: string; onClose: () => void; onDone?: (msg: string) => void; start?: "ride" | "time" }) {
  const { settings, derived } = app;
  const usual = settings.week[weekday(date)] ?? 0;
  const current = settings.dayMinutes[date] ?? usual;
  const [minutes, setMinutes] = useState(current);
  const [tab, setTab] = useState<"ride" | "time">(start);
  const [group, setGroup] = useState<AltGroup>("similar");
  const [picked, setPicked] = useState<Alternative | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = useCallback(() => onClose(), [onClose]);

  const s = derived.horizon.find((d) => d.date === date)?.sessions[0];
  const w = s ? buildSession(s.libraryId, s.params) : undefined;
  const desc = w ? describeWorkout(w, settings.ftp) : undefined;
  const ev = settings.events.find((e) => e.date === date);
  const alts = useMemo(() => alternativesFor(date, derived.horizon.flatMap((d) => d.sessions), derived.ctx, settings.ftp), [date, derived, settings.ftp]);
  const list = alts[group];

  const saveTime = () => {
    cue("confirm");
    app.update((x) => {
      const dayMinutes = { ...x.dayMinutes };
      if (minutes === usual) delete dayMinutes[date];
      else dayMinutes[date] = minutes;
      return { ...x, dayMinutes };
    });
    onDone?.(`${dayLabel(date, derived.today)}: ${minutes === 0 ? "no riding" : `${minutes} min`}. Re-planning the week around it${derived.fromServer ? "; your Bolt updates in a couple of minutes" : ""}.`);
    onClose();
  };
  const swap = async () => {
    if (!picked) return;
    setBusy(true);
    const { error: err, note } = await app.trySwap(date, picked.libraryId, picked.params);
    setBusy(false);
    if (err) {
      setError(err);
      cue("tick");
      return;
    }
    cue("confirm");
    onDone?.(`${picked.libraryId ? `Swapped to ${picked.name}.` : "Made it a rest day."}${note ? ` ${note}` : ""}`);
    onClose();
  };

  const footer =
    tab === "time" ? (
      <button className="btn primary block press" disabled={minutes === current} onClick={saveTime}>{minutes === current ? "No change" : "Update plan"}</button>
    ) : (
      <button className="btn primary block press" disabled={!picked || busy} onClick={swap}>{busy ? (derived.fromServer ? "Swapping and rebalancing your week…" : "Swapping…") : picked ? (picked.libraryId ? `Swap to ${picked.name}` : "Make it a rest day") : "Pick a ride"}</button>
    );

  return (
    <Sheet title={ev ? ev.name : sessionName(s)} subtitle={dayLabel(date, derived.today)} onClose={close} footer={ev ? undefined : footer}>
      {w && desc && (
        <div className="inset" style={{ gap: 8 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="small">{desc.headline}</span>
            <span className="mono small" style={{ color: "var(--text)", flexShrink: 0 }}>{Math.round(summarise(w).minutes)}m</span>
          </div>
          <Wave workout={w} height={34} animate={false} />
          {(s as { reason?: string }).reason && <span className="small" style={{ color: "var(--text-2)" }}>{(s as { reason?: string }).reason}</span>}
        </div>
      )}
      {ev ? (
        <span className="small" style={{ fontSize: 14 }}>An event day. Change or remove it under Plan, then Events.</span>
      ) : (
        <>
          <Segmented label="What to change" value={tab} onChange={(v) => { cue("tick"); setTab(v); setError(null); }} options={[{ value: "ride", label: "Change ride" }, { value: "time", label: "Time available" }]} />
          {tab === "time" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <MinutesStepper label="Time available" value={minutes} onChange={(m) => { cue("tick"); setMinutes(m); }} />
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="small">Usually {usual} min on {["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"][weekday(date)]}</span>
                {minutes !== usual && <button className="link-btn" onClick={() => { cue("tick"); setMinutes(usual); }}>Use usual</button>}
              </div>
              <span className="small">Just this day. The rest of the week is re-planned around it, keeping your key sessions where they still fit.</span>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <Segmented label="Kind of alternative" value={group} onChange={(g) => { cue("tick"); setGroup(g); setPicked(null); setError(null); }} options={GROUPS.map((g) => ({ ...g, count: alts[g.value].length }))} />
              {list.length === 0 ? (
                <span className="small">Nothing here fits {current} min and your training rules. Try Time available.</span>
              ) : (
                <div className="option-list" role="radiogroup" aria-label="Rides">
                  {list.map((a) => {
                    const on = picked?.name === a.name && JSON.stringify(picked.params) === JSON.stringify(a.params);
                    const e = a.libraryId ? LIBRARY_BY_ID[a.libraryId] : undefined;
                    return (
                      <button key={`${a.name}-${JSON.stringify(a.params)}`} role="radio" aria-checked={on} className="option press" onClick={() => { cue("tick"); setPicked(on ? null : a); setError(null); }}>
                        <span className="radio" aria-hidden="true" />
                        <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                          <span className="row" style={{ gap: 6 }}>
                            <span style={{ fontWeight: 600 }}>{a.name}</span>
                            {e?.isKey && <span className="tag" style={{ fontSize: 10, padding: "1px 5px" }}>Key</span>}
                          </span>
                          <span className="small">{a.headline}</span>
                        </span>
                        <span className="mono small" style={{ color: "var(--text)", textAlign: "right", flexShrink: 0 }}>{a.minutes}m<br /><span style={{ color: "var(--muted)" }}>{(() => { const lv = a.libraryId && a.isKey ? sessionLevel(a.libraryId, a.params) : null; return lv ? `Lv ${lv.level.toFixed(1)}` : `TSS ${a.tss}`; })()}</span></span>
                      </button>
                    );
                  })}
                </div>
              )}
              {error && <span className="warn-text" role="alert">{error}</span>}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
