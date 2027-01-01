import { addDays, buildSession, describeWorkout, type Fit, fitDay, INDOOR_DEFAULT_MIN, LIBRARY_BY_ID, type MenuItem, OUTDOOR_ONLY, rideMenu, sameParams, sessionTitle, summarise, weekStart } from "@coach/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { rideOptions, type RideMenu } from "../coachApi";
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
  const startIndoor = (settings.indoorDays ?? []).includes(date);
  const [indoor, setIndoor] = useState(startIndoor);
  // Moving indoors trims a long day to a trainer-length ride, once, until the rider sets a time.
  const [timeTouched, setTimeTouched] = useState(false);
  const [trimmed, setTrimmed] = useState(false);
  const [effort, setEffort] = useState<-1 | 0 | 1>(0);
  // Use all my time: as planned until the rider changes the time, then on by default; the switch
  // overrides either way. (So opening the sheet never shows a change nobody made.)
  const startFill = Boolean(current?.params.extend_min);
  const [fillChoice, setFillChoice] = useState<boolean | null>(null);
  const [picked, setPicked] = useState<MenuItem | null>(null);
  // A rest day: the ride list is open straight away (there is nothing planned to fit).
  const [browse, setBrowse] = useState(!current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = useCallback(() => onClose(), [onClose]);
  const ev = settings.events.find((e) => e.date === date);

  const others = derived.horizon.flatMap((d) => d.sessions).filter((x) => x.date !== date);
  const ctx = useMemo(() => {
    const rest = (derived.ctx.indoorDays ?? []).filter((d) => d !== date);
    return { ...derived.ctx, availability: { ...derived.ctx.availability, [date]: minutes }, indoorDays: indoor ? [...rest, date] : rest };
  }, [derived.ctx, date, minutes, indoor]);
  const weekType = derived.skeleton.find((w) => w.start === weekStart(date))?.type ?? "base";
  const curKey = current ? Boolean(LIBRARY_BY_ID[current.libraryId]?.isKey) : false;
  const fill = fillChoice ?? (minutes === startMinutes ? startFill : true);
  // Indoors with a road-only ride planned (a long-ride format, rolling endurance): refit it.
  const roadOnly = indoor && current !== undefined && OUTDOOR_ONLY(current.libraryId);
  const untouched = minutes === startMinutes && effort === 0 && !picked && (!curKey || fill === startFill) && !roadOnly;
  // Nothing changed: show what's planned. Otherwise fit the day to the new time and effort.
  const fit: Fit = picked
    ? { libraryId: picked.libraryId, params: picked.params, minutes: picked.minutes, note: "Your choice. The rest of the week is rebalanced around it." }
    : untouched
      ? { libraryId: current?.libraryId ?? null, params: current?.params ?? {}, minutes: current ? Math.round(summarise(buildSession(current.libraryId, current.params)).minutes) : 0, note: "As planned." }
      : fitDay({ date, minutes, ...(current ? { current } : {}), others, ctx, levels: app.levels, weekType, effort, fill, indoor });
  const isKey = fit.libraryId ? Boolean(LIBRARY_BY_ID[fit.libraryId]?.isKey) : false;
  const w = fit.libraryId ? buildSession(fit.libraryId, fit.params) : null;
  const changed = fit.libraryId !== (current?.libraryId ?? null) || !sameParams(fit.params, current?.params) || minutes !== startMinutes || indoor !== startIndoor;
  const chooseWhere = (v: "out" | "in") => {
    cue("tick");
    const on = v === "in";
    setIndoor(on);
    setPicked(null);
    if (on && !timeTouched && minutes > INDOOR_DEFAULT_MIN) {
      setMinutes(INDOOR_DEFAULT_MIN);
      setTrimmed(true);
    }
    // Back outdoors: the time before this sheet trimmed it, or the usual time for a day that was
    // indoors (its trainer-length time came from moving it indoors).
    if (!on && !timeTouched) {
      setMinutes(startIndoor ? usual : startMinutes);
      setTrimmed(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await app.editDay(date, minutes === usual ? null : minutes, fit.libraryId, fit.params, indoor);
    setBusy(false);
    if (r.error) {
      setError(r.error);
      cue("tick");
      return;
    }
    cue("confirm");
    const soon = date <= addDays(derived.today, 1) && derived.fromServer ? ` ${app.words.sync} so the ${app.words.unit} gets the change.` : "";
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
            <button key={m} className="chip press" aria-pressed={minutes === m} onClick={() => { cue("tick"); setMinutes(m); setTimeTouched(true); setPicked(null); }}>{label(m)}</button>
          ))}
        </div>
        <MinutesStepper label="Time you have" value={minutes} onChange={(m) => { cue("tick"); setMinutes(m); setTimeTouched(true); setPicked(null); }} />
        <span className="small">Usually {usual} min on this day.{minutes !== usual && minutes !== 0 ? " Just this day changes." : ""}</span>
      </section>

      {minutes > 0 && (
        <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="section-title">Where you'll ride</span>
          <Segmented label="Where you'll ride" value={indoor ? "in" : "out"} onChange={chooseWhere} options={[{ value: "out", label: "Outdoors" }, { value: "in", label: "Indoors" }]} />
          {indoor && <span className="small">On the trainer in ERG: the workout goes to Intervals.icu as a virtual ride. Intervals stay as planned; long and rolling rides become steady endurance.{trimmed && !timeTouched ? ` Time set to ${INDOOR_DEFAULT_MIN} min, a full ride indoors; change it above.` : ""}</span>}
        </section>
      )}

      <section className="inset" style={{ gap: 8 }} aria-live="polite">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span style={{ fontWeight: 700, fontSize: 17 }}>{fit.libraryId ? sessionTitle(fit.libraryId, fit.params) : "Rest day"}</span>
          {w && <span className="mono small" style={{ color: "var(--text)" }}>{fit.minutes} min</span>}
        </div>
        {w && <Wave workout={w} height={34} animate={false} />}
        <span className="small">{w ? describeWorkout(w, settings.ftp).headline : current || !untouched ? "No ride. Recovery is training too." : "A rest day. To ride, pick one below, or change the time and a ride is fitted to it."}</span>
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
        Choose your ride
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {browse && <RidePicker app={app} date={date} minutes={minutes} indoor={indoor} weekType={weekType} picked={picked} onPick={(x) => { cue("tick"); setPicked(x); }} />}
      {error && <span className="warn-text" role="alert">{error}</span>}
    </Sheet>
  );
}

