import { activeFlag, addDays, blockOf, buildSession, describeWorkout, REPORTED_KINDS, type ReportedKind, LIBRARY_BY_ID, range, summarise, weekStart, ZONES } from "@coach/core";
import { useEffect, useRef, useState } from "react";
import { loadRides, type RideRow, saveRpe } from "../remote";
import { CheckinCard, OffBikeCard } from "../ui/Checkin";
import { DifficultyGauge, difficultyFor } from "../ui/Difficulty";
import { boltStatus, requestReplan, decideFtp, resendToBolt, type FtpSuggestion, pendingFtp } from "../coachApi";
import { cue } from "../cue";
import { type App, dayLabel, sessionName } from "../state";
import { IconBolt } from "../ui/Icons";
import { EditDay } from "../ui/EditDay";
import { WorkoutDetail } from "../ui/WorkoutDetail";
import { HealthCard, ReturnCheckCard, ReviewCard } from "../ui/Health";
import { RiderTypeCard, RiderTypeSheet } from "../ui/RiderType";
import { MinutesStepper, Segmented, Sheet } from "../ui/Sheet";
import { Wave } from "../ui/Wave";

const WEEK_TYPE: Record<string, string> = { base: "base phase", build: "build phase", specialty: "race-specific phase", recovery: "easier week", taper: "taper", race: "race week" };
const DOT: Record<string, string> = { endurance: "var(--z2)", recovery: "var(--z1)", tempo: "var(--z3)", threshold: "var(--z4)", race_pace: "var(--z4)", vo2: "var(--z5)", anaerobic: "var(--z5)", sprint: "var(--z5)", test: "var(--z4)" };

