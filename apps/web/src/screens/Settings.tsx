import { useEffect, useState } from "react";
import { HealthCard } from "../ui/Health";
import { requestReplan, testPush } from "../coachApi";
import { activeFlag, addDays, APPROACH_TEXT, RIDER_TYPE_TEXT } from "@coach/core";
import { cue } from "../cue";
import { todayLocal } from "../state";
import { flagHealth, type HealthKind, signOut } from "../remote";
import type { App } from "../state";
import { disablePush, enablePush, pushEnabled, pushSupported } from "../push";
import { ConnectionSection } from "../ui/Connection";
import { IconBack } from "../ui/Icons";
import { Riders } from "../ui/Riders";
import { RiderTypeSheet } from "../ui/RiderType";
import { Stepper } from "../ui/Stepper";

export function Settings({ app, onBack }: { app: App; onBack: () => void }) {
  const { settings, update } = app;
  const [msg, setMsg] = useState<string | null>(null);
  const signedIn = app.auth === "signed_in";
  const [typeOpen, setTypeOpen] = useState(false);
  const [push, setPush] = useState(false);
  useEffect(() => {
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

  const unwell = async (kind: HealthKind) => {
    const err = await flagHealth(kind, app.derived.today);
    if (err) return setMsg(err);
    cue("confirm");
    app.refreshPlan();
    setMsg("Logged. Your plan is resting until you say you're ready.");
    void requestReplan().then(() => app.watchPlan()).catch(() => undefined);
  };
  return (
    <main className="screen">
      <button className="btn press" style={{ alignSelf: "flex-start", minHeight: 44, background: "none", border: 0, color: "var(--muted)", padding: "0 12px 0 0" }} onClick={onBack}><IconBack /> Today</button>
      <h1 className="title">Settings</h1>

      <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="section-title">You</span>
        <Stepper label="FTP" value={settings.ftp} unit="W" step={1} min={100} max={550} onChange={(v) => update((s) => ({ ...s, ftp: v }))} />
        <Stepper label="Weight" value={settings.weightKg} unit="kg" step={0.5} min={40} max={150} onChange={(v) => update((s) => ({ ...s, weightKg: v, weightConfirmed: true }))} />
        <Stepper label="Max heart rate" value={settings.maxHr} unit="bpm" step={1} min={140} max={220} onChange={(v) => update((s) => ({ ...s, maxHr: v }))} />
        <Stepper label={settings.birthYear ? "Year of birth" : "Year of birth (not set)"} value={settings.birthYear ?? 1985} unit="" step={1} min={1930} max={2012} onChange={(v) => update((s) => ({ ...s, birthYear: v }))} />
        <span className="small">FTP normally updates itself from tests and hard efforts, with your OK. Change it here only to correct it.</span>
      </section>

      {signedIn && (
        <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="section-title">How your plan builds</span>
          <div className="list-row" style={{ cursor: "default" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{settings.rider ? `${RIDER_TYPE_TEXT[settings.rider.type].name}, ${APPROACH_TEXT[settings.rider.approach].name.toLowerCase()} build` : "Kind of rider not chosen"}</div>
              <div className="small">{settings.rider ? RIDER_TYPE_TEXT[settings.rider.type].plan : "Your plan fills all the time you have until you choose"}</div>
            </div>
            <button className="chip press" onClick={() => { cue("tick"); setTypeOpen(true); }}>{settings.rider ? "Change" : "Choose"}</button>
          </div>
          {typeOpen && <RiderTypeSheet app={app} onClose={() => setTypeOpen(false)} onDone={(m) => { setTypeOpen(false); setMsg(m); }} />}
        </section>
      )}

      <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="section-title">Riding not on Intervals.icu</span>
        <Stepper label="Hours a week" value={settings.untrackedHours} unit="h" step={1} min={0} max={20} onChange={(v) => update((s) => ({ ...s, untrackedHours: v, untrackedUntil: addDays(todayLocal(), 28) }))} />
        <span className="small">
          If rides haven't been syncing, tell the planner roughly how much you've been riding (mostly easy). It fills the gaps in your history and gives the plan a realistic starting fitness. Once rides sync, they take over.
          {settings.untrackedHours > 0 && settings.untrackedUntil ? ` Counts until ${new Date(`${settings.untrackedUntil}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}, by when your synced rides take over.` : ""}
        </span>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="section-title">Health</span>
        {activeFlag(app.derived.ctx.healthFlags) ? (
          <HealthCard app={app} onMessage={setMsg} />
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
        {signedIn && <button className="btn press" onClick={async () => { await disablePush().catch(() => undefined); await signOut(); }}>Sign out</button>}
      </section>
      {signedIn && app.account && (app.account.isOwner ? <Riders /> : <ConnectionSection app={app} />)}
      {msg && <div className="banner arrive" role="status">{msg}</div>}
    </main>
  );
}
