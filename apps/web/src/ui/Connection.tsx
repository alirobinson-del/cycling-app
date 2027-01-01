import { type Device, DEVICE_WORDS } from "@coach/core";
import { useEffect, useState } from "react";
import { accountCall, type Connection } from "../account";
import { cue } from "../cue";
import { signOut } from "../remote";
import type { App } from "../state";
import { ClaudeKey } from "./ClaudeKey";
import { IconTick } from "./Icons";

const SETTINGS_URL = "https://intervals.icu/settings";

export function DeviceChips({ value, onPick }: { value: Device; onPick: (d: Device) => void }) {
  return (
    <div className="row" role="group" aria-label="Your bike computer">
      {(["garmin", "wahoo"] as const).map((d) => (
        <button key={d} type="button" className="chip press" aria-pressed={value === d} onClick={() => { cue("tick"); onPick(d); }}>{d === "garmin" ? "Garmin" : "Wahoo"}</button>
      ))}
    </div>
  );
}

/** The two switches in Intervals.icu that the app depends on, as they are right now. */
export function LinkChecks({ c, device }: { c: Connection; device: Device }) {
  const { service } = DEVICE_WORDS[device];
  const links = c.athlete?.links[device];
  if (!links) return null;
  const stravaOnly = !links.rides && (c.hidden ?? 0) > 0;
  const rows = [
    { ok: links.rides, yes: `Your rides come in from ${service}`, no: `Rides aren't coming in from ${service}`, fix: stravaOnly ? `They reach Intervals.icu through Strava, which doesn't let other apps read them. Connect ${service} there too.` : `In Intervals.icu settings, connect ${service} and switch on downloading activities.` },
    { ok: links.workouts, yes: `Workouts go out to your ${service}`, no: `Workouts aren't going to your ${service}`, fix: `In Intervals.icu settings, under ${service}, switch on uploading planned workouts.` },
  ];
  return (
    <ul className="checks">
      {rows.map((r) => (
        <li key={r.yes} className={r.ok ? "" : "todo"}>
          <span className="check-ico" aria-hidden="true">{r.ok ? <IconTick /> : "!"}</span>
          <span><span style={{ fontWeight: 600 }}>{r.ok ? r.yes : r.no}</span>{!r.ok && <span className="small" style={{ display: "block" }}>{r.fix}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

export const linksReady = (c: Connection, device: Device) => Boolean(c.athlete?.links[device].rides && c.athlete.links[device].workouts);

/** Paste the key from Intervals.icu. It goes straight to the server and is never shown again. */
export function KeyForm({ onConnected }: { onConnected: (c: Connection) => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await accountCall<Connection>({ action: "connect", key: key.trim() });
    setBusy(false);
    cue(r.ok ? "confirm" : "tick");
    if (!r.ok) return setError(r.message ?? "That didn't work. Try again.");
    setKey("");
    onConnected(r);
  };
  return (
    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <label className="small" htmlFor="icu-key">Your Intervals.icu API key</label>
      <input id="icu-key" className="field" type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="Paste it here" />
      {error && <span className="warn-text" role="alert">{error}</span>}
      <button className="btn primary press" type="submit" disabled={busy || !key.trim()}>{busy ? "Connecting…" : "Connect"}</button>
    </form>
  );
}

export const SettingsLink = ({ label = "Open Intervals.icu settings" }: { label?: string }) => <a className="btn press" href={SETTINGS_URL} target="_blank" rel="noreferrer">{label}</a>;

/** In Settings, for a guest rider: the state of their connection, and leaving. */
export function ConnectionSection({ app }: { app: App }) {
  const [c, setC] = useState<Connection | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [newKey, setNewKey] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const device = app.account?.device ?? "garmin";
  const check = () => accountCall<Connection>({ action: "status" }).then((r) => { if (r.ok) setC(r); setMsg(r.message ?? null); });
  useEffect(() => { void check(); }, []);
  const pick = async (d: Device) => {
    const r = await accountCall({ action: "device", device: d });
    if (!r.ok) return setMsg(r.message ?? "Couldn't save that. Try again.");
    app.setAccount((a) => (a ? { ...a, device: d } : a));
  };
  const remove = async () => {
    const r = await accountCall({ action: "delete" });
    if (!r.ok) return setMsg(r.message ?? "Couldn't delete the account. Try again.");
    await signOut();
  };
  return (
    <>
      <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span className="section-title">Bike computer and Intervals.icu</span>
        <DeviceChips value={device} onPick={pick} />
        {c?.connected && <LinkChecks c={c} device={device} />}
        {c && (!c.connected || newKey) ? <KeyForm onConnected={(x) => { setC(x); setNewKey(false); setMsg("Connected."); }} /> : null}
        {c?.connected && !newKey && (
          <div className="row">
            <button className="btn press" style={{ flex: 1 }} onClick={() => { cue("tick"); void check(); }}>Check again</button>
            <button className="btn press" style={{ flex: 1 }} onClick={() => setNewKey(true)}>Use a new key</button>
          </div>
        )}
        {msg && <span className="small" role="status">{msg}</span>}
      </section>
      <ClaudeKey app={app} />
      <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span className="section-title">Your data</span>
        <span className="small">Your training is kept apart from other riders'. The person who runs this app can't see it in the app, but they control the database it's stored in, so they could look it up there.</span>
        {leaving ? (
          <div className="card arrive">
            <span style={{ fontWeight: 600 }}>Delete your account and everything in it?</span>
            <span className="small">This can't be undone. Workouts already on your Intervals.icu calendar stay there until you remove them.</span>
            <div className="row">
              <button className="btn press" style={{ flex: 1 }} onClick={() => setLeaving(false)}>Keep it</button>
              <button className="btn press" style={{ flex: 1, color: "var(--hot)" }} onClick={remove}>Delete it</button>
            </div>
          </div>
        ) : <button className="btn press" onClick={() => setLeaving(true)}>Delete my account</button>}
      </section>
    </>
  );
}
