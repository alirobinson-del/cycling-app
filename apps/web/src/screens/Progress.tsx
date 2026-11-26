import { PROFILE_DURATIONS, PROFILE_REF, profileScores } from "@coach/core";
import { useEffect, useState } from "react";
import { loadProgress, type ProgressData } from "../coachApi";
import { cue } from "../cue";
import type { App } from "../state";
import { type CurveSeries, Radar } from "../ui/Radar";
import { goalName } from "./Today";

interface Snapshot {
  weightKg: number;
  curves: Record<string, { label: string; start: string; end: string; bests: Record<string, number | null> }>;
}

/** Live data from the server when signed in; a bundled snapshot otherwise (preview builds). */
function useSnapshot(signedIn: boolean): { snap: Snapshot | null; live: ProgressData | null } {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [live, setLive] = useState<ProgressData | null>(null);
  useEffect(() => {
    if (signedIn) {
      loadProgress()
        .then((p) => {
          setLive(p);
          setSnap({ weightKg: p.weightKg, curves: Object.fromEntries(Object.entries(p.curves).map(([k, v]) => [k, { label: k, start: "", end: "", bests: v }])) });
        })
        .catch(() => setSnap(null));
      return;
    }
    fetch("./snapshot.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Snapshot | null) => setSnap(j))
      .catch(() => setSnap(null));
  }, [signedIn]);
  return { snap, live };
}

const toNum = (b: Record<string, number | null>) => Object.fromEntries(Object.entries(b).map(([k, v]) => [Number(k), v])) as Record<number, number | null>;

export function Progress({ app }: { app: App }) {
  const { ftp, weightKg, plan } = app.settings;
  const { skeleton, currentWeek } = app.derived;
  const { snap, live } = useSnapshot(app.auth === "signed_in");
  const [badge, setBadge] = useState<string | null>(null);
  const end = skeleton.at(-1)!;
  // Spec 4.9: start FTP × 1.02–1.05 at block end; never more than +8%.
  const low = Math.round(ftp * 1.02);
  const high = Math.round(ftp * 1.05);
  const wk = currentWeek?.weekNo ?? 1;
  const n = skeleton.length;
  const x = (w: number) => 10 + ((w - 1) / Math.max(1, n - 1)) * 306;
  const y = (v: number) => 120 - ((v - ftp * 0.98) / (ftp * 0.09)) * 110;

  const kg = snap?.weightKg ?? weightKg;
  const recent = snap?.curves["42d"];
  const year = snap?.curves["1y"] ?? snap?.curves["all"];
  const series: CurveSeries[] = [];
  if (recent && Object.values(recent.bests).some(Boolean)) series.push({ label: "Last 6 weeks", bests: toNum(recent.bests), colour: "var(--accent)" });
  if (year) series.push({ label: "Best in 12 months", bests: toNum(year.bests), colour: series.length ? "var(--info)" : "var(--accent)", dashed: series.length > 0 });
  const mainBests = series[0]?.bests ?? {};
  const scores = profileScores(mainBests, kg);

  return (
    <main className="screen">
      <header>
        <div className="eyebrow">{goalName(plan.goal)}, ends week of {new Date(`${end.start}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}</div>
        <h1 className="title">Progress</h1>
      </header>
      <div className="card">
        <div className="section-head" style={{ alignItems: "flex-end" }}>
          <div className="stat"><span className="k">FTP now</span><span className="v" style={{ fontSize: 36 }}>{ftp}<span className="small"> W</span></span><span style={{ fontSize: 13, color: "var(--ok-soft)" }}>{(ftp / weightKg).toFixed(2)} W/kg</span></div>
          <div className="stat" style={{ alignItems: "flex-end" }}><span className="k">Week {n} projection</span><span className="v" style={{ color: "var(--accent)" }}>{low}–{high} W</span><span className="small">{(low / weightKg).toFixed(2)}–{(high / weightKg).toFixed(2)} W/kg</span></div>
        </div>
        <svg width="100%" viewBox="0 0 326 140" role="img" aria-label={`Projected FTP rising from ${ftp} W to ${low}–${high} W over ${n} weeks`}>
          <path className="late" d={`M${x(wk)} ${y(ftp)} L${x(n)} ${y(high)} L${x(n)} ${y(low)} Z`} fill="var(--accent)" fillOpacity="0.14" />
          <line x1={x(1)} y1={y(ftp)} x2={x(wk)} y2={y(ftp)} stroke="var(--info)" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx={x(wk)} cy={y(ftp)} r="5" fill="var(--info)" stroke="var(--surface)" strokeWidth="2" />
          <line x1="10" y1="122" x2="316" y2="122" stroke="var(--line)" />
          <text x="10" y="136" fill="var(--muted)" fontSize="11">{wk <= 2 ? "Now" : "Week 1"}</text>
          {wk > 2 && <text x={x(wk)} y="136" fill="var(--muted)" fontSize="11" textAnchor="middle">Now</text>}
          <text x="316" y="136" fill="var(--muted)" fontSize="11" textAnchor="end">Week {n}</text>
        </svg>
        <span className="small">A 12-week block typically adds 2–5% threshold at your level. The app logs every projection against what actually happens.</span>
      </div>

      <div className="card">
        <div className="section-head">
          <span className="section-title">Power profile</span>
          <span className="small">Centre untrained, edge world class</span>
        </div>
        {series.length ? (
          <>
            <Radar series={series} weightKg={kg} />
            <div className="row small" style={{ gap: 16, flexWrap: "wrap" }}>
              {series.map((s) => (
                <span key={s.label} className="row" style={{ gap: 6 }}>
                  <span style={{ width: 14, height: 0, borderTop: `2px ${s.dashed ? "dashed" : "solid"} ${s.colour}` }} />
                  {s.label}
                </span>
              ))}
            </div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr className="small" style={{ textAlign: "right" }}>
                  <th style={{ textAlign: "left", fontWeight: 500, padding: "6px 0" }}>Duration</th>
                  <th style={{ fontWeight: 500 }}>Watts</th>
                  <th style={{ fontWeight: 500 }}>W/kg</th>
                  <th style={{ fontWeight: 500 }}>Profile</th>
                </tr>
              </thead>
              <tbody className="mono">
                {PROFILE_DURATIONS.map((d) => {
                  const w = mainBests[d];
                  return (
                    <tr key={d} style={{ borderTop: "1px solid var(--line)", textAlign: "right" }}>
                      <td style={{ textAlign: "left", padding: "8px 0", fontFamily: "var(--font)" }}>{PROFILE_REF[d]!.label}</td>
                      <td>{w ?? "–"}</td>
                      <td>{w ? (w / kg).toFixed(2) : "–"}</td>
                      <td>{scores[d] != null ? Math.round(scores[d]!) : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <span className="small">From your Intervals.icu power curve over the last 12 months. Profile is your W/kg placed on Coggan's power-profile scale, interpolated for 30 s, 3 min, 20 min and 60 min, so treat it as indicative. A 60-min figure only counts if you've ridden a full hour hard.</span>
          </>
        ) : (
          <span className="small">Your power profile appears once your rides sync from Intervals.icu.</span>
        )}
      </div>
      {live ? (
        <div className="card">
          <div className="section-head">
            <span className="section-title">Badges</span>
            <span className="small">Key-session streak: {live.streak} {live.streak === 1 ? "week" : "weeks"}</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 10 }}>
            {live.badges.map((b) => (
              <button key={b.id} className="press" aria-pressed={badge === b.id} onClick={() => { cue(b.earned ? "win" : "tick"); setBadge(badge === b.id ? null : b.id); }} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, background: "none", border: 0, color: "var(--text-2)", cursor: "pointer", font: "500 12px var(--font)", textAlign: "center" }}>
                <div style={{ width: 56, height: 56, borderRadius: 18, display: "flex", alignItems: "center", justifyContent: "center", background: b.earned ? "var(--accent)" : `conic-gradient(var(--accent) 0 ${Math.round((b.progress ?? 0) * 100)}%, var(--line) 0)`, color: b.earned ? "var(--accent-ink)" : "var(--muted)" }}>
                  <div style={{ width: b.earned ? 56 : 44, height: b.earned ? 56 : 44, borderRadius: b.earned ? 18 : 14, background: b.earned ? "transparent" : "var(--surface)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700 }}>{b.earned ? "✓" : `${Math.round((b.progress ?? 0) * 100)}%`}</div>
                </div>
                {b.name}
              </button>
            ))}
          </div>
          {badge && <div className="small arrive" role="status" style={{ fontSize: 14 }}>{live.badges.find((b) => b.id === badge)?.detail}</div>}
        </div>
      ) : (
        <div className="banner">Streaks and badges appear once you're signed in.</div>
      )}
    </main>
  );
}
