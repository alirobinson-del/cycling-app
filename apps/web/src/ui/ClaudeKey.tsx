import { useEffect, useRef, useState } from "react";
import { accountCall } from "../account";
import { cue } from "../cue";
import type { App } from "../state";
import { Stepper } from "./Stepper";

const KEYS_URL = "https://platform.claude.com/settings/keys";
interface Claude { ownClaude: boolean; capGbp: number; spentGbp: number }

/** Optional, for a guest rider: coach chat and AI planning on their own Claude account. */
export function ClaudeKey({ app }: { app: App }) {
  const on = Boolean(app.account?.ownClaude);
  const [c, setC] = useState<Claude | null>(null);
  const [cap, setCap] = useState(5);
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    void accountCall<Claude>({ action: "claude" }).then((r) => { if (r.ok) { setC(r); setCap(r.capGbp); } });
  }, [on]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const r = await accountCall({ action: "claude-key", key: key.trim(), capGbp: cap });
    setBusy(false);
    cue(r.ok ? "confirm" : "tick");
    if (!r.ok) return setMsg(r.message ?? "Couldn't save the key. Try again.");
    setKey("");
    setOpen(false);
    setMsg("Key saved. Coach is now in the bar below.");
    app.setAccount((a) => (a ? { ...a, ownClaude: true } : a));
  };
  const changeCap = (v: number) => {
    setCap(v);
    if (!on) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void accountCall({ action: "claude-cap", capGbp: v }).then((r) => setMsg(r.ok ? "Limit saved." : (r.message ?? "Couldn't save the limit. Try again."))), 600);
  };
  const remove = async () => {
    const r = await accountCall({ action: "claude-remove" });
    if (!r.ok) return setMsg(r.message ?? "Couldn't remove the key. Try again.");
    cue("tick");
    setMsg("Key removed.");
    app.setAccount((a) => (a ? { ...a, ownClaude: false } : a));
  };

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <span className="section-title">Your own Claude key</span>
      <span className="small">{on ? `On. About £${(c?.spentGbp ?? 0).toFixed(2)} used this month.` : "Optional. Adds coach chat, written ride comments and a weekly plan designed by Claude, paid for by your own Claude account."}</span>
      {on && !open && (
        <>
          <Stepper label="Monthly limit" value={cap} unit="£" step={1} min={1} max={15} onChange={changeCap} />
          <div className="row">
            <button className="btn press" style={{ flex: 1 }} onClick={() => { setMsg(null); setOpen(true); }}>Replace key</button>
            <button className="btn press" style={{ flex: 1 }} onClick={remove}>Remove key</button>
          </div>
        </>
      )}
      {!on && !open && <button className="btn press" onClick={() => { cue("tick"); setMsg(null); setOpen(true); }}>Use my own Claude key</button>}
      {open && (
        <form className="card arrive" onSubmit={save}>
          <span className="small">You need a Claude Console account with credit on it. A Claude subscription, such as Pro, doesn't cover this.</span>
          <a className="btn press" href={KEYS_URL} target="_blank" rel="noreferrer">Get a key from Claude Console</a>
          <label className="small" htmlFor="claude-key">Your Claude API key</label>
          <input id="claude-key" className="field" type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="Starts with sk-ant-" />
          {!on && <Stepper label="Monthly limit" value={cap} unit="£" step={1} min={1} max={15} onChange={changeCap} />}
          <span className="small">At the limit, the AI stops and your plan carries on without it. It's worked out from estimated costs, so set a spend limit in Claude Console too. Your messages and training data go to Claude under your account. The key is stored encrypted and never shown again.</span>
          <div className="row">
            <button className="btn press" type="button" onClick={() => { setOpen(false); setKey(""); setMsg(null); }}>Cancel</button>
            <button className="btn primary press" type="submit" style={{ flex: 1 }} disabled={busy || !key.trim()}>{busy ? "Checking…" : "Save key"}</button>
          </div>
        </form>
      )}
      {msg && <span className="small" role="status">{msg}</span>}
    </section>
  );
}
