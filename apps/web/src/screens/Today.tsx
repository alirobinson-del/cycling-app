import { addDays, buildSession, describeWorkout, LIBRARY_BY_ID, planRole, PURPOSE, range, sessionLevel, summarise, SYSTEM_NAMES, weekStart, ZONES } from "@coach/core";
import { useEffect, useState } from "react";
import { loadRides, type RideRow, saveRpe } from "../remote";
import { decideFtp, type FtpSuggestion, pendingFtp } from "../coachApi";
import { cue } from "../cue";
import { type App, dayLabel, sessionName } from "../state";
import { IconBolt, IconCoach, IconSound } from "../ui/Icons";
import { DaySheet } from "../ui/DaySheet";
import { Sheet } from "../ui/Sheet";
import { Wave } from "../ui/Wave";

const WEEK_TYPE: Record<string, string> = { base: "base phase", build: "build phase", specialty: "race-specific phase", recovery: "easier week", taper: "taper", race: "race week" };
const DOT: Record<string, string> = { endurance: "var(--z2)", recovery: "var(--z1)", tempo: "var(--z3)", threshold: "var(--z4)", race_pace: "var(--z4)", vo2: "var(--z5)", anaerobic: "var(--z5)", sprint: "var(--z5)", test: "var(--z4)" };