const GROUP_COLOURS: Record<string, string> = { recovery: "#9aa4b2", endurance: "#49c6f2", tempo: "#7bd88f", threshold: "#f5b841", vo2: "#f2665c", anaerobic: "#b48cf2" };
const same = (a: MenuItem | null, b: MenuItem) => a?.libraryId === b.libraryId && sameParams(a.params, b.params);

/** Every ride in the library for this day, grouped by what it trains and sized to your level and
 * the time you have. Rides that can't go on this day are greyed out with the reason. */
function RidePicker({ app, date, minutes, indoor, weekType, picked, onPick }: { app: App; date: string; minutes: number; indoor: boolean; weekType: Parameters<typeof rideMenu>[0]["weekType"]; picked: MenuItem | null; onPick: (x: MenuItem | null) => void }) {
  const { derived, settings } = app;
  const [menu, setMenu] = useState<RideMenu | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const [showBlocked, setShowBlocked] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(null);
    const rest = (derived.ctx.indoorDays ?? []).filter((d) => d !== date);
    const ctx = { ...derived.ctx, indoorDays: indoor ? [...rest, date] : rest };
    const local = () => rideMenu({ date, minutes, plan: derived.horizon.flatMap((d) => d.sessions), ctx, ftp: settings.ftp, levels: app.levels, weekType });
    if (!derived.fromServer) {
      setMenu(local());
      return;
    }
    // Wait for the time stepper to settle before asking the server.
    const t = setTimeout(() => {
      rideOptions(date, minutes, indoor)
        .then((r) => live && setMenu(r.groups))
        .catch((e: unknown) => live && (setFailed(e instanceof Error ? e.message : "Couldn't load the rides."), setMenu(local())));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [date, minutes, indoor, derived, settings.ftp, app.levels, weekType]);

  if (!menu) return <span className="small" aria-live="polite">Loading rides…</span>;
  const blockedCount = menu.reduce((t, g) => t + g.items.filter((i) => i.blocked).length, 0);
  const groups = menu.filter((g) => filter === "all" || g.id === filter).map((g) => ({ ...g, items: g.items.filter((i) => showBlocked || !i.blocked || i.current) })).filter((g) => g.items.length > 0);
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="menu-filter" role="group" aria-label="Ride type">
        <button className="chip press" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All</button>
        {menu.map((g) => (
          <button key={g.id} className="chip press" aria-pressed={filter === g.id} onClick={() => setFilter(filter === g.id ? "all" : g.id)}>
            <span className="dot" style={{ width: 8, height: 8, borderRadius: 4, background: GROUP_COLOURS[g.id] }} aria-hidden="true" />
            {g.label}
            <span className="seg-count">{g.items.filter((i) => !i.blocked).length}</span>
          </button>
        ))}
      </div>
      {failed && <span className="small">Showing rides worked out on this phone ({failed}).</span>}
      {groups.length === 0 && <span className="small">Nothing in this group fits {minutes} min on this day. Add time above, or show the unavailable rides to see why.</span>}
      <div className="option-list" role="radiogroup" aria-label="Rides">
        {groups.map((g) => (
          <div key={g.id} className="menu-group">
            <div className="menu-group-head">
              <span className="dot" style={{ background: GROUP_COLOURS[g.id] }} aria-hidden="true" />
              <span style={{ fontWeight: 700 }}>{g.label}</span>
              <span className="small">{g.blurb}</span>
            </div>
            {g.items.map((a) => {
              const on = same(picked, a);
              return (
                <button key={`${a.libraryId}-${JSON.stringify(a.params)}`} role="radio" aria-checked={on} aria-disabled={Boolean(a.blocked) || a.current} disabled={Boolean(a.blocked) || a.current} className="option press" onClick={() => onPick(on ? null : a)}>
                  <span className="radio" aria-hidden="true" />
                  <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ fontWeight: 600, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      {a.name}
                      {a.isKey && <span className="pill key">Key</span>}
                      {a.current && <span className="pill">Planned</span>}
                    </span>
                    <span className="small clamp">{a.blocked ?? a.headline}</span>
                  </span>
                  <span className="mono small" style={{ color: "var(--text)", flexShrink: 0, textAlign: "right" }}>
                    {a.minutes}m<br />
                    <span className="small">{a.tss} TSS</span>
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {blockedCount > 0 && (
        <button className="link-btn" style={{ alignSelf: "flex-start" }} onClick={() => setShowBlocked(!showBlocked)}>
          {showBlocked ? "Hide unavailable rides" : `Show ${blockedCount} unavailable ${blockedCount === 1 ? "ride" : "rides"} and why`}
        </button>
      )}
    </section>
  );
}
