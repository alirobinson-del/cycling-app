import { analyseRide, buildSession, LIBRARY_BY_ID, type RideFacts } from "@coach/core";
import { useEffect, useMemo, useState } from "react";
import { cue } from "../cue";
import { loadRides, type RideRow, saveRpe } from "../remote";
import { type App, dayLabel } from "../state";
import { IconBack } from "../ui/Icons";

/** A synthetic 4 × 8, shown only until real rides sync (clearly labelled as a sample). */
function sampleFacts(ftp: number, maxHr: number): RideFacts {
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
  return analyseRide({ watts, laps }, plan, { ftp, maxHr });
}

function rulesText(f: RideFacts) {
  const missed = f.reps.filter((r) => !r.inRange);
  if (!f.hasPower) return { summary: "No power data, so no execution score for this ride.", insight: "Heart rate only.", nextTime: "Check the power meter before the next key session." };
  if (!f.plannedReps) return { summary: `${Math.round(f.durationS / 60)} minutes at ${f.avgW} W average.`, insight: f.decouplingPct !== undefined ? `Heart rate drifted ${f.decouplingPct}% against power.` : "Credited for the time and load it added.", nextTime: "Keep easy days genuinely easy." };
  const first = f.reps[0];
  const last = f.reps.at(-1);
  if (missed.length === 0) return { summary: `All ${f.plannedReps} reps in range.`, insight: "Even pacing.", nextTime: "Same targets next time." };
  return { summary: `${f.reps.length - missed.length} of ${f.plannedReps} reps in range.`, insight: first && last ? `You faded from ${first.avgW} W to ${last.avgW} W across the set.` : "", nextTime: first ? `Hold ${first.targetLowW} W for the first two minutes of each rep, then build.` : "" };
}

function useCountUp(target: number) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return setShown(target);
    let raf = 0;
    const start = performance.now() + 200;
    const step = (now: number) => {
      const k = Math.max(0, Math.min(1, (now - start) / 1100));
      setShown(Math.round(target * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return shown;
}

function RideDetail({ title, subtitle, facts, verdict, rpe, onRpe, ftp }: { title: string; subtitle: string; facts: RideFacts; verdict: { summary: string; insight: string; nextTime: string }; rpe: number; onRpe: (n: number) => void; ftp: number }) {
  const score = facts.executionScore;
  const shown = useCountUp(score ?? 0);
  const lo = Math.round(ftp * 0.95);
  const hi = Math.round(ftp * 1.15);
  const pos = (w: number) => Math.max(0, Math.min(100, ((w - lo) / (hi - lo)) * 100));
  return (
    <>
      <div className="row" style={{ gap: 18 }}>
        {score !== undefined ? (
          <div className="ring" key={title} role="img" aria-label={`Session score ${(score / 10).toFixed(1)} out of 10`} style={{ ["--p" as string]: score }}>
            <div><span className="mono" style={{ fontSize: 28, fontWeight: 700, lineHeight: 1 }}>{(shown / 10).toFixed(1)}</span><span className="small" style={{ fontSize: 11 }}>out of 10</span></div>
          </div>
        ) : (
          <div className="ring" style={{ ["--p" as string]: 0 }}><div><span className="mono" style={{ fontSize: 20, fontWeight: 700 }}>{Math.round(facts.durationS / 60)}</span><span className="small" style={{ fontSize: 11 }}>minutes</span></div></div>
        )}
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">{subtitle}</div>
          <h1 className="h2">{title}</h1>
          <div className="small">{facts.avgW !== undefined ? `${facts.avgW} W average` : "No power data"}</div>
          {facts.scoreNote && <div className="small" style={{ color: "var(--text-2)", marginTop: 4 }}>{facts.scoreNote}</div>}
        </div>
      </div>
      {facts.scoreParts && (
        <div className="grid-3">
          {facts.scoreParts.efforts !== undefined && <div className="stat"><span className="k">Efforts</span><span className="v">{facts.scoreParts.efforts.toFixed(1)}</span></div>}
          <div className="stat"><span className="k">Intensity</span><span className="v">{facts.scoreParts.intensity.toFixed(1)}</span></div>
          <div className="stat"><span className="k">Load</span><span className="v">{facts.scoreParts.load.toFixed(1)}</span></div>
        </div>
      )}
      {facts.reps.length > 0 && (
        <div className="card">
          <div className="section-head"><span className="section-title">Intervals</span><span className="small">Target {facts.reps[0]!.targetLowW}–{facts.reps[0]!.targetHighW} W</span></div>
          {facts.reps.map((r, i) => (
            <div key={r.index} style={{ display: "grid", gridTemplateColumns: "48px minmax(0,1fr) 66px", alignItems: "center", gap: 10 }}>
              <span className="small" style={{ fontSize: 14 }}>Rep {i + 1}</span>
              <div style={{ height: 24, position: "relative", background: "var(--inset)", borderRadius: 7 }}>
                <div style={{ position: "absolute", top: 0, bottom: 0, left: `${pos(r.targetLowW)}%`, width: `${pos(r.targetHighW) - pos(r.targetLowW)}%`, background: "#1e3a4a", borderRadius: 5 }} />
                <div className="arrive" style={{ position: "absolute", top: 3, bottom: 3, width: 6, borderRadius: 3, background: r.inRange ? "var(--ok)" : "var(--warn)", left: `calc(${pos(r.avgW)}% - 3px)`, animationDelay: `${0.7 + i * 0.09}s` }} />
              </div>
              <span className="mono" style={{ fontWeight: 700, textAlign: "right", color: r.inRange ? "var(--ok)" : "var(--warn)" }}>{r.avgW} W</span>
            </div>
          ))}
          {facts.flags.includes("auto_matched") && <span className="small">Laps weren't pressed, so reps were found from the power file.</span>}
        </div>
      )}
      <div className="inset" style={{ gap: 10 }}>
        <span className="inset-label">Coach's verdict</span>
        <p style={{ margin: 0 }}>{verdict.summary}</p>
        {verdict.insight && <p style={{ margin: 0, color: "var(--text-2)", fontSize: 14 }}><span className="tag" style={{ background: "var(--ok)", marginRight: 8 }}>Insight</span>{verdict.insight}</p>}
        {verdict.nextTime && <p style={{ margin: 0, color: "var(--text-2)", fontSize: 14 }}><span className="tag" style={{ marginRight: 8 }}>Next time</span>{verdict.nextTime}</p>}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="section-head"><span className="section-title">How hard did it feel?</span>{rpe > 0 && <span className="small arrive" role="status" style={{ color: "var(--ok-soft)" }}>Saved</span>}</div>
        <div role="group" aria-label="Effort, 1 to 10" style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0,1fr))", gap: 6 }}>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button key={n} className="chip press mono" style={{ minHeight: 48, borderRadius: 12 }} aria-pressed={rpe === n} onClick={() => { cue(rpe ? "tick" : "confirm"); onRpe(n); }}>{n}</button>
          ))}
        </div>
      </div>
    </>
  );
}