const fmtMin = (m: number) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, "0")}`;

export function Today({ app, go }: { app: App; go: (tab: string) => void }) {
  const { derived, settings, update } = app;
  const { today, skeleton, currentWeek, horizon } = derived;
  const [msg, setMsg] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ date: string; start: "ride" | "time" } | null>(null);
  const [rpeOpen, setRpeOpen] = useState(false);
  const [last, setLast] = useState<RideRow | null>(null);
  const [ftpSug, setFtpSug] = useState<FtpSuggestion | null>(null);
  const [ftpMsg, setFtpMsg] = useState<string | null>(null);
  useEffect(() => {
    if (app.auth !== "signed_in") return;
    void loadRides(1).then((r) => setLast(r[0] ?? null));
    void pendingFtp().then(setFtpSug);
  }, [app.auth]);
  const answerFtp = async (accept: boolean) => {
    if (!ftpSug) return;
    try {
      const r = await decideFtp(ftpSug.id, accept);
      if (accept && r.ok && r.ftp) {
        update((x) => ({ ...x, ftp: r.ftp! }));
        cue("win");
        setTimeout(() => app.refreshPlan(), 90_000); // the re-plan runs on the server within a couple of minutes
      } else cue("tick");
      setFtpMsg(r.message ?? (accept ? null : "Kept your current FTP."));
      setFtpSug(null);
    } catch (e) {
      setFtpMsg(e instanceof Error ? e.message : "Couldn't reach the server.");
    }
  };
  const s = horizon.find((d) => d.date === today)?.sessions[0];
  const weekNo = currentWeek?.weekNo ?? 1;

  const weekDays = range(weekStart(today), 7);
  const planned = weekDays.map((d) => horizon.find((h) => h.date === d)?.sessions[0]);
  const weekMinutes = planned.reduce((t, x) => t + (x ? summarise(buildSession(x.libraryId, x.params)).minutes : 0), 0);

  const tomorrow = addDays(today, 1);
  const todayRide = last && last.date === today && !last.isCommute ? last : null;
  const rpe = todayRide?.rpe ?? settings.done[today]?.rpe ?? null;
  const isDone = Boolean(settings.done[today] || todayRide);
  // An RPE given before the ride synced is attached to it once it arrives.
  useEffect(() => {
    const local = settings.done[today]?.rpe;
    if (todayRide && todayRide.rpe == null && local) void saveRpe(todayRide.id, local).then((err) => !err && setLast({ ...todayRide, rpe: local }));
  }, [todayRide, settings.done, today]);
  const markDone = async (value: number) => {
    cue("win");
    update((x) => ({ ...x, done: { ...Object.fromEntries(Object.entries(x.done).filter(([d]) => d >= addDays(today, -14))), [today]: { rpe: value, at: new Date().toISOString() } } }));
    setRpeOpen(false);
    if (todayRide) {
      const err = await saveRpe(todayRide.id, value);
      if (!err) setLast({ ...todayRide, rpe: value });
    }
    setMsg(todayRide ? "Logged. Your debrief uses it." : "Logged. It'll match up with the ride when it syncs from your Bolt.");
  };

  return (
    <main className="screen">
      <header className="section-head" style={{ alignItems: "center" }}>
        <div>
          <div className="eyebrow">{new Date(`${today}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</div>
          <h1 className="title">Today</h1>
        </div>
        <div className="row">
          <button
            className="btn press"
            style={{ minHeight: 44, width: 44, padding: 0, borderRadius: 14 }}
            aria-label={settings.sound ? "Mute sounds" : "Turn sounds on"}
            aria-pressed={settings.sound}
            onClick={() => update((x) => ({ ...x, sound: !x.sound }))}
          >
            <IconSound on={settings.sound} />
          </button>
          <button className="btn press" style={{ minHeight: 44, width: 44, padding: 0, borderRadius: 14 }} aria-label="Settings" onClick={() => { cue("tick"); go("settings"); }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
          </button>
        </div>
      </header>

      <section aria-label="Block progress" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="section-head small">
          <span><span style={{ color: "var(--text)", fontWeight: 600 }}>{goalName(settings.plan.goal)}</span>, {WEEK_TYPE[currentWeek?.type ?? "base"]}</span>
          <span>Week {weekNo} of {skeleton.length}</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${skeleton.length}, minmax(0,1fr))`, gap: 3, alignItems: "center" }}>
          {skeleton.map((w) => (
            <div key={w.weekNo} style={{ height: w.weekNo === weekNo ? 10 : 6, borderRadius: 3, background: w.weekNo <= weekNo ? "var(--accent)" : w.type === "recovery" ? "#1e3a4a" : w.type === "taper" || w.type === "race" ? "#3a2a1e" : "var(--line)", opacity: w.weekNo < weekNo ? 0.5 : 1 }} />
          ))}
        </div>
      </section>

      {ftpSug && (
        <article className="card arrive" style={{ borderColor: "var(--accent)" }}>
          <span className="inset-label">{ftpSug.source === "test" ? "FTP test result" : "Your FTP looks higher"}</span>
          <div className="row" style={{ alignItems: "baseline", gap: 10 }}>
            <span className="mono" style={{ fontSize: 30, fontWeight: 700 }}>{ftpSug.ftp_w} W</span>
            <span className="small">was {ftpSug.previous_w} W ({ftpSug.ftp_w >= ftpSug.previous_w ? "+" : ""}{ftpSug.ftp_w - ftpSug.previous_w} W)</span>
          </div>
          <span className="small" style={{ fontSize: 14 }}>
            {ftpSug.evidence.best_20min_w ? `Best 20 minutes: ${ftpSug.evidence.best_20min_w} W. FTP is 95% of that.` : ""} Accepting updates every target in your plan and in Intervals.icu.
          </span>
          <div className="row">
            <button className="btn primary press" style={{ flex: 1 }} onClick={() => answerFtp(true)}>Use {ftpSug.ftp_w} W</button>
            <button className="btn press" style={{ flex: 1 }} onClick={() => answerFtp(false)}>Keep {ftpSug.previous_w} W</button>
          </div>
        </article>
      )}
      {ftpMsg && <div className="banner arrive" role="status">{ftpMsg}</div>}

      {app.auth === "signed_in" && !settings.weightConfirmed && (
        <div className="banner arrive" role="status" style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ flex: 1 }}>Is <strong>{settings.weightKg} kg</strong> your current weight? W/kg and your power profile use it.</span>
          <button className="chip press" style={{ minHeight: 36 }} onClick={() => { cue("tick"); update((x) => ({ ...x, weightConfirmed: true })); }}>Yes</button>
          <button className="chip press" style={{ minHeight: 36 }} onClick={() => { cue("tick"); go("settings"); }}>Change</button>
        </div>
      )}
      {msg && <div className="banner arrive" role="status">{msg}</div>}
      {isDone ? (
        <>
          <button className="done-card press arrive" style={{ width: "100%", textAlign: "left", cursor: "pointer" }} onClick={() => (todayRide ? go("debrief") : setRpeOpen(true))}>
            <span className="done-tick"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
            <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
              <span className="small" style={{ color: "var(--ok-soft)" }}>Done today</span>
              <span style={{ fontWeight: 700, fontSize: 17 }}>{s ? sessionName(s) : "Ride"}</span>
              <span className="small">
                {[rpe ? `RPE ${rpe}` : "Tap to rate how hard it felt", todayRide ? `${todayRide.minutes} min` : "", todayRide ? (todayRide.verdict ? "Debrief ready" : "Analysing") : "Waiting for the ride to sync"].filter(Boolean).join(" · ")}
              </span>
            </span>
          </button>
          {settings.done[today] && !todayRide && <button className="link-btn" style={{ alignSelf: "flex-start", marginTop: -8 }} onClick={() => { cue("tick"); update((x) => { const done = { ...x.done }; delete done[today]; return { ...x, done }; }); }}>Not done yet? Undo</button>}
          <SessionHero app={app} date={tomorrow} label="Up next, tomorrow" onChange={(start) => setSheet({ date: tomorrow, start })} go={go} />
        </>
      ) : (
        <SessionHero app={app} date={today} label={null} onChange={(start) => setSheet({ date: today, start })} onDone={() => setRpeOpen(true)} go={go} />
      )}
      {sheet && <DaySheet app={app} date={sheet.date} start={sheet.start} onClose={() => setSheet(null)} onDone={setMsg} />}
      {rpeOpen && <RpeSheet initial={rpe ?? 0} name={s ? sessionName(s) : "Today's ride"} onClose={() => setRpeOpen(false)} onSave={markDone} />}

      <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="section-head">
          <span className="section-title">This week</span>
          <span className="small">{(weekMinutes / 60).toFixed(1)} h planned</span>
        </div>
        <div className="week">
          {weekDays.map((d, i) => {
            const x = planned[i];
            const e = x ? LIBRARY_BY_ID[x.libraryId] : undefined;
            const m = x ? summarise(buildSession(x.libraryId, x.params)).minutes : 0;
            return (
              <div key={d} className={`day${d === today ? " today" : ""}`} style={{ opacity: d < today ? 0.55 : 1 }}>
                <span className="small" style={{ fontSize: 12 }}>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i]}</span>
                <div className="dot" style={{ background: e ? DOT[e.energySystem] : "var(--line)" }} />
                <span className="mono" style={{ fontSize: 12, color: settings.done[d] ? "var(--ok)" : undefined }}>{settings.done[d] ? "Done" : x ? fmtMin(m) : "Rest"}</span>
              </div>
            );
          })}
        </div>
        {addDays(today, 1) && horizon.length > 7 && <span className="small">Plan runs 14 days ahead. See it in Plan.</span>}
      </section>

      <button className="list-row press" onClick={() => go("debrief")}>
        {(() => {
          const score = last?.facts?.executionScore;
          const ringValue = score ?? (last ? 100 : 0);
          return (
            <>
              <div className="ring" style={{ width: 48, height: 48, ["--p" as string]: ringValue }}><div style={{ width: 38, height: 38 }}><span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>{score ?? (last ? last.minutes : "–")}</span></div></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="small">{last ? `Last ride, ${last.date === today ? "today" : last.date}` : "No rides synced yet"}</div>
                <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{last?.verdict?.summary ?? (last ? `${last.minutes} min ride` : "See how ride analysis works")}</div>
              </div>
            </>
          );
        })()}
        <IconBolt color="var(--accent)" />
      </button>
    </main>
  );
}

const RPE_TEXT = ["", "Barely moving", "Very easy", "Easy, could chat", "Steady", "Comfortably hard", "Hard but in control", "Hard, short words only", "Very hard", "Close to max", "Everything"];

function RpeSheet({ initial, name, onClose, onSave }: { initial: number; name: string; onClose: () => void; onSave: (n: number) => void }) {
  const [v, setV] = useState(initial);
  return (
    <Sheet title="How hard did it feel?" subtitle={name} onClose={onClose} footer={<button className="btn primary block press" disabled={!v} onClick={() => onSave(v)}>{v ? `Done, RPE ${v}` : "Pick a number"}</button>}>
      <div className="rpe-grid" role="radiogroup" aria-label="Rating of perceived exertion, 1 to 10">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button key={n} role="radio" aria-checked={v === n} className="press" onClick={() => { cue("tick"); setV(n); }}>{n}</button>
        ))}
      </div>
      <div className="small" aria-live="polite" style={{ fontSize: 15, color: "var(--text-2)", minHeight: 22 }}>{v ? `${v}: ${RPE_TEXT[v]}` : "1 is barely moving, 10 is everything you had."}</div>
      <span className="small">Whole session, warm-up to cool-down. The coach compares it with your power to spot fatigue early.</span>
    </Sheet>
  );
}

/** The ride for one day: what, why, and actions. Today gets "Done it"; tomorrow only "Change". */
function SessionHero({ app, date, label, onChange, onDone, go }: { app: App; date: string; label: string | null; onChange: (start: "ride" | "time") => void; onDone?: () => void; go: (t: string) => void }) {
  const { derived, settings } = app;
  const s = derived.horizon.find((d) => d.date === date)?.sessions[0];
  const entry = s ? LIBRARY_BY_ID[s.libraryId] : undefined;
  const workout = s ? buildSession(s.libraryId, s.params) : undefined;
  const load = workout ? summarise(workout) : undefined;
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  const avail = settings.dayMinutes[date] ?? settings.week[weekday] ?? 0;
  const custom = settings.dayMinutes[date] !== undefined;
  const ev = settings.events.find((e) => e.date === date);
  const pill = (
    <button className="time-pill press" onClick={() => { cue("tick"); onChange("time"); }} aria-label={`Time available ${dayLabel(date, derived.today).toLowerCase()}: ${avail} minutes. Change`}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
      {avail === 0 ? "No time" : `${avail} min`}{custom ? " (changed)" : ""}
    </button>
  );
  if (ev) {
    return (
      <article className="card hero">
        {label && <span className="small">{label}</span>}
        <span className="tag">{ev.kind === "race" ? `${ev.priority}-race` : "Group ride"}</span>
        <h2 className="h2">{ev.name}</h2>
        <span className="small">About {ev.expectedMinutes} min. Arrive fresh; the plan is built around it.</span>
      </article>
    );
  }
  if (!s || !entry || !workout || !load) {
    return (
      <article className="card hero">
        <div className="section-head" style={{ alignItems: "center" }}>
          <span className="tag draft">{label ?? "Rest day"}</span>
          {pill}
        </div>
        <h2 className="h2">Rest</h2>
        <p style={{ margin: 0, color: "var(--text-2)" }}>Recovery is where the adaptation happens. A short easy spin is fine if you're commuting.</p>
        <button className="btn press" onClick={() => { cue("tick"); onChange("ride"); }}>Ride anyway</button>
      </article>
    );
  }
  const desc = describeWorkout(workout, settings.ftp);
  return (
    <article className="card hero">
      <div className="section-head" style={{ alignItems: "center", gap: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          {label ? <span className="tag draft">{label}</span> : entry.isKey ? <span className="tag">Key session</span> : <span className="tag draft">Supporting ride</span>}
        </div>
        {pill}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <h2 className="h2">{sessionName(s)}</h2>
        {(() => {
          const lv = sessionLevel(s.libraryId, s.params);
          return lv && entry.isKey ? <span className="small" style={{ color: "var(--info)" }}>{SYSTEM_NAMES[lv.system]} level {lv.level.toFixed(1)}</span> : null;
        })()}
        <span style={{ color: "var(--text-2)" }}>{desc.headline}</span>
      </div>
      <Wave workout={workout} animate={!label} />
      <div className="grid-3">
        <div className="stat"><span className="k">Time</span><span className="v">{fmtMin(load.minutes)}</span></div>
        <div className="stat"><span className="k">Load (TSS)</span><span className="v">{Math.round(load.tss)}</span></div>
        <div className="stat"><span className="k">{zoneText(desc.zone).split(",")[0]}</span><span className="v" style={{ fontSize: 15, paddingTop: 3, fontFamily: "var(--font)" }}>{zoneText(desc.zone).split(", ")[1] ?? ""}</span></div>
      </div>
      <div className="inset">
        <span className="inset-label">What it's for</span>
        <p style={{ margin: 0, fontSize: 14, color: "var(--text-2)" }}>{PURPOSE[s.libraryId]?.why ?? entry.outdoorNotes}</p>
        <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>{planRole(derived.skeleton.find((w) => w.start === weekStart(date))?.type ?? "base", entry.isKey)}</p>
        {!label && (s as { reason?: string }).reason && (
          <>
            <span className="inset-label" style={{ marginTop: 6 }}>Why today</span>
            <p style={{ margin: 0, fontSize: 14, color: "var(--text-2)" }}>{(s as { reason?: string }).reason}</p>
          </>
        )}
        {!label && <span className="small">{entry.outdoorNotes}</span>}
      </div>
      {onDone ? (
        <>
          <button className="btn primary block press" onClick={() => { cue("tick"); onDone(); }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            Done it
          </button>
          <div className="grid-2">
            <button className="btn press" onClick={() => { cue("tick"); onChange("ride"); }}>Change ride</button>
            <button className="btn press" onClick={() => { cue("tick"); go("coach"); }}><IconCoach /> Coach</button>
          </div>
        </>
      ) : (
        <button className="btn press" onClick={() => { cue("tick"); onChange("ride"); }}>Change ride</button>
      )}
    </article>
  );
}

function zoneText(z: number): string {
  const zone = ZONES[z - 1];
  return zone ? `Zone ${zone.z}, ${zone.name}` : "";
}

export function goalName(g: string): string {
  return ({ ftp: "FTP Build", tt10: "10-mile TT", tt25: "25-mile TT", tt50: "50-mile TT", short_climb: "Short climbs", long_climb: "Long climbs", sprint_crit_road: "Sprint, crit, road" } as Record<string, string>)[g] ?? g;
}
