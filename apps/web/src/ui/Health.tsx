// Off sick or injured, and coming back: one card on Today (and in Settings) that says what the plan
// is doing about it, and starts the graded return. The return itself is worked out on the server.

import { activeFlag, addDays, type ReturnAnswer, returnCheckDue, returnRamp, stageMinutes, stageOn } from "@coach/core";
import { useCallback, useEffect, useState } from "react";
import { answerReturnCheck, previewReturn, type ReturnCheck, returnCheck, type ReturnOutline, startReturn, type WeeklyReview, weeklyReview } from "../coachApi";
import { cue } from "../cue";
import { type App, sessionName } from "../state";
import { Sheet } from "./Sheet";

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const STATE = { ill: "You're off sick", injured: "You're off injured", pain: "You're resting a problem" } as const;
const WORK = ["Easy riding only", "One controlled hard session", "Two hard sessions"] as const;

export function HealthCard({ app, onMessage }: { app: App; onMessage: (m: string) => void }) {
  const { ctx, today, skeleton } = app.derived;
  const [open, setOpen] = useState(false);
  const flag = activeFlag(ctx.healthFlags);
  const ramp = returnRamp(ctx.healthFlags, today);
  // A week repeated from tomorrow (today was already ridden) shows as that week from now.
  const stage = stageOn(ramp, today) ?? (ramp ? 0 : null);
  if (flag) {
    return (
      <article className="card">
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="section-title">{STATE[flag.kind]}</span>
          <span className="small" style={{ fontSize: 14 }}>Your plan has been resting since {day(flag.startedAt)}. Nothing is planned, and no ride is scored, until you're ready.</span>
        </div>
        <button className="btn press" onClick={() => { cue("tick"); setOpen(true); }}>I'm ready to ride</button>
        {open && <ReturnSheet app={app} onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); onMessage(m); }} />}
      </article>
    );
  }
  if (!ramp || stage === null) return null;
  const s = ramp.stages[stage]!;
  return (
    <section className="return-strip" aria-label="Return to training">
      <div className="section-head">
        <span className="section-title">Easing back in</span>
        <span className="small">Week {stage + 1} of {ramp.stages.length}</span>
      </div>
      <div className="return-steps" aria-hidden="true">
        {ramp.stages.map((x, i) => <span key={i} className={i < stage ? "past" : i === stage ? "now" : ""} style={{ height: `${x.share * 100}%` }} />)}
      </div>
      <span className="small">{WORK[s.keys]}, up to {hours(stageMinutes(ramp, stage, skeleton))} by {weekday(addDays(ramp.from, stage * 7 + 6))}. If anything hurts, {app.hasAi ? "tell the coach" : "say so in Settings"}.</span>
      <a className="link-btn" href="#plan" style={{ alignSelf: "flex-start", textDecoration: "none" }}>Further on than this? Move ahead in Plan</a>
    </section>
  );
}

const hours = (min: number) => `${Math.round(min / 30) / 2} hours`;

function ReturnSheet({ app, onClose, onDone }: { app: App; onClose: () => void; onDone: (m: string) => void }) {
  const [outline, setOutline] = useState<ReturnOutline | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void previewReturn().then((r) => (r.ok ? setOutline(r.outline ?? null) : setError(r.message ?? "The return couldn't be worked out."))).catch(() => setError("Couldn't reach the server. Try again in a minute."));
  }, []);
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await startReturn();
      if (!r.ok) { setError(r.message ?? "The return couldn't be started."); return; }
      cue("win");
      await app.reload();
      onDone(`Your return has started. ${app.words.sync} to send the first rides to your ${app.words.unit}.`);
    } catch {
      setError("Couldn't reach the server. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="Start riding again" onClose={onClose} footer={<button className="btn primary block press" disabled={busy || outline === undefined} onClick={start}>{busy ? "Building your return…" : "Start my return"}</button>}>
      {outline === undefined && !error && <span className="small" role="status">Working out your return…</span>}
      {outline && (
        <ol className="return-weeks">
          {outline.weeks.map((w) => { const [name, rest] = [w.slice(0, w.indexOf(":")), w.slice(w.indexOf(":") + 2)]; return <li key={w}><strong>{name}</strong><span>{rest[0]!.toUpperCase()}{rest.slice(1)}</span></li>; })}
        </ol>
      )}
      {outline === null && <span>You were only off briefly, so your normal plan carries on.</span>}
      {outline && <span className="small" style={{ fontSize: 14 }}>Your training block moves on to make up for the weeks you missed. A race date stays where it is.</span>}
      <div className="banner">After a head injury, a broken bone, surgery, chest symptoms or a fever, get a doctor or physio to clear you first. This app can't judge that.</div>
      {error && <div className="warn-text" role="alert">{error}</div>}
    </Sheet>
  );
}

