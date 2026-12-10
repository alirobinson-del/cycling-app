import { blockOf, type Calibration, daysBetween, type Difficulty, type GoalType, projectBlock, projectionOutcome, type SkeletonWeek, PROFILE_DURATIONS, PROFILE_REF, profileScores, sessionTitle, SYSTEM_NAMES, SYSTEMS } from "@coach/core";

const LEVEL_COLOUR: Record<string, string> = { endurance: "var(--z2)", tempo: "var(--z3)", threshold: "var(--z4)", vo2: "var(--z5)", anaerobic: "#ff8a3d", sprint: "var(--accent)" };
import { useEffect, useState } from "react";
import { type FitnessData, type LoggedProjection, loadProgress, type ProgressData } from "../coachApi";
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
  const { skeleton } = app.derived;
  const { snap, live } = useSnapshot(app.auth === "signed_in");
  const [badge, setBadge] = useState<string | null>(null);
  const block = blockOf(skeleton, app.derived.today);
  const end = block.at(-1)!;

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
      <ProjectionCard ftp={ftp} weightKg={weightKg} goal={plan.goal} block={block} today={app.derived.today} logged={live?.projections ?? []} blockId={live?.blockId ?? null} ftpLog={live?.fitnessLog ?? []} />
      {live && <PredictionRecord c={live.calibration} recent={live.recentPredictions ?? []} />}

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

const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** The block's FTP forecast as a fan: every weekly projection the app logged for this block is a
 * range bar at the week it was made, so you can see the forecast narrow (or drift) as the block
 * goes on, with your FTP as a stepped line through it. Before the first log, an estimate from the
 * plan stands in, marked as not yet allowing for missed sessions (the logged one does). */
function ProjectionCard({ ftp, weightKg, goal, block, today, logged, blockId, ftpLog }: { ftp: number; weightKg: number; goal: GoalType; block: SkeletonWeek[]; today: string; logged: LoggedProjection[]; blockId: number | null; ftpLog: { date: string; ftp_w: number }[] }) {
  const now = projectBlock({ goal, ftp, block, today });
  // The server's block decides which logs belong here (the client's skeleton can differ by a week).
  const mine = blockId !== null ? logged.filter((p) => p.blockId === blockId && p.targetDate >= today) : [];
  if (!now && !mine.length) return null;
  const start = block[0]?.start ?? today;
  const latestLog = mine.at(-1);
  const target = latestLog?.targetDate ?? now!.targetDate;
  // Only the logs aimed at the current target date: an earlier target in a rolled block is history.
  const shown = mine.filter((p) => p.targetDate === target);
  const bars = shown.length ? shown : [{ madeOn: today, low: now!.low, high: now!.high, start: ftp, targetDate: target, blockId: blockId ?? 0, basis: now!.basis }];
  const latest = bars.at(-1)!;
  const past = logged.filter((p) => p.blockId !== blockId && p.actual != null).at(-1);
  // FTP through the block: whatever was in force at its start, every estimate since, and today.
  const inForce = ftpLog.filter((f) => f.date <= start).at(-1)?.ftp_w ?? ftpLog.find((f) => f.date > start)?.ftp_w ?? ftp;
  const steps = [{ date: start, w: inForce }, ...ftpLog.filter((f) => f.date > start && f.date <= today).map((f) => ({ date: f.date, w: f.ftp_w })), { date: today, w: ftp }];
  const lo = Math.min(...bars.map((b) => b.low), ...steps.map((x) => x.w)) - 4;
  const hi = Math.max(...bars.map((b) => b.high), ...steps.map((x) => x.w)) + 4;
  const span = Math.max(1, daysBetween(start, target));
  const W = 326, H = 150, L = 8, R = 44, T = 10, B = 126;
  const x = (d: string) => L + (Math.min(span, Math.max(0, daysBetween(start, d))) / span) * (W - L - R);
  const y = (v: number) => B - ((v - lo) / Math.max(1, hi - lo)) * (B - T);
  let path = "";
  steps.forEach((p, i) => { path += i === 0 ? `M${x(p.date)} ${y(p.w)}` : ` H${x(p.date)} V${y(p.w)}`; });
  const outcome = past ? projectionOutcome({ low: past.low, high: past.high, actual: past.actual! }) : null;
  return (
    <div className="card" style={{ gap: 12 }}>
      <div className="section-head" style={{ alignItems: "flex-end" }}>
        <div className="stat"><span className="k">FTP now</span><span className="v" style={{ fontSize: 36 }}>{ftp}<span className="small"> W</span></span><span style={{ fontSize: 13, color: "var(--ok-soft)" }}>{(ftp / weightKg).toFixed(2)} W/kg</span></div>
        <div className="stat" style={{ alignItems: "flex-end" }}><span className="k">By {shortDay(target)}</span><span className="v" style={{ color: "var(--accent)" }}>{latest.low}–{latest.high} W</span><span className="small">{(latest.low / weightKg).toFixed(2)}–{(latest.high / weightKg).toFixed(2)} W/kg</span></div>
      </div>
      <svg className="fan" width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`FTP forecast for ${shortDay(target)}: ${latest.low} to ${latest.high} W. ${shown.length} weekly forecasts logged so far.`}>
        {/* The road ahead: a cone from today's FTP out to the latest forecast range. */}
        <polygon points={`${x(today)},${y(ftp)} ${x(target)},${y(latest.high)} ${x(target)},${y(latest.low)}`} fill="var(--accent)" fillOpacity="0.1" />
        <rect x={x(target) - 3} y={y(latest.high)} width="6" height={Math.max(3, y(latest.low) - y(latest.high))} rx="3" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="3 3" />
        <line x1={L} y1={B} x2={W - R} y2={B} stroke="var(--line)" />
        <line x1={x(today)} y1={T} x2={x(today)} y2={B} stroke="var(--line-2)" strokeDasharray="2 4" />
        {bars.map((b, i) => {
          const last = i === bars.length - 1;
          return <rect key={b.madeOn} x={x(b.madeOn) - 3} y={y(b.high)} width="6" height={Math.max(3, y(b.low) - y(b.high))} rx="3" fill="var(--accent)" fillOpacity={last ? 1 : 0.35 + (0.4 * i) / Math.max(1, bars.length - 1)} />;
        })}
        <path d={path} fill="none" stroke="var(--info)" strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx={x(today)} cy={y(ftp)} r="4.5" fill="var(--info)" stroke="var(--surface)" strokeWidth="2" />
        <text x={W - R + 6} y={y(latest.high) + 4} fill="var(--text-2)" fontSize="11">{latest.high}</text>
        <text x={W - R + 6} y={y(latest.low) + 4} fill="var(--text-2)" fontSize="11">{latest.low}</text>
        {x(today) - L > 56 && <text x={L} y={H - 6} fill="var(--muted)" fontSize="11">{shortDay(start)}</text>}
        <text x={Math.max(L, x(today))} y={H - 6} fill="var(--muted)" fontSize="11" textAnchor={x(today) - L > 20 ? "middle" : "start"}>Today</text>
        <text x={W - R} y={H - 6} fill="var(--muted)" fontSize="11" textAnchor="end">{shortDay(target)}</text>
      </svg>
      <span className="small">
        {shown.length ? `${shown.length} weekly ${shown.length === 1 ? "forecast" : "forecasts"} logged; each bar is the range the app gave that week. ` : "An estimate from the plan, before allowing for missed sessions. The app logs a forecast each week and checks it against your FTP on the last day. "}
        {latest.madeOn !== today && `As of ${shortDay(latest.madeOn)}: `}{latest.basis.join(", ")}.
      </span>
      {past && <span className="small">Last block: forecast {past.low}–{past.high} W, finished at {past.actual} W ({outcome === "within" ? "inside the range" : outcome === "above" ? "above the range" : "below the range"}).</span>}
    </div>
  );
}

