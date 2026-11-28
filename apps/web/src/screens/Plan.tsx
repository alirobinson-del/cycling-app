import { buildSession, buildSkeleton, describeWorkout, type GoalType, PURPOSE, recommendHours, summarise, type TrainingEvent, weekStart } from "@coach/core";
import { DaySheet } from "../ui/DaySheet";
import { Wave } from "../ui/Wave";
import { useEffect, useMemo, useState } from "react";
import { cue } from "../cue";
import { outOfStep } from "../levels";
import { latestAutoChange } from "../remote";
import { type App, dayLabel, sessionName } from "../state";
import { IconBack, IconChevron } from "../ui/Icons";
import { goalName } from "./Today";

const GOALS: { goal: GoalType; blurb: string; emph: number[] }[] = [
  { goal: "ftp", blurb: "Raise sustainable power. Your winter W/kg block.", emph: [1, 1, 3, 5, 5] },
  { goal: "tt10", blurb: "About 20 minutes just above FTP: VO2 and threshold, 10-day taper.", emph: [1, 2, 4, 5, 3] },
  { goal: "tt25", blurb: "About 50 minutes at 97–100% FTP: threshold durability, 12-day taper.", emph: [1, 1, 3, 5, 4] },
  { goal: "tt50", blurb: "Close to 2 hours at 88–92% FTP: long rides with race-pace finishes.", emph: [1, 1, 2, 4, 5] },
  { goal: "short_climb", blurb: "VO2max and anaerobic punch for climbs under 8 minutes.", emph: [2, 3, 5, 3, 2] },
  { goal: "long_climb", blurb: "Sustained threshold and over-threshold for climbs over 8 minutes.", emph: [1, 1, 4, 5, 4] },
  { goal: "sprint_crit_road", blurb: "Sprint power, repeated surges and late-race punch.", emph: [5, 5, 3, 2, 2] },
];
const COLOURS = ["var(--z5)", "#ff8a3d", "var(--z4)", "var(--z3)", "var(--z2)"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function Plan({ app }: { app: App }) {
  const [view, setView] = useState<"horizon" | "catalogue" | "setup" | "week" | "event">("horizon");
  const [goal, setGoal] = useState<GoalType>(app.settings.plan.goal);
  if (view === "catalogue") return <Catalogue onBack={() => setView("horizon")} onPick={(g) => { setGoal(g); setView("setup"); }} current={app.settings.plan.goal} />;
  if (view === "setup") return <Setup app={app} goal={goal} onBack={() => setView("catalogue")} onDone={() => setView("horizon")} />;
  if (view === "week") return <WeekEditor app={app} onBack={() => setView("horizon")} />;
  if (view === "event") return <AddEvent app={app} onBack={() => setView("horizon")} />;
  return <Horizon app={app} open={setView} />;
}

const ZONE_COLOURS = ["", "var(--z1)", "var(--z2)", "var(--z3)", "var(--z4)", "var(--z5)", "var(--z5)", "var(--z5)"];

const Ic = {
  plan: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 19V9M10 19V5M16 19v-7M22 19H2" /></svg>,
  week: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>,
  event: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></svg>,
};

function Horizon({ app, open }: { app: App; open: (v: "catalogue" | "week" | "event") => void }) {
  const { derived, settings } = app;
  const [day, setDay] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string>("");
  const [matching, setMatching] = useState(false);
  const allSteps = outOfStep(app);
  const steps = allSteps.map((x) => x.date).join() === dismissed ? [] : allSteps;
  const matchAll = async () => {
    setMatching(true);
    const err = await app.trySetDoses(steps.map((x) => ({ date: x.date, params: x.check.matched! })));
    setMatching(false);
    cue(err ? "tick" : "confirm");
    setMsg(err ?? `Updated ${steps.length} ${steps.length === 1 ? "session" : "sessions"} to your level.${derived.fromServer ? " Your Bolt updates in a moment." : ""}`);
  };
  const [auto, setAuto] = useState<{ reason: string; rule: string; at: string } | null>(null);
  useEffect(() => {
    if (app.auth === "signed_in") void latestAutoChange().then(setAuto);
  }, [app.auth, derived.horizon]);
  const weekly = settings.week.reduce((t, m) => t + m, 0) / 60;
  const upcoming = settings.events.filter((e) => e.date >= derived.today).length;
  return (
    <main className="screen">
      <header>
        <div className="eyebrow">{goalName(settings.plan.goal)}, {settings.plan.hours} h a week</div>
        <h1 className="title">Next 14 days</h1>
      </header>
      {derived.fails.length > 0 && <div className="banner" role="status">Some days use a standard week because: {derived.fails[0]}</div>}
      <nav className="actions" aria-label="Plan settings">
        <button className="action press" onClick={() => { cue("tick"); open("catalogue"); }}>
          <span className="ic"><Ic.plan /></span><span className="lbl">Plan</span><span className="sub">{goalName(settings.plan.goal)}</span>
        </button>
        <button className="action press" onClick={() => { cue("tick"); open("week"); }}>
          <span className="ic"><Ic.week /></span><span className="lbl">My week</span><span className="sub">{weekly.toFixed(1)} h available</span>
        </button>
        <button className="action press" onClick={() => { cue("tick"); open("event"); }}>
          <span className="ic"><Ic.event /></span><span className="lbl">Events</span><span className="sub">{upcoming ? `${upcoming} coming up` : "Add one"}</span>
        </button>
      </nav>
      {msg && <div className="banner arrive" role="status">{msg}</div>}
      {auto && !msg && (
        <div className="banner arrive" role="status">
          <span style={{ color: "var(--info)", fontWeight: 600 }}>{auto.rule === "rebalance after swap" ? "Rebalanced after your swap" : `Adjusted: ${auto.rule}`}</span>
          {" · "}{auto.reason}
        </div>
      )}
      {steps.length > 0 && (
        <div className="card arrive" style={{ borderColor: "var(--info)", gap: 10 }}>
          <span className="inset-label">Out of step with your level</span>
          {steps.map(({ date, check }) => {
            const ss = derived.horizon.find((d) => d.date === date)!.sessions[0]!;
            return (
              <div key={date} className="row small" style={{ justifyContent: "space-between", gap: 10 }}>
                <span><strong style={{ color: "var(--text)" }}>{dayLabel(date, derived.today)}</strong> {sessionName(ss)}</span>
                <span className="mono" style={{ flexShrink: 0 }}>{check.level.toFixed(1)} → {check.target.toFixed(1)}</span>
              </div>
            );
          })}
          <span className="small">{steps.every((x) => x.check.level < x.check.target) ? "Lighter than your level calls for." : steps.every((x) => x.check.level > x.check.target) ? "Harder than your level calls for." : "Some are lighter and some harder than your level calls for."} Updating keeps each session and changes its reps and durations.</span>
          <div className="grid-2">
            <button className="btn primary press" disabled={matching} onClick={matchAll}>{matching ? "Updating…" : "Match my level"}</button>
            <button className="btn press" onClick={() => { cue("tick"); setDismissed(steps.map((x) => x.date).join()); }}>Keep as is</button>
          </div>
        </div>
      )}
      <span className="small">Tap a day to change its ride, its difficulty or how long you've got.</span>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {derived.horizon.map((d, i) => {
          const s = d.sessions[0];
          const ev = settings.events.find((x) => x.date === d.date);
          const w = s ? buildSession(s.libraryId, s.params) : undefined;
          const m = w ? summarise(w).minutes : 0;
          const desc = w ? describeWorkout(w, settings.ftp) : undefined;
          const done = settings.done[d.date];
          const custom = settings.dayMinutes[d.date];
          const sub = ev
            ? `${ev.kind === "race" ? `${ev.priority}-race` : ev.priority === "key" ? "Key group ride" : "Group ride"}, ${ev.expectedMinutes} min`
            : desc
              ? desc.headline
              : "Rest and recover";
          return (
            <div key={d.date}>
              {i === 7 && <div className="small" style={{ margin: "8px 0" }}>Draft: may change as your rides come in</div>}
              <button className={`list-row press${d.state === "draft" ? " draft" : ""}`} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }} aria-haspopup="dialog" onClick={() => { cue("tick"); setMsg(null); setDay(d.date); }}>
                <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
                  <div style={{ width: 76, flexShrink: 0, paddingTop: 2 }} className="small">
                    {dayLabel(d.date, derived.today)}
                    {custom !== undefined && <div className="mono" style={{ fontSize: 11, color: "var(--info)", marginTop: 2 }}>{custom} min</div>}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="row" style={{ gap: 8 }}>
                      {desc && <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 2, background: ZONE_COLOURS[desc.zone], flexShrink: 0 }} />}
                      <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ev ? ev.name : sessionName(s)}</span>
                      {done ? <span className="small day-tick" style={{ marginLeft: "auto" }}>Done</span> : w && <span className="small mono" style={{ marginLeft: "auto" }}>{Math.round(m)}m</span>}
                    </div>
                    <div className="small" style={{ marginTop: 2 }}>{sub}</div>
                    {s && !ev && PURPOSE[s.libraryId] && <div style={{ marginTop: 3, fontSize: 12, color: "var(--info)" }}>{PURPOSE[s.libraryId]!.short}</div>}
                  </div>
                </div>
                {w && <div style={{ paddingLeft: 88 }}><Wave workout={w} height={28} animate={false} /></div>}
              </button>
            </div>
          );
        })}
      </div>
      {day && <DaySheet app={app} date={day} onClose={() => setDay(null)} onDone={setMsg} />}
    </main>
  );
}

