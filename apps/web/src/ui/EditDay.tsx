import { addDays, type Alternative, alternativesFor, buildSession, describeWorkout, type Fit, fitDay, LIBRARY_BY_ID, sessionTitle, summarise, weekStart } from "@coach/core";
import { useCallback, useMemo, useState } from "react";
import { cue } from "../cue";
import { type App, dayLabel, sessionName } from "../state";
import { MinutesStepper, Segmented, Sheet } from "./Sheet";
import { Wave } from "./Wave";

const QUICK = [0, 45, 60, 90, 120, 180, 240];
const weekday = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
const label = (m: number) => (m === 0 ? "Rest" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}` : ""}`);

/** Edit day (JOIN-style): say how much time you have and the app fits the workout to it, at
 * your level, keeping the day's purpose. Optionally pick a different workout, or make it
 * easier or harder. Saving rebalances the rest of the week. */
export function EditDay({ app, date, onClose, onDone }: { app: App; date: string; onClose: () => void; onDone: (msg: string) => void }) {
  const { settings, derived } = app;
  const usual = settings.week[weekday(date)] ?? 0;
  const current = derived.horizon.find((d) => d.date === date)?.sessions[0];
  const startMinutes = settings.dayMinutes[date] ?? usual;
  const [minutes, setMinutes] = useState(startMinutes);
  const [effort, setEffort] = useState<-1 | 0 | 1>(0);
  // Use all my time: as planned until the rider changes the time, then on by default; the switch
  // overrides either way. (So opening the sheet never shows a change nobody made.)
  const startFill = Boolean(current?.params.extend_min);
  const [fillChoice, setFillChoice] = useState<boolean | null>(null);
  const [picked, setPicked] = useState<Alternative | null>(null);
  const [browse, setBrowse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = useCallback(() => onClose(), [onClose]);
  const ev = settings.events.find((e) => e.date === date);

  const others = derived.horizon.flatMap((d) => d.sessions).filter((x) => x.date !== date);
  const ctx = useMemo(() => ({ ...derived.ctx, availability: { ...derived.ctx.availability, [date]: minutes } }), [derived.ctx, date, minutes]);
  const weekType = derived.skeleton.find((w) => w.start === weekStart(date))?.type ?? "base";
  const curKey = current ? Boolean(LIBRARY_BY_ID[current.libraryId]?.isKey) : false;
  const fill = fillChoice ?? (minutes === startMinutes ? startFill : true);
  const untouched = minutes === startMinutes && effort === 0 && !picked && (!curKey || fill === startFill);
  // Nothing changed: show what's planned. Otherwise fit the day to the new time and effort.
  const fit: Fit = picked
    ? { libraryId: picked.libraryId, params: picked.params, minutes: picked.minutes, note: "Your choice." }
    : untouched
      ? { libraryId: current?.libraryId ?? null, params: current?.params ?? {}, minutes: current ? Math.round(summarise(buildSession(current.libraryId, current.params)).minutes) : 0, note: "As planned." }
      : fitDay({ date, minutes, ...(current ? { current } : {}), others, ctx, levels: app.levels, weekType, effort, fill });
  const isKey = fit.libraryId ? Boolean(LIBRARY_BY_ID[fit.libraryId]?.isKey) : false;
  const w = fit.libraryId ? buildSession(fit.libraryId, fit.params) : null;
  const alts = useMemo(() => (browse ? alternativesFor(date, [...others, ...(current ? [current] : [])], ctx, settings.ftp) : null), [browse, date, others, current, ctx, settings.ftp]);
  const changed = fit.libraryId !== (current?.libraryId ?? null) || JSON.stringify(fit.params) !== JSON.stringify(current?.params ?? {}) || minutes !== startMinutes;

  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await app.editDay(date, minutes === usual ? null : minutes, fit.libraryId, fit.params);
    setBusy(false);
    if (r.error) {
      setError(r.error);
      cue("tick");
      return;
    }
    cue("confirm");
    const soon = date <= addDays(derived.today, 1) && derived.fromServer ? " Open the Wahoo app and sync so the Bolt gets the change." : "";
    onDone(`${dayLabel(date, derived.today)}: ${fit.libraryId ? sessionTitle(fit.libraryId, fit.params) : "rest"}.${r.note ? ` ${r.note}` : ""}${soon}`);
    onClose();
  };

  if (ev) {
    return (
      <Sheet title={ev.name} subtitle={dayLabel(date, derived.today)} onClose={close}>
        <span className="small" style={{ fontSize: 14 }}>An event day. Change or remove it in Plan setup.</span>
      </Sheet>
    );
  }

  return (
    <Sheet
      title={dayLabel(date, derived.today)}
      subtitle={`Planned: ${sessionName(current)}`}
      onClose={close}
      footer={<button className="btn primary block press" disabled={!changed || busy} onClick={save}>{busy ? "Saving and rebalancing your week…" : changed ? "Save" : "No changes"}</button>}
    >
      <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span className="section-title">Time you have</span>
        <div className="quick-times" role="group" aria-label="Quick times">
          {QUICK.map((m) => (
            <button key={m} className="chip press" aria-pressed={minutes === m} onClick={() => { cue("tick"); setMinutes(m); setPicked(null); }}>{label(m)}</button>
          ))}
        </div>
        <MinutesStepper label="Time you have" value={minutes} onChange={(m) => { cue("tick"); setMinutes(m); setPicked(null); }} />
        <span className="small">Usually {usual} min on this day.{minutes !== usual && minutes !== 0 ? " Just this day changes." : ""}</span>
      </section>

      <section className="inset" style={{ gap: 8 }} aria-live="polite">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span style={{ fontWeight: 700, fontSize: 17 }}>{fit.libraryId ? sessionTitle(fit.libraryId, fit.params) : "Rest day"}</span>
          {w && <span className="mono small" style={{ color: "var(--text)" }}>{fit.minutes} min</span>}
        </div>
        {w && <Wave workout={w} height={34} animate={false} />}
        <span className="small">{w ? describeWorkout(w, settings.ftp).headline : "No ride. Recovery is training too."}</span>
        {!untouched && <span className="small" style={{ color: "var(--info)" }}>{fit.note}</span>}
      </section>

      {curKey && isKey && !picked && minutes >= 60 && (
        <label className="row" style={{ justifyContent: "space-between", gap: 12, cursor: "pointer" }}>
          <span style={{ flex: 1 }}>
            <span style={{ display: "block", fontWeight: 600 }}>Use all my time</span>
            <span className="small">Spare time after the intervals becomes easy endurance. The intervals don't change.</span>
          </span>
          <button className="chip press" aria-pressed={fill} onClick={(e) => { e.preventDefault(); cue("tick"); setFillChoice(!fill); }}>{fill ? "On" : "Off"}</button>
        </label>
      )}
      {isKey && !picked && (
        <Segmented label="Effort" value={String(effort) as "-1" | "0" | "1"} onChange={(v) => { cue("tick"); setEffort(Number(v) as -1 | 0 | 1); }} options={[{ value: "-1", label: "Easier" }, { value: "0", label: "As planned" }, { value: "1", label: "Harder" }]} />
      )}

      <button className="expand-btn" aria-expanded={browse} onClick={() => { cue("tick"); setBrowse(!browse); }}>
        Choose a different workout
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {browse && alts && (
        <div className="option-list" role="radiogroup" aria-label="Other workouts">
          {(["similar", "easier", "harder"] as const).flatMap((g) => alts[g].map((a) => ({ ...a, g }))).map((a) => {
            const on = picked?.name === a.name && JSON.stringify(picked.params) === JSON.stringify(a.params);
            return (
              <button key={`${a.g}-${a.name}-${JSON.stringify(a.params)}`} role="radio" aria-checked={on} className="option press" onClick={() => { cue("tick"); setPicked(on ? null : a); }}>
                <span className="radio" aria-hidden="true" />
                <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                  <span style={{ fontWeight: 600 }}>{a.name}</span>
                  <span className="small">{a.headline}</span>
                </span>
                <span className="mono small" style={{ color: "var(--text)", flexShrink: 0 }}>{a.minutes ? `${a.minutes}m` : ""}</span>
              </button>
            );
          })}
        </div>
      )}
      {error && <span className="warn-text" role="alert">{error}</span>}
    </Sheet>
  );
}
