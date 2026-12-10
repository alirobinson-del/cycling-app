// Morning check-in and off-bike sessions on Today: the readiness inputs the rider gives directly.
// The check-in uses Intervals.icu's 1-4 scales (1 best, 3-4 poor) and is pre-filled from what
// Intervals.icu already has today (Garmin, Oura...), so on most mornings it's one tap to confirm.

import { addDays, KIND_NAMES, kindOfSport, LEG_LOAD_NAMES, type LegLoad } from "@coach/core";
import { useEffect, useState } from "react";
import type { CheckinField, ReadinessStatus } from "../coachApi";
import { cue } from "../cue";
import { type CrossRow, loadCrossTraining, saveCrossTraining } from "../remote";

const QUESTIONS: { field: CheckinField; label: string; answers: [string, string, string, string] }[] = [
  { field: "sleep", label: "Sleep", answers: ["Great", "Good", "Poor", "Very poor"] },
  { field: "soreness", label: "Legs", answers: ["Fresh", "A bit sore", "Sore", "Very sore"] },
  { field: "fatigue", label: "Energy", answers: ["High", "Normal", "Tired", "Exhausted"] },
  { field: "stress", label: "Stress", answers: ["Relaxed", "Normal", "Stressed", "Very"] },
  { field: "motivation", label: "Motivation", answers: ["Keen", "Normal", "Low", "None"] },
];

export function CheckinCard({ status, onSubmit }: { status: ReadinessStatus | null | undefined; onSubmit: (v: Partial<Record<CheckinField, number>>) => Promise<string | null> }) {
  const c = status?.checkin;
  const [values, setValues] = useState<Partial<Record<CheckinField, number>>>({});
  const [phase, setPhase] = useState<"idle" | "saving" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (c?.values) setValues(c.values); }, [c?.date, c?.done]);
  if (!c || (c.done && phase !== "done")) return null;
  if (phase === "done") return <div className="small arrive" role="status" style={{ color: "var(--ok-soft)" }}>Checked in. Readiness updated{status?.state ? `: ${status.state}` : ""}.</div>;
  const complete = QUESTIONS.every((q) => values[q.field]);
  const send = async () => {
    setPhase("saving");
    cue("confirm");
    const err = await onSubmit(values);
    setError(err);
    setPhase(err ? "idle" : "done");
  };
  const answered = QUESTIONS.filter((q) => values[q.field]).length;
  const summary = c.prefilled ? "Filled in from Intervals.icu. Tap to confirm." : answered ? `${answered} of 5 answered` : "Optional. Five taps on how you feel.";
  return (
    <article className={`checkin${open ? " open" : ""}`}>
      <button className="checkin-head press" aria-expanded={open} aria-controls="checkin-body" onClick={() => { cue("tick"); setOpen(!open); }}>
        <span className="checkin-pips" aria-hidden="true">
          {QUESTIONS.map((q) => <span key={q.field} className={values[q.field] ? "on" : ""} />)}
        </span>
        <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1, textAlign: "left" }}>
          <span style={{ fontWeight: 600 }}>Morning check-in</span>
          <span className="small">{summary}</span>
        </span>
        <svg className="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <div className="checkin-body" id="checkin-body">
        <div className="checkin-inner">
          <span className="small">It tells the plan how recovered you are, alongside HRV and how sessions feel.</span>
          {QUESTIONS.map((q) => (
            <div key={q.field} role="group" aria-label={q.label} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span className="small" style={{ fontWeight: 600 }}>{q.label}</span>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                {q.answers.map((a, i) => (
                  <button key={a} className="chip press" style={{ minHeight: 40 }} aria-pressed={values[q.field] === i + 1} onClick={() => { cue("tick"); setValues((v) => ({ ...v, [q.field]: i + 1 })); }}>{a}</button>
                ))}
              </div>
            </div>
          ))}
          {error && <span className="small" role="alert" style={{ color: "var(--bad, #e66)" }}>{error}</span>}
          <button className="btn primary block press" disabled={!complete || phase === "saving"} onClick={() => void send()}>{phase === "saving" ? "Saving…" : "Done"}</button>
        </div>
      </div>
    </article>
  );
}

/** Gym sessions, runs and swims from the last two days without an RPE: rate them and say how
 * hard they were on the legs, so the next rides are placed around them. */
export function OffBikeCard({ today, onChanged }: { today: string; onChanged: () => void }) {
  const [rows, setRows] = useState<CrossRow[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => { void loadCrossTraining(addDays(today, -1)).then(setRows); }, [today]);
  const open = rows.filter((r) => !r.rpe);
  if (!open.length) return saved ? <div className="small arrive" role="status" style={{ color: "var(--ok-soft)" }}>{saved}</div> : null;
  const r = open[0]!;
  const kind = kindOfSport(r.sport) ?? "other";
  const save = async (legLoad: LegLoad | null, value: number) => {
    cue("confirm");
    const err = await saveCrossTraining(r.id, { rpe: value, ...(legLoad ? { legLoad } : {}) });
    if (err) { setSaved(`Couldn't save: ${err}`); return; }
    setRows((x) => x.map((y) => (y.id === r.id ? { ...y, rpe: value } : y)));
    setSaved("Saved. The next days are re-checked around it.");
    onChanged();
  };
  return <OffBikeRow key={r.id} row={r} kindName={KIND_NAMES[kind]} today={today} onSave={save} />;
}

function OffBikeRow({ row, kindName, today, onSave }: { row: CrossRow; kindName: string; today: string; onSave: (l: LegLoad | null, rpe: number) => Promise<void> }) {
  const [value, setValue] = useState(0);
  const [legs, setLegs] = useState<LegLoad | null>(row.legLoad);
  return (
    <article className="card arrive" style={{ gap: 10 }}>
      <span className="inset-label">{kindName} {row.date === today ? "today" : "yesterday"}, {row.minutes} min</span>
      <span className="small" style={{ fontWeight: 600 }}>How hard was it? (1-10)</span>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6 }}>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button key={n} className="chip press mono" style={{ minHeight: 44 }} aria-pressed={value === n} onClick={() => { cue("tick"); setValue(n); }}>{n}</button>
        ))}
      </div>
      <span className="small" style={{ fontWeight: 600 }}>On your legs</span>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {(["heavy", "moderate", "light"] as const).map((l) => (
          <button key={l} className="chip press" aria-pressed={legs === l} onClick={() => { cue("tick"); setLegs(l); }}>{LEG_LOAD_NAMES[l]}</button>
        ))}
      </div>
      <button className="btn primary block press" disabled={!value} onClick={() => void onSave(legs, value)}>Save</button>
    </article>
  );
}