function Back({ onBack, label }: { onBack: () => void; label: string }) {
  return (
    <button className="btn press" style={{ alignSelf: "flex-start", minHeight: 44, background: "none", border: 0, color: "var(--muted)", padding: "0 12px 0 0" }} onClick={onBack}>
      <IconBack /> {label}
    </button>
  );
}

function Catalogue({ onBack, onPick, current }: { onBack: () => void; onPick: (g: GoalType) => void; current: GoalType }) {
  return (
    <main className="screen">
      <Back onBack={onBack} label="Plan" />
      <h1 className="title">Plans</h1>
      {GOALS.map((g) => {
        const r = recommendHours(g.goal);
        return (
          <button key={g.goal} className="card press" style={{ textAlign: "left", cursor: "pointer", borderColor: g.goal === current ? "var(--accent)" : undefined }} onClick={() => { cue("tick"); onPick(g.goal); }}>
            <div className="section-head" style={{ alignItems: "flex-start", gap: 12 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {g.goal === current && <span className="tag">Current plan</span>}
                <span style={{ font: "700 21px var(--display)" }}>{goalName(g.goal)}</span>
                <span className="small" style={{ fontSize: 14 }}>{g.blurb}</span>
              </div>
              <div role="img" aria-label="Training emphasis from 5-second to 60-minute power" style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 48, flexShrink: 0 }}>
                {g.emph.map((v, i) => <div key={i} style={{ width: 9, height: `${v * 20}%`, borderRadius: 3, background: COLOURS[i], opacity: 0.35 + v * 0.13 }} />)}
              </div>
            </div>
            <div className="small" style={{ borderTop: "1px solid #1f2630", paddingTop: 12 }}>
              <span className="mono" style={{ color: "var(--text)" }}>{r.low}–{r.high}</span> h a week recommended
            </div>
          </button>
        );
      })}
    </main>
  );
}

