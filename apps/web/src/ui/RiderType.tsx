// "What kind of rider are you?": how much training the plan may ask for and how fast it builds.
// Asked once when the app opens, until it's answered; after that it lives in Settings.

import { activeFlag, addDays, APPROACH_TEXT, type Approach, APPROACHES, returnRamp, RIDER_TYPE_TEXT, RIDER_TYPES, type RiderType } from "@coach/core";
import { useEffect, useState } from "react";
import { type RidingProfile, ridingProfile } from "../coachApi";
import { cue } from "../cue";
import { type App, todayLocal } from "../state";
import { Segmented, Sheet } from "./Sheet";

/** The two choices. `suggested` marks the type that matches what they ride. */
export function RiderChoice({ type, approach, suggested, onType, onApproach }: { type: RiderType | null; approach: Approach; suggested?: RiderType | null | undefined; onType: (t: RiderType) => void; onApproach: (a: Approach) => void }) {
  return (
    <>
      <div className="option-list" role="radiogroup" aria-label="Kind of rider">
        {RIDER_TYPES.map((t) => (
          <button key={t} role="radio" aria-checked={type === t} className="option press" onClick={() => { cue("tick"); onType(t); }}>
            <span className="radio" aria-hidden="true" />
            <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
              <span style={{ fontWeight: 600, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>{RIDER_TYPE_TEXT[t].name}{suggested === t && <span className="pill key">Closest to you</span>}</span>
              <span className="small">{RIDER_TYPE_TEXT[t].who}.</span>
              {type === t && <span style={{ fontSize: 14, color: "var(--text-2)" }}>{RIDER_TYPE_TEXT[t].plan}.</span>}
            </span>
          </button>
        ))}
      </div>
      <section className="move-part">
        <h3 className="section-title">How fast should it build?</h3>
        <Segmented label="How fast the plan builds" value={approach} options={APPROACHES.map((a) => ({ value: a, label: APPROACH_TEXT[a].name }))} onChange={(a) => { cue("tick"); onApproach(a); }} />
        <span className="small" role="status">{APPROACH_TEXT[approach].what}</span>
      </section>
    </>
  );
}

export function RiderTypeSheet({ app, onClose, onDone }: { app: App; onClose: () => void; onDone: (m: string) => void }) {
  const now = app.settings.rider;
  const [type, setType] = useState<RiderType | null>(now?.type ?? null);
  const [approach, setApproach] = useState<Approach>(now?.approach ?? "balanced");
  const [seen, setSeen] = useState<RidingProfile | null>(null);
  useEffect(() => {
    void ridingProfile().then((p) => { setSeen(p); setType((t) => t ?? p.suggested); }).catch(() => undefined);
  }, []);
  const same = now && now.type === type && now.approach === approach;
  const save = () => {
    if (!type) return;
    if (same) return onClose();
    cue("confirm");
    app.update((s) => ({ ...s, rider: { type, approach, setOn: todayLocal() } }));
    const { ctx, today } = app.derived;
    const back = returnRamp(ctx.healthFlags, today);
    onDone(activeFlag(ctx.healthFlags) ? "Saved. Your plan will use this when you're ready to ride again." : `Saved. Your plan is being worked out again to match.${back ? " Your return carries on as it is. If you're further on than it thinks, move ahead in Plan." : ""}`);
  };
  return (
    <Sheet title="What kind of rider are you?" onClose={onClose} footer={
      <div className="row">
        <button className="btn press" onClick={() => { cue("tick"); onClose(); }}>{now ? "Cancel" : "Not now"}</button>
        <button className="btn primary press" style={{ flex: 1 }} disabled={!type} onClick={save}>{type ? `Plan for ${RIDER_TYPE_TEXT[type].name}` : "Choose one"}</button>
      </div>
    }>
      <span style={{ fontSize: 15 }}>This sets how much your plan asks for.{seen?.hours ? <> In a good week you ride about <strong className="mono">{seen.hours} h</strong>.</> : ""}</span>
      <RiderChoice type={type} approach={approach} suggested={seen?.suggested} onType={setType} onApproach={setApproach} />
      <span className="small">Hours build from what you really ride, up to the time you have, and easier weeks get shorter. Change it any time in Settings.</span>
    </Sheet>
  );
}

/** On Today until it's answered, and again once the rider has outgrown their type. */
export function RiderTypeCard({ app, onOpen, onMessage }: { app: App; onOpen: () => void; onMessage: (m: string) => void }) {
  const rider = app.settings.rider;
  const [next, setNext] = useState<RiderType | null>(null);
  const { today } = app.derived;
  const settled = Boolean(rider?.setOn && rider.setOn <= addDays(today, -42));
  useEffect(() => {
    setNext(null);
    if (app.auth === "signed_in" && settled) void ridingProfile().then((p) => setNext(p.outgrown ?? null)).catch(() => undefined);
  }, [app.auth, settled]);
  if (app.auth !== "signed_in" || !app.account) return null;
  if (!rider) {
    return (
      <button className="list-row press" onClick={() => { cue("tick"); onOpen(); }}>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: "block", fontWeight: 600 }}>What kind of rider are you?</span>
          <span className="small">Sets how much your plan asks for</span>
        </span>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
      </button>
    );
  }
  if (!next || activeFlag(app.derived.ctx.healthFlags) || returnRamp(app.derived.ctx.healthFlags, today)) return null;
  const set = (type: RiderType, m: string) => {
    cue(type === rider.type ? "tick" : "confirm");
    app.update((s) => ({ ...s, rider: { type, approach: rider.approach, setOn: todayLocal() } }));
    onMessage(m);
  };
  return (
    <article className="card arrive">
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={{ fontWeight: 700, fontSize: 17 }}>You've outgrown {RIDER_TYPE_TEXT[rider.type].name}</span>
        <span style={{ fontSize: 14, color: "var(--text-2)" }}>Your last six weeks fit {RIDER_TYPE_TEXT[next].name}. {RIDER_TYPE_TEXT[next].plan}.</span>
      </div>
      <div className="row">
        <button className="btn primary press" style={{ flex: 1, minHeight: 46 }} onClick={() => set(next, `Moved up to ${RIDER_TYPE_TEXT[next].name}. Your plan is being worked out again to match.`)}>Move up</button>
        <button className="btn press" style={{ flex: 1, minHeight: 46 }} onClick={() => set(rider.type, "Your plan stays as it is. You'll be asked again in six weeks if it still fits.")}>Stay as I am</button>
      </div>
    </article>
  );
}