export function Debrief({ app, onBack }: { app: App; onBack: () => void }) {
  const [rides, setRides] = useState<RideRow[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [rpeLocal, setRpeLocal] = useState<Record<string, number>>({});
  useEffect(() => {
    if (app.auth === "signed_in") void loadRides().then((r) => { setRides(r); setSelected(r[0]?.id ?? null); });
    else setRides([]);
  }, [app.auth]);
  const sample = useMemo(() => sampleFacts(app.settings.ftp, app.settings.maxHr), [app.settings.ftp, app.settings.maxHr]);
  const ride = rides?.find((r) => r.id === selected) ?? null;
  const back = (
    <button className="btn press" style={{ alignSelf: "flex-start", minHeight: 44, background: "none", border: 0, color: "var(--muted)", padding: "0 12px 0 0" }} onClick={onBack}><IconBack /> Today</button>
  );

  if (rides === null) return <main className="screen">{back}<span className="small">Loading your rides…</span></main>;

  if (!ride || !ride.facts) {
    return (
      <main className="screen">
        {back}
        <div className="banner">{app.auth === "signed_in" ? "No analysed rides yet. Your first debrief appears here within about 10 minutes of a ride reaching Intervals.icu." : "Sample debrief from a simulated 4 × 8 at your FTP."} Below is a sample.</div>
        <RideDetail title="Threshold 4 × 8" subtitle="Sample" facts={sample} verdict={rulesText(sample)} rpe={rpeLocal.sample ?? 0} onRpe={(n) => setRpeLocal((x) => ({ ...x, sample: n }))} ftp={app.settings.ftp} />
      </main>
    );
  }

  const plannedId = ride.libraryId ?? (ride.facts.plannedExternalId ? app.derived.horizon.flatMap((d) => d.sessions).find((s) => `coach-${s.date}-${s.slot}` === ride.facts!.plannedExternalId)?.libraryId : undefined);
  const title = plannedId ? (LIBRARY_BY_ID[plannedId]?.name ?? "Ride") : ride.isCommute ? "Commute" : ride.facts.extraTo !== undefined ? "Extra ride" : ride.facts.plannedReps ? "Planned session" : "Ride";
  const rpe = rpeLocal[ride.id] ?? ride.rpe ?? 0;
  return (
    <main className="screen">
      {back}
      <RideDetail
        title={title}
        subtitle={`${dayLabel(ride.date, app.derived.today)}, ${ride.minutes} min${ride.tss ? `, TSS ${Math.round(ride.tss)}` : ""}`}
        facts={ride.facts}
        verdict={ride.verdict ?? rulesText(ride.facts)}
        rpe={rpe}
        onRpe={(n) => { setRpeLocal((x) => ({ ...x, [ride.id]: n })); void saveRpe(ride.id, n); }}
        ftp={app.settings.ftp}
      />
      {rides.length > 1 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="section-title">Earlier rides</span>
          {rides.filter((r) => r.id !== ride.id).slice(0, 12).map((r) => (
            <button key={r.id} className="list-row press" onClick={() => { cue("tick"); setSelected(r.id); }}>
              <span className="small" style={{ width: 84 }}>{dayLabel(r.date, app.derived.today)}</span>
              <span style={{ flex: 1, fontWeight: 600 }}>{r.libraryId ? (LIBRARY_BY_ID[r.libraryId]?.name ?? "Planned session") : r.isCommute ? "Commute" : r.facts?.extraTo !== undefined ? "Extra ride" : r.facts?.plannedReps ? "Planned session" : "Ride"}</span>
              <span className="mono small">{r.facts?.sessionScore !== undefined ? `${r.facts.sessionScore.toFixed(1)}/10` : r.facts?.executionScore !== undefined ? `${(r.facts.executionScore / 10).toFixed(1)}/10` : `${r.minutes}m`}</span>
            </button>
          ))}
        </div>
      )}
    </main>
  );
}