const LABEL_WORD: Record<Difficulty, string> = { easy: "Easy", steady: "Steady", hard: "Hard", stretch: "Stretch" };
const LABEL_COLOUR: Record<Difficulty, string> = { easy: "var(--z2)", steady: "var(--z3)", hard: "var(--z4)", stretch: "var(--z5)" };

/** How often the app's difficulty calls came true: for each kind of call, the chance it gave
 * (ring) against how often those sessions actually went cleanly (bar). */
function PredictionRecord({ c, recent }: { c: Calibration | undefined; recent: { date: string; system: string; predicted: Difficulty; clean: boolean }[] }) {
  return (
    <div className="card" style={{ gap: 12 }}>
      <div className="section-head"><span className="section-title">Prediction record</span>{c && c.n > 0 && <span className="small">{c.n} key {c.n === 1 ? "session" : "sessions"}</span>}</div>
      {!c || c.n === 0 ? (
        <span className="small">Before each key session the app predicts how hard it will be. After you ride it, the prediction is checked here, so you can see how far to trust it. The first one is checked after your next key session.</span>
      ) : (
        <>
          <span style={{ color: "var(--text-2)" }}>{c.agree} of {c.n} went the way the app expected.</span>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {c.byLabel.map((r) => (
              <div key={r.label} className="record-row" aria-label={`${LABEL_WORD[r.label]}: predicted ${r.predictedPct}% clean, actually ${r.actualPct}% over ${r.n}`}>
                <span style={{ color: LABEL_COLOUR[r.label], fontWeight: 600 }}>{LABEL_WORD[r.label]}</span>
                <span className="record-track">
                  <span className="actual" style={{ width: `calc(${r.actualPct}% - 2px)`, background: LABEL_COLOUR[r.label] }} />
                  <span className="predicted" style={{ left: `${r.predictedPct}%` }} />
                </span>
                <span className="mono small" style={{ textAlign: "right" }}>{r.actualPct}%</span>
              </div>
            ))}
          </div>
          <span className="small">Bar: how often those sessions went cleanly. Ring: the chance the app gave. Close together means the calls can be trusted.</span>
          {recent.length > 0 && (
            <ul className="record-recent" aria-label="Recent calls">
              {recent.map((r) => (
                <li key={`${r.date}-${r.system}`}>
                  <span className="small">{shortDay(r.date)}</span>
                  <span style={{ color: LABEL_COLOUR[r.predicted] }}>{LABEL_WORD[r.predicted]}</span>
                  <span className="small" style={{ color: r.clean ? "var(--ok-soft)" : "var(--warn)", marginLeft: "auto" }}>{r.clean ? "Went cleanly" : "Struggled"}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