function Setup({ app, goal, onBack, onDone }: { app: App; goal: GoalType; onBack: () => void; onDone: () => void }) {
  const r = recommendHours(goal);
  const isEvent = goal !== "ftp";
  const [hours, setHours] = useState(Math.min(r.high, Math.max(r.low, app.settings.plan.hours)));
  const [date, setDate] = useState(app.settings.plan.eventDate ?? "");
  const [phase, setPhase] = useState<"idle" | "building" | "done">("idle");
  const start = weekStart(app.derived.today);
  const skeleton = useMemo(() => {
    try {
      return buildSkeleton({ goal, start, hours, ...(isEvent && date ? { eventDate: date } : {}) });
    } catch {
      return null;
    }
  }, [goal, start, hours, isEvent, date]);
  const hint = hours < r.low ? "Below the useful range: both key sessions stay, endurance gets trimmed, so expect a smaller gain." : hours > r.high ? "More than this goal needs: extra hours add fatigue faster than fitness." : "";
  const set = (h: number) => { if (h >= 4 && h <= 20) { cue("tick"); setHours(h); } };
  const build = () => {
    if (!skeleton) return;
    cue("tick");
    setPhase("building");
    setTimeout(() => {
      app.update((s) => ({ ...s, swaps: {}, plan: { goal, hours, start, ...(isEvent && date ? { eventDate: date } : {}) } }));
      setPhase("done");
      cue("win");
    }, 1200);
  };
  const colour = (t: string) => (t === "recovery" || t === "taper" || t === "race" ? "var(--line-2)" : t === "base" ? "var(--z2)" : t === "build" ? "var(--z4)" : "var(--z5)");
  return (
    <main className="screen">
      <Back onBack={onBack} label="Plans" />
      <h1 className="title">{goalName(goal)}</h1>
      {isEvent && (
        <label className="card" style={{ gap: 6 }}>
          <span className="small">Race date (optional; without one you get a 12-week block)</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ background: "transparent", border: 0, fontSize: 16, minHeight: 44 }} />
        </label>
      )}
      <div className="card">
        <div className="section-head" style={{ alignItems: "center" }}>
          <div>
            <div className="section-title">Hours a week</div>
            <div style={{ fontSize: 13, color: "var(--info)" }}>Recommended {r.low}–{r.high} h, commute not included</div>
          </div>
          <div className="row" style={{ gap: 4 }}>
            <button className="btn press" style={{ width: 44, minHeight: 44, padding: 0 }} aria-label="Fewer hours" onClick={() => set(hours - 1)}>−</button>
            <span className="mono" aria-live="polite" style={{ fontSize: 26, fontWeight: 700, width: 40, textAlign: "center" }}>{hours}</span>
            <button className="btn press" style={{ width: 44, minHeight: 44, padding: 0 }} aria-label="More hours" onClick={() => set(hours + 1)}>+</button>
          </div>
        </div>
        {hint && <span className="warn-text">{hint}</span>}
      </div>
      {skeleton && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <span className="section-title">Your {skeleton.length} weeks</span>
          <div role="img" aria-label="Weekly target hours, with easier weeks and taper" style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 100 }}>
            {skeleton.map((w) => (
              <div key={w.weekNo} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, height: "100%", justifyContent: "flex-end" }}>
                <div style={{ width: "100%", height: Math.round((w.targetHours / 16) * 80), borderRadius: "5px 5px 2px 2px", background: colour(w.type), transition: "height .35s cubic-bezier(.2,.9,.25,1)" }} />
                <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>{w.weekNo}</span>
              </div>
            ))}
          </div>
          <div className="row small" style={{ flexWrap: "wrap", gap: 14 }}>
            {[["Base", "var(--z2)"], ["Build", "var(--z4)"], ["Race-specific", "var(--z5)"], ["Easier or taper", "var(--line-2)"]].map(([l, c]) => (
              <span key={l} className="row" style={{ gap: 6 }}><span style={{ width: 10, height: 10, borderRadius: 3, background: c }} />{l}</span>
            ))}
          </div>
        </div>
      )}
      <div style={{ position: "sticky", bottom: 0, marginTop: "auto", paddingTop: 8 }}>
        {phase === "done" ? (
          <button className="btn primary block press arrive" onClick={onDone}>Plan built. See the next 14 days</button>
        ) : (
          <button className="btn primary block press" disabled={!skeleton || phase === "building"} onClick={build}>{phase === "building" ? "Building your plan…" : "Build my plan"}</button>
        )}
      </div>
    </main>
  );
}

