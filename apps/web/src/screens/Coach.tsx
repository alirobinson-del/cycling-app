import { activeFlag } from "@coach/core";
import { useEffect, useRef, useState } from "react";
import { acceptCard, type ChatItem, keepCard, loadConversation, pendingProposals, type ProposalCard, sendMessage } from "../coachApi";
import { cue } from "../cue";
import { type App, dayLabel } from "../state";
import { IconTick } from "../ui/Icons";

const CHIPS = ["My legs are wrecked", "Only 50 minutes tomorrow", "Am I on track?", "Explain this week", "I'm ill"];

export function Coach({ app }: { app: App }) {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [cards, setCards] = useState<ProposalCard[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const online = app.auth === "signed_in";
  const off = Boolean(activeFlag(app.derived.ctx.healthFlags));
  const chips = off ? ["I'm ready to start training again", "What will my first week back look like?", "It still hurts"] : CHIPS;

  useEffect(() => {
    if (!online) return;
    void loadConversation().then(setItems);
    void pendingProposals().then((p) => setCards((c) => (c.length ? c : p)));
  }, [online]);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [items, cards, busy]);

  const send = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    cue("tick");
    setDraft("");
    setError(null);
    setItems((x) => [...x, { role: "user", text: t }]);
    setBusy(true);
    try {
      const r = await sendMessage(t);
      setItems((x) => [...x, { role: "coach", text: r.text, unmatched: r.unmatched }]);
      if (r.warning) setError(r.warning);
      if (r.proposals.length) setCards((c) => [...r.proposals.map((p) => ({ ...p, status: "pending" as const })), ...c]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The coach didn't answer. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const decide = async (card: ProposalCard, accept: boolean) => {
    setCards((c) => c.map((x) => (x.id === card.id ? { ...x, status: accept ? "accepted" : "kept" } : x)));
    try {
      if (accept) {
        const r = await acceptCard(card.id);
        if (!r.ok) {
          setCards((c) => c.map((x) => (x.id === card.id ? { ...x, status: "stale" } : x)));
          setError(r.message ?? "Couldn't apply that change.");
          cue("tick");
          return;
        }
        cue("confirm");
        if (card.kind === "return") await app.reload();
        else app.refreshPlan();
      } else {
        await keepCard(card.id);
        cue("tick");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't reach the server.");
    }
  };

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, paddingBottom: "var(--tab-space)" }}>
      <header style={{ padding: "calc(var(--safe-top) + 8px) 16px 12px", borderBottom: "1px solid #1f2630" }}>
        <h1 className="title" style={{ fontSize: 26 }}>Coach</h1>
        <div className="small">Reads your rides, fitness and plan. Changes need your Accept.</div>
      </header>
      <main className="screen" role="log" aria-live="polite" style={{ paddingTop: 16 }}>
        {!online && <div className="banner">Sign in to talk to the coach. It needs your account to read your rides and plan.</div>}
        {online && items.length === 0 && !busy && <div className="small">Ask about today's session, tell it you're short on time or tired, or ask whether you're on track.</div>}
        {items.map((m, i) => (
          <div key={i} className={i === items.length - 1 ? "arrive" : undefined} style={m.role === "user" ? userBubble : coachBubble}>
            <span style={{ whiteSpace: "pre-wrap" }}>{m.text}</span>
            {m.role === "coach" && m.unmatched && m.unmatched.length > 0 && (
              <span className="small" style={{ display: "block", marginTop: 6, color: "var(--warn)" }}>Not from your data: {m.unmatched.join(", ")}</span>
            )}
          </div>
        ))}
        {busy && (
          <div aria-label="Coach is typing" style={{ ...coachBubble, display: "flex", gap: 5, padding: "14px 16px" }}>
            {[0, 1, 2].map((k) => <span key={k} className="typing-dot" style={{ animationDelay: `${k * 0.15}s` }} />)}
          </div>
        )}
        {cards.map((c) => (
          <div key={c.id} className="card arrive" style={{ borderColor: c.status === "accepted" ? "var(--ok)" : undefined, transition: "border-color .3s" }}>
            <span className="inset-label">{c.kind === "return" ? "Return to training" : "Proposed change"}</span>
            <span style={{ fontWeight: 600 }}>{c.summary}</span>
            {c.changes.slice(0, c.kind === "return" ? 5 : undefined).map((ch) => (
              <div key={ch.date} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span className="small">{dayLabel(ch.date, app.derived.today)}</span>
                <span className="small" style={{ textDecoration: "line-through" }}>{ch.before}</span>
                <span style={{ fontSize: 14, color: "var(--ok-soft)" }}>{ch.after}</span>
              </div>
            ))}
            {c.status === "pending" && (
              <div className="row">
                <button className="btn primary press" style={{ flex: 1 }} onClick={() => decide(c, true)}>{c.kind === "return" ? "Start my return" : "Accept change"}</button>
                <button className="btn press" style={{ flex: 1 }} onClick={() => decide(c, false)}>{c.kind === "return" ? "Not yet" : "Keep original"}</button>
              </div>
            )}
            {c.status === "accepted" && <div className="row small arrive" role="status" style={{ color: "var(--ok-soft)" }}><IconTick /> {c.kind === "return" ? "Your return has started." : "Change accepted."} {app.words.sync} to send it to your {app.words.unit}.</div>}
            {c.status === "kept" && <div className="small" role="status">{c.kind === "return" ? "Nothing changed. Tell me when you're ready." : "Original kept."}</div>}
            {c.status === "stale" && <div className="small" role="status" style={{ color: "var(--warn)" }}>The plan changed since this was proposed. Ask the coach again.</div>}
          </div>
        ))}
        {error && <div className="warn-text" role="alert">{error}</div>}
        <div ref={end} />
      </main>
      <div className="chip-row">
        {chips.map((c) => (
          <button key={c} className="chip press" style={{ minHeight: 40, padding: "0 14px", fontSize: 13 }} disabled={!online || busy} onClick={() => setDraft(c)}>{c}</button>
        ))}
      </div>
      <form className="row" style={{ padding: "8px 16px 12px", flexShrink: 0 }} onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
        <label htmlFor="coach-input" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Message the coach</label>
        <input id="coach-input" value={draft} onChange={(e) => setDraft(e.target.value)} disabled={!online} placeholder="Message the coach" style={{ flex: 1, minWidth: 0, minHeight: 50, borderRadius: 18, border: "1px solid var(--line-2)", background: "var(--surface)", padding: "0 16px", fontSize: 16 }} />
        <button type="submit" className="btn primary press" aria-label="Send" disabled={!online || busy || !draft.trim()} style={{ width: 50, minHeight: 50, padding: 0, borderRadius: 18 }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg></button>
      </form>
    </div>
  );
}

const coachBubble: React.CSSProperties = { alignSelf: "flex-start", maxWidth: "88%", background: "var(--surface)", border: "1px solid var(--line)", padding: "12px 14px", borderRadius: "20px 20px 20px 6px", fontSize: 15, lineHeight: 1.5, color: "#dde3ea" };
const userBubble: React.CSSProperties = { alignSelf: "flex-end", maxWidth: "80%", background: "var(--accent)", color: "var(--accent-ink)", padding: "12px 14px", borderRadius: "20px 20px 6px 20px", fontSize: 15, lineHeight: 1.45 };
