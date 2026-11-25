import { analyseRide, buildSession, type RideFacts, workSteps } from "@coach/core";
import { useEffect, useMemo, useState } from "react";
import { cue } from "../cue";
import type { App } from "../state";
import { IconBack } from "../ui/Icons";

/** A synthetic 4 × 8 ride, so the analysis can be shown before real rides sync (labelled as sample). */
function sampleRide(ftp: number): { watts: number[]; laps: { startS: number; endS: number }[] } {
  const plan = buildSession("threshold-4x8");
  const reps = [1.056, 1.049, 1.036, 0.985].map((k) => Math.round(k * ftp));
  const watts: number[] = [];
  const laps: { startS: number; endS: number }[] = [];
  let r = 0;
  for (const b of plan.blocks) {
    const work = !/warm|cool/i.test(b.title ?? "");
    for (let i = 0; i < b.repeat; i++)
      for (const s of b.steps) {
        const isWork = work && (s.lowPct + s.highPct) / 2 >= 76 && s.durationS >= 8;
        const w = isWork ? reps[r++]! : Math.round(((s.lowPct + s.highPct) / 200) * ftp);
        if (isWork) laps.push({ startS: watts.length, endS: watts.length + s.durationS });
        for (let t = 0; t < s.durationS; t++) watts.push(w + Math.round(Math.sin(t / 7) * 6));
      }
  }
  return { watts, laps };
}

function verdict(f: RideFacts): { summary: string; insight: string; next: string } {
  const missed = f.reps.filter((r) => !r.inRange);
  const last = f.reps.at(-1);
  const first = f.reps[0];
  if (!f.hasPower) return { summary: "No power data, so there's no execution score for this ride.", insight: "Heart rate only.", next: "Check the power meter battery and zero-offset before the next key session." };
  if (missed.length === 0) return { summary: `Every rep landed in range, averaging ${Math.round(f.reps.reduce((t, r) => t + r.avgW, 0) / f.reps.length)} W.`, insight: `Reps varied by ${Math.round((f.repCv ?? 0) * 1000) / 10}%, which is even pacing.`, next: "Same targets next time; the plan steps up when you hit them twice." };
  return {
    summary: `${f.reps.length - missed.length} of ${f.plannedReps} reps in range. Rep ${missed[0]!.index + 1} came in at ${missed[0]!.avgW} W against a floor of ${missed[0]!.targetLowW} W.`,
    insight: first && last ? `You faded from ${first.avgW} W to ${last.avgW} W across the set, which usually means an over-eager first rep.` : "",
    next: first ? `Hold ${first.targetLowW} W for the first 2 minutes of each rep, then build.` : "",
  };
}

export function Debrief({ app, onBack }: { app: App; onBack: () => void }) {
  const ftp = app.settings.ftp;
  const facts = useMemo(() => {
    const ride = sampleRide(ftp);
    return analyseRide(ride, buildSession("threshold-4x8"), { ftp, maxHr: app.settings.maxHr });
  }, [ftp, app.settings.maxHr]);
  const score = facts.executionScore ?? 0;
  const [shown, setShown] = useState(0);
  const [rpe, setRpe] = useState(0);
  const v = verdict(facts);
  const reps = workSteps(buildSession("threshold-4x8")).length;

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return setShown(score);
    let raf = 0;
    const start = performance.now() + 200;
    const step = (now: number) => {
      const k = Math.max(0, Math.min(1, (now - start) / 1100));
      setShown(Math.round(score * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [score]);

  const lo = Math.round(ftp * 0.97);
  const hi = Math.round(ftp * 1.1);
  const pos = (w: number) => Math.max(0, Math.min(100, ((w - lo) / (hi - lo)) * 100));

  return (
    <main className="screen">
      <button className="btn press" style={{ alignSelf: "flex-start", minHeight: 44, background: "none", border: 0, color: "var(--muted)", padding: "0 12px 0 0" }} onClick={onBack}><IconBack /> Today</button>
      <div className="banner">Sample debrief from a simulated 4 × 8 at your FTP. Real debriefs appear here after each ride once your account is connected.</div>
      <div className="row" style={{ gap: 18 }}>
        <div className="ring" role="img" aria-label={`Execution score ${score} out of 100`} style={{ ["--p" as string]: score }}>
          <div><span className="mono" style={{ fontSize: 28, fontWeight: 700, lineHeight: 1 }}>{shown}</span><span className="small" style={{ fontSize: 11 }}>execution</span></div>
        </div>
        <div>
          <div className="eyebrow">Key session</div>
          <h1 className="h2">Threshold 4 × 8</h1>
          <div className="small">{reps} reps planned</div>
        </div>
      </div>
      <div className="card">
        <div className="section-head"><span className="section-title">Intervals</span><span className="small">Target {facts.reps[0]?.targetLowW}–{facts.reps[0]?.targetHighW} W</span></div>
        {facts.reps.map((r, i) => (
          <div key={r.index} style={{ display: "grid", gridTemplateColumns: "48px minmax(0,1fr) 66px", alignItems: "center", gap: 10 }}>
            <span className="small" style={{ fontSize: 14 }}>Rep {r.index + 1}</span>
            <div style={{ height: 24, position: "relative", background: "var(--inset)", borderRadius: 7 }}>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: `${pos(r.targetLowW)}%`, width: `${pos(r.targetHighW) - pos(r.targetLowW)}%`, background: "#1e3a4a", borderRadius: 5 }} />
              <div className="arrive" style={{ position: "absolute", top: 3, bottom: 3, width: 6, borderRadius: 3, background: r.inRange ? "var(--ok)" : "var(--warn)", left: `calc(${pos(r.avgW)}% - 3px)`, animationDelay: `${0.7 + i * 0.09}s` }} />
            </div>
            <span className="mono" style={{ fontWeight: 700, textAlign: "right", color: r.inRange ? "var(--ok)" : "var(--warn)" }}>{r.avgW} W</span>
          </div>
        ))}
      </div>
      <div className="inset" style={{ gap: 10 }}>
        <span className="inset-label">Coach's verdict</span>
        <p style={{ margin: 0 }}>{v.summary}</p>
        {v.insight && <p style={{ margin: 0, color: "var(--text-2)", fontSize: 14 }}><span className="tag" style={{ background: "var(--ok)", marginRight: 8 }}>Insight</span>{v.insight}</p>}
        {v.next && <p style={{ margin: 0, color: "var(--text-2)", fontSize: 14 }}><span className="tag" style={{ marginRight: 8 }}>Next time</span>{v.next}</p>}
        <span className="small">Every number above comes from the ride file.</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="section-head"><span className="section-title">How hard did it feel?</span>{rpe > 0 && <span className="small arrive" role="status" style={{ color: "var(--ok-soft)" }}>Saved</span>}</div>
        <div role="group" aria-label="Effort, 1 to 10" style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0,1fr))", gap: 6 }}>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button key={n} className="chip press mono" style={{ minHeight: 48, borderRadius: 12 }} aria-pressed={rpe === n} onClick={() => { cue(rpe ? "tick" : "confirm"); setRpe(n); }}>{n}</button>
          ))}
        </div>
      </div>
    </main>
  );
}
