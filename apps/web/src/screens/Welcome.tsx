import { addDays, type Device, type GoalType, recommendHours, suggestRiderType, weekStart } from "@coach/core";
import { useEffect, useState } from "react";
import { accountCall, type Connection } from "../account";
import { cue } from "../cue";
import { isInstalledApp, loadPlanned, signOut } from "../remote";
import { type App, type Settings, todayLocal } from "../state";
import { DeviceChips, KeyForm, LinkChecks, linksReady, SettingsLink } from "../ui/Connection";
import { RiderChoice } from "../ui/RiderType";
import { Stepper } from "../ui/Stepper";
import { GOALS } from "./Plan";
import { goalName } from "./Today";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const STEPS = ["Connect", "Your numbers", "Kind of rider", "Goal and week"];

/** First sign-in: connect Intervals.icu, check the numbers it holds, pick a goal and a week. */
export function Welcome({ app }: { app: App }) {
  const [step, setStep] = useState(0);
  const [c, setC] = useState<Connection | null>(null);
  const [device, setDevice] = useState<Device>(app.account?.device ?? "garmin");
  const [checking, setChecking] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [s, setS] = useState<Settings>(() => ({ ...app.settings, ftp: 200, weightKg: 75, maxHr: 185, week: [0, 60, 60, 60, 0, 120, 120] }));
  const [building, setBuilding] = useState(false);
  const [phase, setPhase] = useState<"setup" | "ready" | "waiting">("setup");

  const got = (x: Connection) => {
    setC(x);
    if (x.device) setDevice(x.device);
    const a = x.athlete;
    if (a) setS((v) => ({ ...v, ...(a.ftp ? { ftp: Math.min(550, Math.max(100, a.ftp)) } : {}), ...(a.weightKg ? { weightKg: Math.min(150, Math.max(40, Math.round(a.weightKg * 2) / 2)) } : {}), ...(a.maxHr ? { maxHr: Math.min(220, Math.max(140, a.maxHr)) } : {}) }));
  };
  const check = async () => {
    setChecking(true);
    const r = await accountCall<Connection>({ action: "status" });
    setChecking(false);
    setMsg(r.message ?? null);
    if (r.ok) got(r);
    else setC((x) => x ?? { connected: false });
  };
  useEffect(() => { void check(); }, []);
  // Coming back from Intervals.icu's settings: look again without being asked.
  useEffect(() => {
    if (step !== 0 || !c?.connected || linksReady(c, device)) return;
    const again = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [step, c, device]);

  const go = (n: number) => { cue("tick"); setMsg(null); setStep(n); document.querySelector(".screen")?.scrollTo(0, 0); };
  const pick = async (d: Device) => {
    setDevice(d);
    const r = await accountCall({ action: "device", device: d });
    if (!r.ok) setMsg(r.message ?? "Couldn't save that. Try again.");
  };
  const weekly = s.week.reduce((t, m) => t + m, 0) / 60;
  const build = async () => {
    setBuilding(true);
    setMsg(null);
    const r = recommendHours(s.plan.goal);
    const hours = Math.round(Math.max(4, Math.min(r.high, weekly)));
    const err = await app.finishSetup({ ...s, weightConfirmed: true, plan: { goal: s.plan.goal, hours, start: weekStart(todayLocal()) }, ...(s.untrackedHours ? { untrackedUntil: addDays(todayLocal(), 28) } : {}) });
    if (err) {
      setBuilding(false);
      return setMsg(err);
    }
    // The server reads six weeks of rides first, so this usually takes under a minute.
    let found = false;
    for (let i = 0; i < 30 && !found; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      found = Boolean((await loadPlanned(todayLocal(), addDays(todayLocal(), 13)))?.length);
    }
    cue("win");
    setPhase(found ? "ready" : "waiting");
  };

  if (phase !== "setup") return <AllSet app={app} ready={phase === "ready"} />;
  if (!c) return <main className="screen" aria-busy="true" />;
  const ridden = Math.max(c.hours ?? 0, s.untrackedHours);
  const suggested = suggestRiderType(ridden, s.ftp / s.weightKg);
  const rider = s.rider ?? { type: suggested, approach: "balanced" as const, setOn: todayLocal() };
  const few = c.connected && (c.rides ?? 0) < 4;
  return (
    <main className="screen no-tabs">
      <header style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="row" role="img" aria-label={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`} style={{ gap: 6 }}>
          {STEPS.map((x, i) => <span key={x} style={{ flex: 1, height: 5, borderRadius: 3, background: i <= step ? "var(--accent)" : "var(--line-2)" }} />)}
        </div>
        <h1 className="title">{["Connect your rides", "Check your numbers", "What kind of rider are you?", "Your goal and week"][step]}</h1>
      </header>

      {step === 0 && !c.connected && (
        <>
          <p style={{ margin: 0, color: "var(--text-2)" }}>Coach works through your Intervals.icu account: your rides come in from there, and your workouts go out through it.</p>
          <ol className="steps">
            <li><span>Open Intervals.icu settings and sign in.</span><SettingsLink /></li>
            <li>Scroll right down to <b>Developer Settings</b>.</li>
            <li>Under <b>API key</b>, show the key (or make one) and copy it.</li>
            <li><span>Come back here and paste it.</span><KeyForm onConnected={got} /></li>
          </ol>
          <span className="small">The key is stored encrypted and never shown again. It only lets Coach use your Intervals.icu account, and you can cancel it there whenever you like.</span>
        </>
      )}
      {step === 0 && c.connected && (
        <>
          <div className="card arrive">
            <span className="section-title">Your bike computer</span>
            <DeviceChips value={device} onPick={pick} />
            <LinkChecks c={c} device={device} />
            {!linksReady(c, device) && (
              <>
                <SettingsLink label="Fix it in Intervals.icu" />
                <button className="btn press" disabled={checking} onClick={check}>{checking ? "Checking…" : "Check again"}</button>
              </>
            )}
          </div>
          <button className={`btn block press${linksReady(c, device) ? " primary" : ""}`} onClick={() => go(1)}>{linksReady(c, device) ? "Continue" : "Carry on and fix it later"}</button>
        </>
      )}

      {step === 1 && (
        <>
          <p style={{ margin: 0, color: "var(--text-2)" }}>{c.athlete?.ftp ? "These came from Intervals.icu. Every target is set from them, so change any that are wrong." : "Intervals.icu doesn't have your FTP, so this is a starting guess. Put in your best estimate: the plan tests it within a few weeks."}</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <Stepper label="FTP" value={s.ftp} unit="W" step={5} min={100} max={550} onChange={(v) => setS({ ...s, ftp: v })} />
            <Stepper label="Weight" value={s.weightKg} unit="kg" step={0.5} min={40} max={150} onChange={(v) => setS({ ...s, weightKg: v })} />
            <Stepper label="Max heart rate" value={s.maxHr} unit="bpm" step={1} min={140} max={220} onChange={(v) => setS({ ...s, maxHr: v })} />
          </div>
          {few && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span className="small" style={{ fontSize: 14 }}>Coach can only see {c.rides ? `${c.rides} recent ${c.rides === 1 ? "ride" : "rides"}` : "no recent rides"}. Roughly how much have you been riding?</span>
              <Stepper label="Hours a week" value={s.untrackedHours} unit="h" step={1} min={0} max={20} onChange={(v) => setS({ ...s, untrackedHours: v })} />
            </div>
          )}
          <Nav back={() => go(0)} next={() => go(2)} />
        </>
      )}

      {step === 2 && (
        <>
          <p style={{ margin: 0, color: "var(--text-2)" }}>This sets how much your plan asks for. Hours build from what you really ride, up to the time you have.</p>
          <RiderChoice type={rider.type} approach={rider.approach} suggested={suggested} onType={(type) => setS({ ...s, rider: { ...rider, type } })} onApproach={(approach) => setS({ ...s, rider: { ...rider, approach } })} />
          <span className="small">Not sure? Pick the lower one. The app says when you've outgrown it.</span>
          <Nav back={() => go(1)} next={() => { setS({ ...s, rider }); go(3); }} />
        </>
      )}

      {step === 3 && (
        <>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="section-title">What are you training for?</span>
            <div className="row" style={{ flexWrap: "wrap" }}>
              {GOALS.map((g) => <button key={g.goal} className="chip press" aria-pressed={s.plan.goal === g.goal} onClick={() => { cue("tick"); setS({ ...s, plan: { ...s.plan, goal: g.goal as GoalType } }); }}>{goalName(g.goal)}</button>)}
            </div>
            <span className="small">{GOALS.find((g) => g.goal === s.plan.goal)?.blurb}</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="section-head"><span className="section-title">Time you can ride</span><span className="small mono">{weekly.toFixed(1)} h a week</span></div>
            {DAYS.map((d, i) => <Stepper key={d} label={d} value={s.week[i]!} unit="min" step={15} min={0} max={360} onChange={(v) => setS({ ...s, week: s.week.map((m, j) => (j === i ? v : m)) })} />)}
            <span className="small">The most you'd have on a normal week, not a promise. Any day can be changed later. Add gym days and races in Plan setup.</span>
          </div>
          <Nav back={() => go(2)} next={build} label={building ? "Building your plan…" : "Build my plan"} busy={building || weekly < 2} />
          {weekly < 2 && <span className="warn-text">Give it at least 2 hours a week to work with.</span>}
          {building && <span className="small" role="status">Reading your recent rides, then planning the next two weeks. This can take a minute.</span>}
        </>
      )}
      {msg && <span className="warn-text" role="alert">{msg}</span>}
      {step === 0 && <button className="btn press" style={{ background: "none", border: 0, color: "var(--muted)" }} onClick={() => void signOut()}>Finish later and sign out</button>}
    </main>
  );
}

function Nav({ back, next, label = "Continue", busy = false }: { back: () => void; next: () => void; label?: string; busy?: boolean }) {
  return (
    <div className="row">
      <button className="btn press" onClick={back}>Back</button>
      <button className="btn primary press" style={{ flex: 1 }} disabled={busy} onClick={next}>{label}</button>
    </div>
  );
}

/** The end of setup: on to the home screen, where the app lives from now on. */
function AllSet({ app, ready }: { app: App; ready: boolean }) {
  const done = () => { cue("confirm"); app.setNeedsSetup(false); };
  const iphone = /iPhone|iPad/.test(navigator.userAgent);
  return (
    <main className="screen no-tabs" style={{ justifyContent: "center" }}>
      <h1 className="title">{ready ? "Your plan is ready" : "Your plan is on its way"}</h1>
      <p style={{ margin: 0, color: "var(--text-2)" }}>{ready ? `The next two weeks are planned, and this week's workouts are on their way to your ${app.words.unit}. ${app.words.sync} to fetch them.` : "It's taking longer than usual. It will appear in the app by itself in the next few minutes."}</p>
      {!isInstalledApp() && (
        <div className="card">
          <span className="section-title">Last step: put Coach on your Home Screen</span>
          <ol className="steps">
            {iphone ? <><li>In Safari, tap the <b>Share</b> button.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li></> : <><li>Open your browser's <b>menu</b>.</li><li>Choose <b>Add to Home screen</b> or <b>Install app</b>.</li></>}
            <li>Open Coach from there and sign in with the email and password you chose. You'll stay signed in.</li>
          </ol>
        </div>
      )}
      <button className={`btn block press${isInstalledApp() ? " primary" : ""}`} onClick={done}>{isInstalledApp() ? "See my plan" : "Stay in the browser for now"}</button>
    </main>
  );
}
