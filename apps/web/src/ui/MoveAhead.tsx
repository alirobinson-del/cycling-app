// "I'm further on than this": the rider's own override for a plan that's behind them. Step 1 is what
// they've really been riding and which week to be in; step 2 shows the new fortnight against the
// present one and needs a tick before it can be confirmed. The server works out and checks both.

import { advanceOptions, closestOption } from "@coach/core";
import { useEffect, useMemo, useState } from "react";
import { confirmMove, type MoveLine, type MovePreview, previewMove, undoMove } from "../coachApi";
import { cue } from "../cue";
import { latestMove } from "../remote";
import { type App } from "../state";
import { Sheet } from "./Sheet";
import { Stepper } from "./Stepper";

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const lower = (s: string) => `${s[0]!.toLowerCase()}${s.slice(1)}`;
const OFFLINE = "Couldn't reach the server. Try again in a minute.";

export function MoveAhead({ app, onMessage }: { app: App; onMessage: (m: string) => void }) {
  const { derived, settings } = app;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ label: string; madeOn: string } | null>(null);
  const options = useMemo(() => advanceOptions(derived.ctx.healthFlags, derived.skeleton, derived.today, Boolean(settings.plan.eventDate)), [derived, settings.plan.eventDate]);
  useEffect(() => {
    if (app.auth === "signed_in") void latestMove().then(setLast).catch(() => undefined);
  }, [app.auth, derived.skeleton]);
  if (app.auth !== "signed_in" || (!options.length && !last)) return null;
  const undo = async () => {
    setBusy(true);
    try {
      const r = await undoMove();
      cue(r.ok ? "confirm" : "tick");
      if (r.ok) { setLast(null); await app.reload(); }
      onMessage(r.ok ? `You're back in the week you were in, and the next two weeks are worked out again. ${app.words.sync} to update your ${app.words.unit}.` : (r.message ?? "That couldn't be undone."));
    } catch {
      onMessage(OFFLINE);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {last && (
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="small">On {day(last.madeOn)} you moved ahead to {lower(last.label)}.</span>
          <button className="btn press" style={{ minHeight: 44, flexShrink: 0 }} disabled={busy} onClick={undo}>{busy ? "Undoing…" : "Undo"}</button>
        </div>
      )}
      {options.length > 0 && <button className="btn press" onClick={() => { cue("tick"); setOpen(true); }}>I'm further on than this</button>}
      {open && <MoveSheet app={app} options={options} onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); onMessage(m); }} />}
    </>
  );
}