function WeekEditor({ app, onBack }: { app: App; onBack: () => void }) {
  const { settings, update } = app;
  const setMin = (i: number, m: number) => { cue("tick"); update((s) => ({ ...s, week: s.week.map((v, j) => (j === i ? Math.max(0, Math.min(360, m)) : v)) })); };
  const toggleGym = (i: number) => {
    cue("tick");
    update((s) => ({ ...s, gym: s.gym.some((g) => g.weekday === i) ? s.gym.filter((g) => g.weekday !== i) : [...s.gym, { weekday: i, time: "evening" }] }));
  };
  return (
    <main className="screen">
      <Back onBack={onBack} label="Plan" />
      <h1 className="title">My week</h1>
      <p className="small" style={{ margin: 0 }}>Time you can ride each day, and your heavy-legs gym days. The plan re-builds as you change them.</p>
      {DAYS.map((d, i) => (
        <div key={d} className="list-row" style={{ cursor: "default" }}>
          <span style={{ width: 44, fontWeight: 600 }}>{d}</span>
          <button className="btn press" style={{ width: 44, minHeight: 44, padding: 0 }} aria-label={`Less time on ${d}`} onClick={() => setMin(i, settings.week[i]! - 15)}>−</button>
          <span className="mono" style={{ width: 56, textAlign: "center" }}>{settings.week[i]}m</span>
          <button className="btn press" style={{ width: 44, minHeight: 44, padding: 0 }} aria-label={`More time on ${d}`} onClick={() => setMin(i, settings.week[i]! + 15)}>+</button>
          <button className="chip press" style={{ marginLeft: "auto" }} aria-pressed={settings.gym.some((g) => g.weekday === i)} onClick={() => toggleGym(i)}>Gym</button>
        </div>
      ))}
    </main>
  );
}

