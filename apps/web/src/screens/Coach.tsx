import { useState } from "react";
import { cue } from "../cue";
import type { App } from "../state";

/** The coach needs the Claude API and the server (M3). Until then this screen says so plainly. */
export function Coach({ app }: { app: App }) {
  const [draft, setDraft] = useState("");
  const week = app.derived.currentWeek;
  return (
    <main className="screen">
      <header>
        <div className="eyebrow">Blunt, evidence-led, reads your data</div>
        <h1 className="title">Coach</h1>
      </header>
      <div className="banner">The coach goes live once the server and your Anthropic key are connected. Every change it suggests will come as a before-and-after card that you accept or reject.</div>
      <div className="card" style={{ gap: 8 }}>
        <span className="section-title">What it will know today</span>
        <span className="small" style={{ fontSize: 14 }}>FTP {app.settings.ftp} W, {app.settings.weightKg} kg ({(app.settings.ftp / app.settings.weightKg).toFixed(2)} W/kg), week {week?.weekNo ?? 1} ({week?.type ?? "base"}), your next 14 days, gym days and events.</span>
      </div>
      <div className="row" style={{ flexWrap: "wrap" }}>
        {["My legs are wrecked", "Move Saturday to Sunday", "Am I on track?", "Explain this week"].map((c) => (
          <button key={c} className="chip press" onClick={() => { cue("tick"); setDraft(c); }}>{c}</button>
        ))}
      </div>
      <label className="row" style={{ minHeight: 50, borderRadius: 18, background: "var(--surface)", border: "1px solid var(--line-2)", padding: "0 16px" }}>
        <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Message the coach</span>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Message the coach" disabled style={{ flex: 1, background: "transparent", border: 0, fontSize: 16 }} />
      </label>
    </main>
  );
}