const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
const fmtMin = (m: number) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, "0")}`;

let askedThisOpening = false;

export function Today({ app, go }: { app: App; go: (tab: string) => void }) {
  const { derived, settings, update } = app;
  const { today, skeleton, currentWeek, horizon } = derived;
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [rpeOpen, setRpeOpen] = useState(false);
  // Asked as the app opens until it's answered; "Not now" leaves the card, and it asks again next time.
  const [askType, setAskType] = useState(false);
  const unasked = app.auth === "signed_in" && app.account !== null && !settings.rider;
  useEffect(() => {
    if (!unasked || askedThisOpening) return;
    askedThisOpening = true;
    setAskType(true);
  }, [unasked]);
  // A day picked in the week strip takes the hero's place until "Back to today" or the today tile.
  const [picked, setPicked] = useState<string | null>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  useEffect(() => setPicked(null), [today]); // a new day (or week) starts back on today
  const [last, setLast] = useState<RideRow | null>(null);
  // Minutes ridden on each day of this week, so a past day shows what was done, not "Rest".
  const [ridden, setRidden] = useState<Record<string, number>>({});
  const [ftpSug, setFtpSug] = useState<FtpSuggestion | null>(null);
  const [bolt, setBolt] = useState<{ ok: boolean | null; issues?: string[]; checkedAt?: string } | null>(null);
  useEffect(() => {
    if (app.auth !== "signed_in") return;
    void boltStatus().then(setBolt).catch(() => setBolt(null));
    void loadRides(20).then((rs) => {
      setLast(rs[0] ?? null);
      const by: Record<string, number> = {};
      for (const r of rs) by[r.date] = (by[r.date] ?? 0) + r.minutes;
      setRidden(by);
    });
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
      setMsg(r.message ?? (accept ? null : "Kept your current FTP."));
      setFtpSug(null);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't reach the server.");
    }
  };
  const s = horizon.find((d) => d.date === today)?.sessions[0];
  const weekNo = currentWeek?.weekNo ?? 1;
  const block = blockOf(skeleton, today);
  const rolledOn = (currentWeek?.blockNo ?? 1) > 1;

  const weekDays = range(weekStart(today), 7);
  const planned = weekDays.map((d) => horizon.find((h) => h.date === d)?.sessions[0]);
  const weekMinutes = planned.reduce((t, x, i) => t + (x && !ridden[weekDays[i]!] ? summarise(buildSession(x.libraryId, x.params)).minutes : 0), 0);
  const riddenMinutes = weekDays.reduce((t, d) => t + (ridden[d] ?? 0), 0);

  const tomorrow = addDays(today, 1);
  const todayRide = last && last.date === today && !last.isCommute ? last : null;
  const rpe = todayRide?.rpe ?? settings.done[today]?.rpe ?? null;
  const isDone = Boolean(settings.done[today] || todayRide);
  // An RPE given before the ride synced is attached to it once it arrives.
  useEffect(() => {
    const local = settings.done[today]?.rpe;
    if (todayRide && todayRide.rpe == null && local) void saveRpe(todayRide.id, local).then((err) => !err && setLast({ ...todayRide, rpe: local }));
  }, [todayRide, settings.done, today]);
  const report = async (kind: ReportedKind, minutes: number, value: number) => {
    const r = await app.reportRide(today, kind, minutes, value);
    if (r.error) {
      setMsg(r.error);
      cue("tick");
      return;
    }
    cue("win");
    update((x) => ({ ...x, done: { ...x.done, [today]: { rpe: value, at: new Date().toISOString() } } }));
    setRpeOpen(false);
    setMsg(`Logged what you did.${r.note ? ` ${r.note}` : ""}`);
  };
  const markDone = async (value: number) => {
    cue("win");
    update((x) => ({ ...x, done: { ...Object.fromEntries(Object.entries(x.done).filter(([d]) => d >= addDays(today, -14))), [today]: { rpe: value, at: new Date().toISOString() } } }));
    setRpeOpen(false);
    if (todayRide) {
      const err = await saveRpe(todayRide.id, value);
      if (!err) setLast({ ...todayRide, rpe: value });
    }
    setMsg(todayRide ? "Logged. Your debrief uses it." : `Logged. It'll match up with the ride when it syncs from your ${app.words.unit}.`);
  };

  // Picking the day the hero already shows (today, or tomorrow once today is done) is the same as going back.
  const heroDate = isDone ? tomorrow : today;
  const pickedDay = picked && picked !== heroDate && picked !== today ? picked : null;
  const pick = (d: string) => {
    cue("tick");
    setPicked(d === today || d === heroDate ? null : d);
    if (d !== today && d !== heroDate) requestAnimationFrame(() => heroRef.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
  };

  return (
    <main className="screen">
      <header className="section-head" style={{ alignItems: "center" }}>
        <div>
          <div className="eyebrow">{new Date(`${today}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</div>
          <h1 className="title">Today</h1>
        </div>
        <div className="row">
          <button className="btn press" style={{ minHeight: 44, width: 44, padding: 0, borderRadius: 14 }} aria-label="Settings" onClick={() => { cue("tick"); go("settings"); }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
          </button>
        </div>
      </header>

      <section aria-label="Block progress" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="section-head small">
          <span><span style={{ color: "var(--text)", fontWeight: 600 }}>{goalName(settings.plan.goal)}</span>, {WEEK_TYPE[currentWeek?.type ?? "base"]}</span>
          <span>Week {weekNo} of {block.length}</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${block.length}, minmax(0,1fr))`, gap: 3, alignItems: "center" }}>
          {block.map((w) => (
            <div key={w.weekNo} style={{ height: w.weekNo === weekNo ? 10 : 6, borderRadius: 3, background: w.weekNo <= weekNo ? "var(--accent)" : w.type === "recovery" ? "#1e3a4a" : w.type === "taper" || w.type === "race" ? "#3a2a1e" : "var(--line)", opacity: w.weekNo < weekNo ? 0.5 : 1 }} />
          ))}
        </div>
      </section>

      <ReturnCheckCard app={app} onMessage={setMsg} />
      <HealthCard app={app} onMessage={setMsg} />
      <RiderTypeCard app={app} onOpen={() => setAskType(true)} onMessage={setMsg} />
      {askType && <RiderTypeSheet app={app} onClose={() => setAskType(false)} onDone={(m) => { setAskType(false); setMsg(m); }} />}
      <ReviewCard app={app} onMessage={setMsg} />

      {ftpSug && (
        <article className="card arrive" style={{ borderColor: "var(--accent)" }}>
          <span className="inset-label">{ftpSug.source === "test" ? "FTP test result" : ftpSug.ftp_w < ftpSug.previous_w ? "Your FTP may be set too high" : "Your FTP looks higher"}</span>
          <div className="row" style={{ alignItems: "baseline", gap: 10 }}>
            <span className="mono" style={{ fontSize: 30, fontWeight: 700 }}>{ftpSug.ftp_w} W</span>
            <span className="small">was {ftpSug.previous_w} W ({ftpSug.ftp_w >= ftpSug.previous_w ? "+" : ""}{ftpSug.ftp_w - ftpSug.previous_w} W)</span>
          </div>
          <span className="small" style={{ fontSize: 14 }}>
            {ftpSug.evidence.reasons?.length ? `${ftpSug.evidence.reasons.join("; ")}.` : ftpSug.evidence.best_20min_w ? `Best 20 minutes: ${ftpSug.evidence.best_20min_w} W. FTP is 95% of that.` : ""} Accepting updates every target in your plan and in Intervals.icu.
          </span>
          <div className="row">
            <button className="btn primary press" style={{ flex: 1 }} onClick={() => answerFtp(true)}>Use {ftpSug.ftp_w} W</button>
            <button className="btn press" style={{ flex: 1 }} onClick={() => answerFtp(false)}>Keep {ftpSug.previous_w} W</button>
          </div>
        </article>
      )}

      {app.auth === "signed_in" && !settings.weightConfirmed && (
        <div className="banner arrive" role="status" style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ flex: 1 }}>Are <strong>{settings.weightKg} kg</strong> and an FTP of <strong>{settings.ftp} W</strong> right? Every target uses them.</span>
          <button className="chip press" style={{ minHeight: 36 }} onClick={() => { cue("tick"); update((x) => ({ ...x, weightConfirmed: true })); }}>Yes</button>
          <button className="chip press" style={{ minHeight: 36 }} onClick={() => { cue("tick"); go("settings"); }}>Change</button>
        </div>
      )}
      {rolledOn && weekNo <= 2 && (
        <div className="banner arrive" role="status" style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ flex: 1 }}>Your block has finished, so a new {goalName(settings.plan.goal)} block has started. Check your FTP and choose your next goal.</span>
          <button className="chip press" style={{ minHeight: 36 }} onClick={() => { cue("tick"); go("plan"); }}>Plan setup</button>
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
          <button className="link-btn" style={{ alignSelf: "flex-start", marginTop: -8 }} onClick={() => { cue("tick"); setRpeOpen(true); }}>Did something else? Tell the plan what you rode</button>
          {settings.done[today] && !todayRide && <button className="link-btn" style={{ alignSelf: "flex-start", marginTop: -8 }} onClick={() => { cue("tick"); update((x) => { const done = { ...x.done }; delete done[today]; return { ...x, done }; }); }}>Not done yet? Undo</button>}
          {!pickedDay && <SessionHero app={app} date={tomorrow} label="Up next, tomorrow" onEdit={() => setEditing(tomorrow)} bolt={bolt} />}
        </>
      ) : (
        !pickedDay && <SessionHero app={app} date={today} label={null} onEdit={() => setEditing(today)} onDone={() => setRpeOpen(true)} bolt={bolt} />
      )}
      {pickedDay && (
        <div ref={heroRef} key={pickedDay} className="arrive" style={{ scrollMarginTop: 12 }}>
          <SessionHero app={app} date={pickedDay} label={longDay(pickedDay)} {...(ridden[pickedDay] ? { rode: ridden[pickedDay]! } : {})} {...(pickedDay >= today ? { onEdit: () => setEditing(pickedDay) } : {})} onBack={() => { cue("tick"); setPicked(null); }} />
        </div>
      )}
      {editing && <EditDay app={app} date={editing} onClose={() => setEditing(null)} onDone={setMsg} />}
      {rpeOpen && <RpeSheet initial={rpe ?? 0} name={s ? sessionName(s) : "today's plan"} onClose={() => setRpeOpen(false)} onSave={markDone} onReport={report} />}

      {app.auth === "signed_in" && <CheckinCard status={derived.readiness} onSubmit={app.checkIn} />}
      {app.auth === "signed_in" && <OffBikeCard today={today} onChanged={() => { void requestReplan().then(() => app.watchPlan()).catch(() => undefined); }} />}

      {!activeFlag(derived.ctx.healthFlags) && <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="section-head">
          <span className="section-title">This week</span>
          <span className="small">{riddenMinutes ? `${(riddenMinutes / 60).toFixed(1)} h ridden, ${(weekMinutes / 60).toFixed(1)} h to go` : `${(weekMinutes / 60).toFixed(1)} h planned. Tap a day to see it.`}</span>
        </div>
        <div className="week">
          {weekDays.map((d, i) => {
            const x = planned[i];
            const e = x ? LIBRARY_BY_ID[x.libraryId] : undefined;
            const m = x ? summarise(buildSession(x.libraryId, x.params)).minutes : 0;
            return (
              <button key={d} className={`day press${d === today ? " today" : ""}`} style={{ opacity: d < today && d !== pickedDay ? 0.55 : 1 }} aria-pressed={pickedDay ? d === pickedDay : d === heroDate} aria-label={`${longDay(d)}: ${ridden[d] ? `rode ${fmtMin(ridden[d])}` : settings.done[d] ? "done" : x ? `${sessionName(x)}, ${fmtMin(m)}` : "rest"}`} onClick={() => pick(d)}>
                <span className="small" style={{ fontSize: 12 }}>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i]}</span>
                <div className="dot" style={{ background: e ? DOT[e.energySystem] : "var(--line)" }} />
                <span className="mono" style={{ fontSize: 12, color: ridden[d] || settings.done[d] ? "var(--ok)" : undefined }}>{ridden[d] ? fmtMin(ridden[d]) : settings.done[d] ? "Done" : x ? fmtMin(m) : "Rest"}</span>
              </button>
            );
          })}
        </div>
      </section>}

      <button className="list-row press" onClick={() => go("debrief")}>
        {(() => {
          const score = last?.facts?.executionScore;
          const ringValue = score ?? (last ? 100 : 0);
          return (
            <>
              <div className="ring" style={{ width: 48, height: 48, ["--p" as string]: ringValue }}><div style={{ width: 38, height: 38 }}><span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>{score !== undefined ? (score / 10).toFixed(1) : last ? last.minutes : "–"}</span></div></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="small">{last ? `Last ride, ${last.date === today ? "today" : dayLabel(last.date, today)}` : "No rides synced yet"}</div>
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

function RpeSheet({ initial, name, onClose, onSave, onReport }: { initial: number; name: string; onClose: () => void; onSave: (n: number) => void; onReport: (kind: ReportedKind, minutes: number, rpe: number) => Promise<void> }) {
  const [v, setV] = useState(initial);
  const [mode, setMode] = useState<"planned" | "other">("planned");
  const [kind, setKind] = useState<ReportedKind | null>(null);
  const [minutes, setMinutes] = useState(60);
  const [busy, setBusy] = useState(false);
  const footer =
    mode === "planned" ? (
      <button className="btn primary block press" disabled={!v} onClick={() => onSave(v)}>{v ? `Done, RPE ${v}` : "Pick a number"}</button>
    ) : (
      <button className="btn primary block press" disabled={!v || !kind || !minutes || busy} onClick={async () => { setBusy(true); await onReport(kind!, minutes, v); setBusy(false); }}>
        {busy ? "Saving and rebalancing your week…" : !kind ? "Pick what you did" : !v ? "Pick how hard it felt" : "Save what I did"}
      </button>
    );
  return (
    <Sheet title={mode === "planned" ? "How hard did it feel?" : "What did you do?"} subtitle={mode === "planned" ? name : `Instead of ${name}`} onClose={onClose} footer={footer}>
      <Segmented label="What you rode" value={mode} onChange={(m) => { cue("tick"); setMode(m); }} options={[{ value: "planned", label: "The planned ride" }, { value: "other", label: "Something else" }]} />
      {mode === "other" && (
        <>
          <div className="option-list" role="radiogroup" aria-label="Kind of ride">
            {REPORTED_KINDS.map((k) => (
              <button key={k.kind} role="radio" aria-checked={kind === k.kind} className="option press" style={{ padding: "10px 14px" }} onClick={() => { cue("tick"); setKind(k.kind); }}>
                <span className="radio" aria-hidden="true" />
                <span style={{ fontWeight: 600 }}>{k.label}</span>
              </button>
            ))}
          </div>
          <MinutesStepper label="How long" value={minutes} onChange={(m) => { cue("tick"); setMinutes(Math.max(15, m)); }} />
        </>
      )}
      <div className="rpe-grid" role="radiogroup" aria-label="Rating of perceived exertion, 1 to 10">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button key={n} role="radio" aria-checked={v === n} className="press" onClick={() => { cue("tick"); setV(n); }}>{n}</button>
        ))}
      </div>
      <div className="small" aria-live="polite" style={{ fontSize: 15, color: "var(--text-2)", minHeight: 22 }}>{v ? `${v}: ${RPE_TEXT[v]}` : "1 is barely moving, 10 is everything you had."}</div>
      <span className="small">{mode === "planned" ? "Whole session, warm-up to cool-down. The coach compares it with your power to spot fatigue early." : "The plan records what you really did, won't score it against the planned workout, and rebalances the next days around the fatigue it leaves."}</span>
    </Sheet>
  );
}

/** The ride for one day. Tap "Workout details" for the full breakdown; Today gets "Done it". */
function SessionHero({ app, date, label, rode, onEdit, onDone, onBack, bolt }: { rode?: number; app: App; date: string; label: string | null; onEdit?: () => void; onDone?: () => void; onBack?: () => void; bolt?: { ok: boolean | null; issues?: string[]; checkedAt?: string } | null }) {
  const { derived, settings } = app;
  const [open, setOpen] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState<string | null>(null);
  const s = derived.horizon.find((d) => d.date === date)?.sessions[0];
  const entry = s ? LIBRARY_BY_ID[s.libraryId] : undefined;
  const workout = s ? buildSession(s.libraryId, s.params) : undefined;
  const load = workout ? summarise(workout) : undefined;
  const ev = settings.events.find((e) => e.date === date);
  const weekType = derived.skeleton.find((w) => w.start === weekStart(date))?.type ?? "base";
  const editBtn = onEdit ? <button className="btn press" onClick={() => { cue("tick"); onEdit(); }}>Edit day</button> : null;
  const back = onBack ? <button className="link-btn" style={{ padding: "4px 0", marginLeft: "auto" }} onClick={onBack}>Back to today</button> : null;
  const done = Boolean(settings.done[date] || rode);
  if (ev) {
    return (
      <article className="card hero">
        {(label || back) && <div className="row" style={{ gap: 8 }}>{label && <span className="small">{label}</span>}{back}</div>}
        <span className="tag">{ev.kind === "race" ? `${ev.priority}-race` : "Group ride"}</span>
        <h2 className="h2">{ev.name}</h2>
        <span className="small">About {ev.expectedMinutes} min. Arrive fresh; the plan is built around it.</span>
      </article>
    );
  }
  // Off sick or injured: the health card above already says what's happening today.
  if (!s && !onBack && activeFlag(derived.ctx.healthFlags)) return null;
  if (!s || !entry || !workout || !load) {
    return (
      <article className="card hero">
        <div className="row" style={{ gap: 8 }}><span className="tag draft">{label ?? "Rest day"}</span>{back}</div>
        <h2 className="h2">{done ? "Rode" : "Rest"}</h2>
        <p style={{ margin: 0, color: "var(--text-2)" }}>{rode ? `You rode ${fmtMin(rode)}.` : done ? "Nothing was planned, but you logged a ride." : onEdit ? "Recovery is where the adaptation happens. Want to ride? Edit the day and tell it how long you've got." : "A rest day."}</p>
        {editBtn}
      </article>
    );
  }
  const desc = describeWorkout(workout, settings.ftp);
  const diff = settings.done[date] ? null : difficultyFor(s.libraryId, s.params, app.levelsReady ? app.levels : null, date, derived.readiness);
  return (
    <article className="card hero">
      <div className="row" style={{ gap: 8 }}>
        {label ? <span className="tag draft">{label}</span> : entry.isKey ? <span className="tag">Key session</span> : <span className="tag draft">Supporting ride</span>}
        {(derived.ctx.indoorDays ?? []).includes(date) && <span className="tag draft" style={{ color: "var(--info)" }}>Indoors</span>}
        {done && <span className="tag draft" style={{ color: "var(--ok-soft)" }}>Done</span>}
        {back ?? (diff ? <span style={{ marginLeft: "auto" }}><DifficultyGauge label={diff.label} successPct={diff.successPct} /></span> : <span className="small" style={{ marginLeft: "auto" }}>{zoneText(desc.zone)}</span>)}
      </div>
      {back && diff && <DifficultyGauge label={diff.label} successPct={diff.successPct} />}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <h2 className="h2">{sessionName(s)}</h2>
        <span style={{ color: "var(--text-2)" }}>{desc.headline}</span>
      </div>
      <Wave workout={workout} animate={!label} />
      <div className="grid-3">
        <div className="stat"><span className="k">Time</span><span className="v">{fmtMin(load.minutes)}</span></div>
        <div className="stat"><span className="k">Load (TSS)</span><span className="v">{Math.round(load.tss)}</span></div>
        <div className="stat"><span className="k">At threshold+</span><span className="v">{Math.round(load.zones.high)} min</span></div>
      </div>
      <button className="expand-btn" aria-expanded={open} onClick={() => { cue("tick"); setOpen(!open); }}>
        {open ? "Hide details" : "Workout details"}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && <WorkoutDetail libraryId={s.libraryId} params={s.params} {...((s as { reason?: string }).reason ? { reason: (s as { reason?: string }).reason! } : {})} ftp={settings.ftp} weekType={weekType} when={`${dayLabel(date, derived.today)}, ${new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}`} />}
      {bolt && bolt.ok !== null && app.derived.fromServer && (
        <div className={`bolt-line${bolt.ok ? "" : " warn"}`}>
          <span className="bolt-ico" aria-hidden="true">
            {bolt.ok ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 7v6M12 17h.01" /></svg>}
          </span>
          <span role="status" style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
            <span style={{ fontWeight: 600, fontSize: 15 }}>{bolt.ok ? `On your ${app.words.unit}` : `Not on your ${app.words.unit} yet`}</span>
            <span className="small">{bolt.ok ? `${bolt.checkedAt ? `Checked ${new Date(bolt.checkedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}. ` : ""}${app.words.before}` : `${bolt.issues?.[0] ?? "The check failed"}. Re-send, then sync the Wahoo app.`}</span>
          </span>
          <button className="chip press" disabled={resending} aria-label={`Re-send the workout to your ${app.words.unit}`} onClick={async () => {
            cue("tick");
            setResending(true);
            try {
              const r = await resendToBolt();
              setResent(r.ok ? `Re-sent. ${app.words.sync}; the ${app.words.unit} picks it up from there.` : (r.message ?? "Couldn't re-send."));
            } catch (e) {
              setResent(e instanceof Error ? e.message : "Couldn't reach the server.");
            }
            setResending(false);
          }}>{resending ? "Sending…" : "Re-send"}</button>
        </div>
      )}
      {resent && <span className="small arrive" role="status">{resent}</span>}
      {onDone ? (
        <div className="grid-2">
          <button className="btn primary press" onClick={() => { cue("tick"); onDone(); }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            Done it
          </button>
          {editBtn}
        </div>
      ) : (
        editBtn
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
