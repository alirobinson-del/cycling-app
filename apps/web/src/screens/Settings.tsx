import { useEffect, useState } from "react";
import { requestReplan, testPush } from "../coachApi";
import { addDays } from "@coach/core";
import { cue } from "../cue";
import { todayLocal } from "../state";
import { layoutDebugOn, toggleLayoutDebug } from "../layoutDebug";
import { activeHealthFlags, clearHealth, flagHealth, type HealthFlagRow, signOut } from "../remote";
import type { App } from "../state";
import { disablePush, enablePush, pushEnabled, pushSupported } from "../push";
import { IconBack } from "../ui/Icons";

function Stepper({ label, value, unit, step, min, max, onChange }: { label: string; value: number; unit: string; step: number; min: number; max: number; onChange: (v: number) => void }) {
  const set = (v: number) => { if (v >= min && v <= max) { cue("tick"); onChange(Math.round(v * 10) / 10); } };
  return (
    <div className="list-row" style={{ cursor: "default" }}>
      <span style={{ flex: 1, fontWeight: 600 }}>{label}</span>
      <button className="btn press" style={{ width: 44, minHeight: 44, padding: 0 }} aria-label={`Lower ${label}`} onClick={() => set(value - step)}>−</button>
      <span className="mono" aria-live="polite" style={{ width: 72, textAlign: "center" }}>{value} {unit}</span>
      <button className="btn press" style={{ width: 44, minHeight: 44, padding: 0 }} aria-label={`Raise ${label}`} onClick={() => set(value + step)}>+</button>
    </div>
  );
}

export function Settings({ app, onBack }: { app: App; onBack: () => void }) {
  const { settings, update } = app;
  const [flags, setFlags] = useState<HealthFlagRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const signedIn = app.auth === "signed_in";
  const [push, setPush] = useState(false);
  useEffect(() => {
    if (signedIn) void activeHealthFlags().then(setFlags);
    void pushEnabled().then(setPush);
  }, [signedIn]);
  const togglePush = async () => {
    if (push) {
      await disablePush();
      setPush(false);
      cue("tick");
      return;
    }
    const err = await enablePush();
    setMsg(err ?? "Notifications on: debriefs after rides, plan changes, and FTP test results.");
    setPush(!err);
    cue(err ? "tick" : "confirm");
  };

  const unwell = async (kind: HealthFlagRow["kind"]) => {
    const err = await flagHealth(kind, app.derived.today);
    if (err) return setMsg(err);
    cue("confirm");
    setFlags(await activeHealthFlags());
    setMsg("Logged. Load increases and FTP rises are paused, and your plan is being made easier.");
    void requestReplan().catch(() => undefined);
  };
  const cleared = async () => {
    const err = await clearHealth(app.derived.today);
    if (err) return setMsg(err);
    cue("win");
    setFlags([]);
    setMsg("Cleared. The plan eases you back in: an easy first ride, then a lighter key session.");
    void requestReplan().catch(() => undefined);
  };

  return (
    <main className="screen">
      <button className="btn press" style={{ alignSelf: "flex-start", minHeight: 44, background: "none", border: 0, color: "var(--muted)", padding: "0 12px 0 0" }} onClick={onBack}><IconBack /> Today</button>
      <h1 className="title">Settings</h1>

      <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="section-title">You</span>
        <Stepper label="FTP" value={settings.ftp} unit="W" step={1} min={150} max={550} onChange={(v) => update((s) => ({ ...s, ftp: v }))} />
        <Stepper label="Weight" value={settings.weightKg} unit="kg" step={0.5} min={45} max={140} onChange={(v) => update((s) => ({ ...s, weightKg: v, weightConfirmed: true }))} />
        <Stepper label="Max heart rate" value={settings.maxHr} unit="bpm" step={1} min={140} max={220} onChange={(v) => update((s) => ({ ...s, maxHr: v }))} />
        <span className="small">FTP normally updates itself from tests and hard efforts, with your OK. Change it here only to correct it.</span>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="section-title">Riding not on Intervals.icu</span>
        <Stepper label="Hours a week" value={settings.untrackedHours} unit="h" step={1} min={0} max={20} onChange={(v) => update((s) => ({ ...s, untrackedHours: v, untrackedUntil: addDays(todayLocal(), 28) }))} />
        <span className="small">
          If rides haven't been syncing, tell the planner roughly how much you've been riding (mostly easy). It fills the gaps in your history and sets a fitness floor, so the plan isn't built for someone coming back from a break.
          {settings.untrackedHours > 0 && settings.untrackedUntil ? ` Counts until ${new Date(`${settings.untrackedUntil}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}, by when your synced rides take over.` : ""}
        </span>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="section-title">Health</span>
        {flags.length > 0 ? (
          <div className="card">
            <span>Logged as {flags[0]!.kind} since {flags[0]!.started_at}. Load increases are paused.</span>
            <button className="btn primary press" onClick={cleared}>I'm cleared to train</button>
          </div>
        ) : (
          <div className="row" style={{ flexWrap: "wrap" }}>
            <button className="chip press" disabled={!signedIn} onClick={() => unwell("ill")}>I'm ill</button>
            <button className="chip press" disabled={!signedIn} onClick={() => unwell("injured")}>I'm injured</button>
            <button className="chip press" disabled={!signedIn} onClick={() => unwell("pain")}>Something hurts</button>
          </div>
        )}
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="section-title">App</span>
        <div className="list-row" style={{ cursor: "default" }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600 }}>Notifications</div>
            <div className="small">{pushSupported() ? "Debrief ready, plan changed, FTP result" : "Install the app on your Home Screen first"}</div>
          </div>
          <button className="chip press" aria-pressed={push} disabled={!signedIn || !pushSupported()} onClick={togglePush}>{push ? "On" : "Off"}</button>
        </div>
        {push && <button className="btn press" onClick={async () => { const r = await testPush().catch((e: Error) => ({ ok: false, message: e.message })); setMsg(r.message ?? null); cue("tick"); }}>Send a test notification</button>}
        <div className="list-row" style={{ cursor: "default" }}>
          <span style={{ flex: 1, fontWeight: 600 }}>Sounds</span>
          <button className="chip press" aria-pressed={settings.sound} onClick={() => update((s) => ({ ...s, sound: !s.sound }))}>{settings.sound ? "On" : "Off"}</button>
        </div>
        <div className="list-row" style={{ cursor: "default" }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600 }}>Screen measurements</div>
            <div className="small">For fixing layout on this phone</div>
          </div>
          <button className="chip press" aria-pressed={layoutDebugOn()} onClick={toggleLayoutDebug}>{layoutDebugOn() ? "On" : "Off"}</button>
        </div>
        {signedIn && <button className="btn press" onClick={async () => { await signOut(); }}>Sign out</button>}
      </section>
      {msg && <div className="banner arrive" role="status">{msg}</div>}
    </main>
  );
}