function MoveSheet({ app, options, onClose, onDone }: { app: App; options: ReturnType<typeof advanceOptions>; onClose: () => void; onDone: (m: string) => void }) {
  const [hours, setHours] = useState(0);
  const [weeks, setWeeks] = useState(2);
  const [choice, setChoice] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [preview, setPreview] = useState<MovePreview | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const near = hours > 0 ? closestOption(options, hours) : null;
  const shown = all ? options : options.slice(0, 4);
  const req = { choice: choice ?? "", hours, weeks: hours > 0 ? weeks : 0 };

  const look = async () => {
    setBusy(true);
    setError(null);
    setSure(false);
    try {
      const r = await previewMove(req);
      if (r.ok && r.preview) { cue("tick"); setPreview(r.preview); } else { setPreview(null); setError(r.message ?? "That couldn't be worked out."); }
    } catch {
      setError(OFFLINE);
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await confirmMove({ ...req, stamp: preview!.stamp, declared: sure });
      if (r.ok) {
        cue("win");
        await app.reload();
        onDone(`Moved to ${lower(r.label ?? preview!.label)}. ${app.words.sync} to update your ${app.words.unit}.`);
        return;
      }
      setError(r.message ?? "The plan couldn't be moved.");
      if (r.changed) { setPreview(null); setSure(false); }
    } catch {
      setError(OFFLINE);
    } finally {
      setBusy(false);
    }
  };

  if (preview) {
    return (
      <Sheet key="check" title="Check before you move" subtitle="Step 2 of 2" onClose={onClose} footer={
        <div className="row">
          <button className="btn press" disabled={busy} onClick={() => { cue("tick"); setPreview(null); setError(null); }}>Back</button>
          <button className="btn primary press" style={{ flex: 1 }} disabled={busy || !sure} onClick={confirm}>{busy ? "Moving your plan…" : "Move my plan"}</button>
        </div>
      }>
        <span>From tomorrow you'd be in <strong>{lower(preview.label)}</strong>. Today stays as it is.</span>
        <table className="move-table">
          <thead><tr><th scope="col"><span className="sr-only">When</span></th><th scope="col">Now</th><th scope="col">After</th></tr></thead>
          <tbody>
            {(["Next 7 days", "The 7 after"] as const).map((name, i) => (
              <tr key={name}><th scope="row">{name}</th><td><Line l={preview.now[i]!} /></td><td className="after"><Line l={preview.then[i]!} /></td></tr>
            ))}
          </tbody>
        </table>
        {preview.firstHard && <span className="small" style={{ fontSize: 14 }}>First hard session: {preview.firstHard.name}, {day(preview.firstHard.date)}.</span>}
        {preview.cautions.length > 0 && (
          <div className="move-cautions" role="note">
            {preview.cautions.map((c) => <p key={c}>{c}</p>)}
          </div>
        )}
        <button role="checkbox" aria-checked={sure} className="option press" onClick={() => { cue("tick"); setSure(!sure); }}>
          <span className="tick-box" aria-hidden="true">{sure && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>}</span>
          <span style={{ flex: 1, fontWeight: 600 }}>{preview.declare}</span>
        </button>
        {error && <div className="warn-text" role="alert">{error}</div>}
        <span className="small">You can undo this from the Plan tab for two weeks.</span>
      </Sheet>
    );
  }
  return (
    <Sheet key="choose" title="Move ahead" subtitle="Step 1 of 2" onClose={onClose} footer={<button className="btn primary block press" disabled={!choice || busy} onClick={look}>{busy ? "Working it out…" : "See what changes"}</button>}>
      <section className="move-part">
        <h3 className="section-title">Riding the app hasn't seen</h3>
        <span className="small">Turbo rides you didn't upload, for example. It counts towards your fitness, so the plan starts from the right place.</span>
        <div>
          <Stepper label="Hours a week" value={hours} unit="h" step={0.5} min={0} max={20} onChange={setHours} />
          {hours > 0 && <Stepper label="For the last" value={weeks} unit={weeks === 1 ? "week" : "weeks"} step={1} min={1} max={6} onChange={setWeeks} />}
        </div>
      </section>
      <section className="move-part">
        <h3 className="section-title">Where you should be</h3>
        {hours > 0 && <span className="small" role="status">{near ? `${near.label} asks for about what you've been riding.` : `Even the next step asks for over ${Math.floor(hours * 1.1 * 2) / 2} h a week, more than you've been riding. You can still choose it.`}</span>}
        <div className="option-list" role="radiogroup" aria-label="Week to move to">
          {shown.map((o) => (
            <button key={o.id} role="radio" aria-checked={choice === o.id} className="option press" onClick={() => { cue("tick"); setChoice(o.id); }}>
              <span className="radio" aria-hidden="true" />
              <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ fontWeight: 600, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>{o.label}{near?.id === o.id && <span className="pill key">Closest to you</span>}</span>
                <span className="small">{o.detail}</span>
              </span>
            </button>
          ))}
        </div>
        {options.length > 4 && <button className="btn press" style={{ minHeight: 44 }} onClick={() => { cue("tick"); setAll(!all); }}>{all ? "Show fewer" : `Show all ${options.length} weeks`}</button>}
        {app.settings.plan.eventDate && <span className="small">Your block counts back from your race, so its weeks stay put. Only your return can move.</span>}
      </section>
      {error && <div className="warn-text" role="alert">{error}</div>}
    </Sheet>
  );
}

const Line = ({ l }: { l: MoveLine }) => <><span className="mono">{l.hours} h</span><span className="small">{l.keys === 0 ? "all easy" : `${l.keys} hard`}</span></>;
