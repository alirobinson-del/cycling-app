import { buildSession, coaching, LIBRARY_BY_ID, planRole, PURPOSE, sessionTitle, structure, summarise, type WeekType } from "@coach/core";
import { useState } from "react";
import { shareWorkout } from "./share";

const ZONE_COLOUR = ["", "var(--z1)", "var(--z2)", "var(--z3)", "var(--z4)", "var(--z5)", "#ff8a3d", "var(--accent)"];
const GRADE: Record<string, { label: string; colour: string }> = {
  strong: { label: "Strong evidence", colour: "var(--ok)" },
  moderate: { label: "Moderate evidence", colour: "var(--info)" },
  weak: { label: "Weak evidence", colour: "var(--warn)" },
  practice_only: { label: "Coaching practice, no trial", colour: "var(--muted)" },
};

const dur = (s: number) => (s < 60 ? `${s}s` : s % 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s / 60} min`);

/** Everything about one workout: structure, what it trains and the evidence, how to ride it,
 * and why it's on this day. Used on Today and Plan. */
export function WorkoutDetail({ libraryId, params, reason, ftp, weekType, when }: { libraryId: string; params: Record<string, number>; reason?: string; ftp: number; weekType: WeekType; when?: string }) {
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const e = LIBRARY_BY_ID[libraryId];
  if (!e) return null;
  const w = buildSession(libraryId, params);
  const load = summarise(w);
  const rows = structure(w, ftp);
  const c = coaching(e.energySystem);
  const g = GRADE[e.evidenceGrade]!;
  return (
    <div className="detail arrive">
      <section>
        <h3 className="detail-h">The session</h3>
        <table className="structure">
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <th scope="row">
                  {r.title}
                  {r.repeat > 1 && <span className="rep-badge">{r.repeat}×</span>}
                </th>
                <td>
                  {r.steps.map((st, j) => (
                    <div key={j} className="step">
                      <span className="zdot" style={{ background: ZONE_COLOUR[st.zone] }} aria-hidden="true" />
                      <span className="mono">{dur(st.durationS)}</span>
                      <span className="mono" style={{ color: st.hard ? "var(--text)" : "var(--muted)" }}>{st.highW >= ftp * 1.8 ? `${st.lowW} W+` : `${st.lowW}–${st.highW} W`}</span>
                      <span className="small">Z{st.zone}{st.cue ? ` · ${st.cue}` : ""}</span>
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <span className="small">{Math.round(load.minutes)} min · TSS {Math.round(load.tss)} · {Math.round(load.zones.high)} min at threshold or above</span>
      </section>

      <section>
        <h3 className="detail-h">What it trains</h3>
        <p>{PURPOSE[libraryId]?.why}</p>
        <p className="small">{planRole(weekType, e.isKey)}</p>
        <div className="evidence">
          <span className="grade" style={{ color: g.colour, borderColor: g.colour }}>{g.label}</span>
          <span className="small">{e.source}</span>
        </div>
      </section>

      <section>
        <h3 className="detail-h">How to ride it</h3>
        <p><strong>Effort:</strong> {c.feel}</p>
        <ul>{c.pacing.map((x) => <li key={x}>{x}</li>)}</ul>
        <p className="small"><strong>Where:</strong> {e.outdoorNotes}</p>
        {e.abortRules.length > 0 && <p className="small"><strong>When to stop:</strong> {e.abortRules.join(" ")}</p>}
      </section>

      {reason && (
        <section>
          <h3 className="detail-h">Why today</h3>
          <p>{reason}</p>
        </section>
      )}

      <button
        className="btn press"
        disabled={sharing}
        onClick={async () => {
          setSharing(true);
          setShareMsg(null);
          const r = await shareWorkout({ libraryId, params, title: sessionTitle(libraryId, params), when: when ?? "Planned ride", ftp, ...(PURPOSE[libraryId] ? { purpose: PURPOSE[libraryId]!.why } : {}) });
          setSharing(false);
          if (r === "copied") setShareMsg("Copied the description; paste it to share.");
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" /></svg>
        {sharing ? "Preparing…" : "Share this workout"}
      </button>
      {shareMsg && <span className="small" role="status">{shareMsg}</span>}
    </div>
  );
}
