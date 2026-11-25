import type { App } from "../state";
import { goalName } from "./Today";

export function Progress({ app }: { app: App }) {
  const { ftp, weightKg, plan } = app.settings;
  const { skeleton, currentWeek } = app.derived;
  const end = skeleton.at(-1)!;
  // Spec 4.9: start FTP × 1.02–1.05 at block end; never more than +8%.
  const low = Math.round(ftp * 1.02);
  const high = Math.round(ftp * 1.05);
  const wk = currentWeek?.weekNo ?? 1;
  const n = skeleton.length;
  const x = (w: number) => 10 + ((w - 1) / Math.max(1, n - 1)) * 306;
  const y = (v: number) => 120 - ((v - ftp * 0.98) / (ftp * 0.09)) * 110;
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
      <div className="banner">Power bests, streaks and badges fill in from your real rides once the server is connected.</div>
    </main>
  );
}