const ANSWERS: { id: ReturnAnswer; name: string; then: string }[] = [
  { id: "easy", name: "Easy", then: "Carry on" },
  { id: "right", name: "About right", then: "Carry on" },
  { id: "tough", name: "Tough", then: "Repeat the week" },
  { id: "hurt", name: "Something hurt", then: "Ease back a week" },
];

/** For three days after each week of a return: one tap on how it went, which decides what's next. */
export function ReturnCheckCard({ app, onMessage }: { app: App; onMessage: (m: string) => void }) {
  const { ctx, today } = app.derived;
  const [due, setDue] = useState<ReturnCheck | null>(null);
  const [busy, setBusy] = useState<ReturnAnswer | null>(null);
  const maybe = app.auth === "signed_in" && returnCheckDue(ctx.healthFlags, today, []) !== null;
  useEffect(() => {
    setDue(null);
    if (maybe) void returnCheck().then((r) => setDue(r.due)).catch(() => undefined);
  }, [maybe, today]);
  if (!due) return null;
  const answer = async (a: ReturnAnswer) => {
    setBusy(a);
    try {
      const r = await answerReturnCheck(a, due.end);
      cue(r.ok ? "confirm" : "tick");
      onMessage(`${r.message ?? "That couldn't be saved."}${r.changed ? ` ${app.words.sync} to update your ${app.words.unit}.` : ""}`);
      if (r.ok) setDue(null);
      if (r.changed) await app.reload();
    } catch {
      onMessage("Couldn't reach the server. Try again in a minute.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <article className="card arrive" aria-busy={busy !== null}>
      <div className="section-head">
        <span style={{ fontWeight: 700, fontSize: 17 }}>How did week {due.week} back go?</span>
        <span className="small">{due.week} of {due.weeks}</span>
      </div>
      <div className="return-answers">
        {ANSWERS.map((a) => (
          <button key={a.id} className="btn press" disabled={busy !== null} onClick={() => answer(a.id)}>
            <span>{a.name}</span>
            <span className="small">{busy === a.id ? "Saving…" : due.week === 1 && a.id === "hurt" ? "Repeat the week" : a.then}</span>
          </button>
        ))}
      </div>
    </article>
  );
}

const SEEN = "coach.review.seen";

/** Sunday evening to Wednesday: last week in one line, what it means, and at most one change to accept. */
export function ReviewCard({ app, onMessage }: { app: App; onMessage: (m: string) => void }) {
  const [review, setReview] = useState<WeeklyReview | null>(null);
  const [busy, setBusy] = useState(false);
  const signedIn = app.auth === "signed_in";
  useEffect(() => {
    if (signedIn) void weeklyReview().then((r) => setReview(r.review)).catch(() => undefined);
  }, [signedIn]);
  const close = useCallback(() => {
    if (review) try { localStorage.setItem(SEEN, review.weekEnd); } catch { /* private mode: it comes back next time */ }
    setReview(null);
  }, [review]);
  const seen = (() => { try { return localStorage.getItem(SEEN); } catch { return null; } })();
  if (!review || seen === review.weekEnd) return null;
  const age = (Date.parse(app.derived.today) - Date.parse(review.weekEnd)) / 86_400_000;
  if (age < 0 || age > 3) return null;
  const s = review.suggestion && review.suggestion.date > app.derived.today ? review.suggestion : undefined;
  const accept = async () => {
    if (!s) return;
    setBusy(true);
    const r = await app.trySwap(s.date, s.libraryId, s.params);
    setBusy(false);
    cue(r.error ? "tick" : "confirm");
    onMessage(r.error ?? `Changed to ${sessionName({ date: s.date, slot: "morning", libraryId: s.libraryId, params: s.params })}.`);
    if (!r.error) close();
  };
  return (
    <article className="card arrive">
      <div className="section-head">
        <span className="small">{age === 0 ? "This week" : "Last week"}</span>
        <span className="small mono">{review.hours} of {review.plannedHours} h{review.keysPlanned ? `, ${review.keysDone}/${review.keysPlanned} hard` : ""}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={{ fontWeight: 700, fontSize: 17 }}>{review.headline}</span>
        <span style={{ fontSize: 14, color: "var(--text-2)" }}>{review.detail}</span>
        {s && <span style={{ fontSize: 14, marginTop: 4 }}>{s.text}?</span>}
      </div>
      <div className="row">
        {s && <button className="btn primary press" style={{ flex: 1, minHeight: 46 }} disabled={busy} onClick={accept}>{busy ? "Changing…" : "Change it"}</button>}
        <button className="btn press" style={{ flex: 1, minHeight: 46 }} onClick={() => { cue("tick"); close(); }}>{s ? "Leave it" : "Got it"}</button>
      </div>
    </article>
  );
}
