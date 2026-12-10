import { blockOf, PROFILE_DURATIONS, PROFILE_REF, profileScores, sessionTitle, SYSTEM_NAMES, SYSTEMS } from "@coach/core";

const LEVEL_COLOUR: Record<string, string> = { endurance: "var(--z2)", tempo: "var(--z3)", threshold: "var(--z4)", vo2: "var(--z5)", anaerobic: "#ff8a3d", sprint: "var(--accent)" };
import { useEffect, useState } from "react";
import { type FitnessData, loadProgress, type ProgressData } from "../coachApi";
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
  const block = blockOf(skeleton, app.derived.today);
  const end = block.at(-1)!;
  // Spec 4.9: start FTP × 1.02–1.05 at block end; never more than +8%.
  const low = Math.round(ftp * 1.02);
  const high = Math.round(ftp * 1.05);
  const wk = currentWeek?.weekNo ?? 1;
  const n = block.length;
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
      {live?.levels && (
        <div className="card">
          <div className="section-head">
            <span className="section-title">Progression levels</span>
            <span className="small">1 to 10, per type of training</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {SYSTEMS.map((sys) => {
              const lvl = live.levels[sys] ?? 0;
              const last = live.levelLog.find((l) => l.system === sys);
              const delta = last ? Math.round((Number(last.after) - Number(last.before)) * 10) / 10 : 0;
              return (
                <div key={sys} style={{ display: "grid", gridTemplateColumns: "84px 1fr 64px", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{SYSTEM_NAMES[sys]}</span>
                  <div style={{ height: 10, borderRadius: 5, background: "var(--inset)", overflow: "hidden" }} role="img" aria-label={`${SYSTEM_NAMES[sys]} level ${lvl.toFixed(1)} of 10`}>
                    <div className="arrive" style={{ width: `${(lvl / 10) * 100}%`, height: "100%", borderRadius: 5, background: LEVEL_COLOUR[sys] }} />
                  </div>
                  <span className="mono" style={{ textAlign: "right", fontSize: 14 }}>
                    {lvl.toFixed(1)}
                    {delta !== 0 && <span style={{ fontSize: 11, marginLeft: 4, color: delta > 0 ? "var(--ok)" : "var(--warn)" }}>{delta > 0 ? "▲" : "▼"}{Math.abs(delta).toFixed(1)}</span>}
                  </span>
                </div>
              );
            })}
          </div>
          {live.levelLog.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--line)", paddingTop: 10 }}>
              {live.levelLog.slice(0, 4).map((l) => (
                <span key={`${l.date}-${l.system}`} className="small">
                  {new Date(`${l.date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}: {sessionTitle(l.session)} (level {Number(l.session_level).toFixed(1)}){l.score != null ? `, scored ${l.score}` : ""}{l.rpe ? `, RPE ${l.rpe}` : ""} → {SYSTEM_NAMES[l.system as keyof typeof SYSTEM_NAMES]} {Number(l.before).toFixed(1)} to {Number(l.after).toFixed(1)}
                </span>
              ))}
            </div>
          ) : (
            <span className="small">Levels start at a standard dose for a trained rider and move with each key session: up when you nail it, down when it's too much. The plan sets each session's reps and durations from them.</span>
          )}
        </div>
      )}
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
        <span className="small">A block of about 15 weeks typically adds 2–5% threshold at your level.</span>
      </div>

      {live?.fitness && <FitnessCard f={live.fitness} />}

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
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 8 }}>
            {live.badges.map((b) => (
              <button key={b.id} className="press" aria-pressed={badge === b.id} onClick={() => { cue(b.earned ? "win" : "tick"); setBadge(badge === b.id ? null : b.id); }} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, background: "none", border: 0, color: "var(--text-2)", cursor: "pointer", font: "500 11px var(--font)", textAlign: "center" }}>
                <div style={{ width: 44, height: 44, borderRadius: 14, display: "flex", alignItems: "center", justifyContent: "center", background: b.earned ? "var(--accent)" : `conic-gradient(var(--accent) 0 ${Math.round((b.progress ?? 0) * 100)}%, var(--line) 0)`, color: b.earned ? "var(--accent-ink)" : "var(--muted)" }}>
                  <div style={{ width: b.earned ? 44 : 34, height: b.earned ? 44 : 34, borderRadius: b.earned ? 14 : 11, background: b.earned ? "transparent" : "var(--surface)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700 }}>{b.earned ? "✓" : `${Math.round((b.progress ?? 0) * 100)}%`}</div>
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

const DIRECTION: Record<FitnessData["direction"], string> = { up: "Higher than your FTP", down: "Your FTP may be too high", hold: "Supports your FTP", stale: "Needs a hard effort to confirm" };

/** The fitness model (fitness.ts): what the last six weeks say about FTP, CP and W′, and how
 * much of that is left late in a long ride. */
function FitnessCard({ f }: { f: FitnessData }) {
  const kj = (j: number) => (j / 1000).toFixed(1);
  return (
    <div className="card" style={{ gap: 10 }}>
      <div className="section-head">
        <span className="section-title">Fitness model</span>
        <span className="small">Last 6 weeks, outdoor power</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 8 }}>
        <div className="stat"><span className="k">FTP estimate</span><span className="v">{f.ftpEstimate ?? "–"}<span className="small"> W</span></span><span className="small">{DIRECTION[f.direction]}</span></div>
        <div className="stat"><span className="k">Critical power</span><span className="v">{f.cp ?? "–"}<span className="small"> W</span></span><span className="small">{f.wPrime ? `W′ ${kj(f.wPrime)} kJ` : "Needs 3–20 min bests"}</span></div>
        <div className="stat"><span className="k">Durability</span><span className="v">{f.durability ? `${f.durability.pct}%` : "–"}</span><span className="small">{f.durability ? `${f.durability.over}-min best after ${Math.round(f.durability.afterKj / 100) / 10} MJ` : "Needs a long ride with a late effort"}</span></div>
      </div>
      <span className="small">{f.evidence.join(". ")}.</span>
      <span className="small">FTP only changes when you accept it. It's lowered only when key sessions keep going badly too, never on a low-readiness day.</span>
    </div>
  );
}