function AddEvent({ app, onBack }: { app: App; onBack: () => void }) {
  const [kind, setKind] = useState<"race" | "group_ride">("group_ride");
  const [priority, setPriority] = useState<TrainingEvent["priority"]>("key");
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [minutes, setMinutes] = useState(150);
  const priorities = kind === "race" ? (["A", "B", "C"] as const) : (["key", "train_through"] as const);
  const save = () => {
    if (!date || !name) return;
    cue("confirm");
    const tss = Math.round((minutes / 60) * (kind === "race" ? 0.95 : 0.82) ** 2 * 100);
    app.update((s) => ({ ...s, events: [...s.events.filter((e) => e.date !== date), { date, kind, name, priority, expectedMinutes: minutes, expectedTss: tss }] }));
    onBack();
  };
  return (
    <main className="screen">
      <Back onBack={onBack} label="Plan" />
      <h1 className="title">Add an event</h1>
      <div className="row">
        {(["group_ride", "race"] as const).map((k) => (
          <button key={k} className="chip press" aria-pressed={kind === k} onClick={() => { cue("tick"); setKind(k); setPriority(k === "race" ? "B" : "key"); }}>{k === "race" ? "Race" : "Group ride"}</button>
        ))}
      </div>
      <label className="card" style={{ gap: 6 }}><span className="small">Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "race" ? "e.g. club 10" : "e.g. Saturday chaingang"} style={{ background: "transparent", border: 0, fontSize: 16, minHeight: 44 }} /></label>
      <label className="card" style={{ gap: 6 }}><span className="small">Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ background: "transparent", border: 0, fontSize: 16, minHeight: 44 }} /></label>
      <div className="card">
        <span className="small">{kind === "race" ? "Priority: A gets a full taper, B a mini-taper, C is ridden as training" : "Key: arrive fresh and count it as a hard session. Train-through: ride it as it comes."}</span>
        <div className="row">
          {priorities.map((p) => <button key={p} className="chip press" aria-pressed={priority === p} onClick={() => { cue("tick"); setPriority(p); }}>{p === "train_through" ? "Train through" : p === "key" ? "Key" : `${p}-race`}</button>)}
        </div>
        <div className="row"><span className="small" style={{ flex: 1 }}>Expected length</span>
          <button className="btn press" style={{ width: 44, minHeight: 44, padding: 0 }} aria-label="Shorter" onClick={() => setMinutes(Math.max(20, minutes - 15))}>−</button>
          <span className="mono" style={{ width: 56, textAlign: "center" }}>{minutes}m</span>
          <button className="btn press" style={{ width: 44, minHeight: 44, padding: 0 }} aria-label="Longer" onClick={() => setMinutes(Math.min(360, minutes + 15))}>+</button>
        </div>
      </div>
      <button className="btn primary block press" disabled={!date || !name} onClick={save}>Add and re-plan</button>
      {app.settings.events.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="section-title">Your events</span>
          {app.settings.events.map((e) => (
            <div key={e.date} className="list-row" style={{ cursor: "default" }}>
              <div style={{ flex: 1 }}><div style={{ fontWeight: 600 }}>{e.name}</div><div className="small">{dayLabel(e.date, app.derived.today)}</div></div>
              <button className="chip press" onClick={() => { cue("tick"); app.update((s) => ({ ...s, events: s.events.filter((x) => x.date !== e.date) })); }}>Remove</button>
            </div>
          ))}
        </div>
      )}
      <span className="small"><IconChevron /> Adding an event re-plans the 14 days around it.</span>
    </main>
  );
}
