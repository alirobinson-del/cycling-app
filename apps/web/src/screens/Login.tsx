import { useState } from "react";
import { cue } from "../cue";
import { sendMagicLink } from "../remote";

export function Login({ onOffline }: { onOffline: () => void }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    setState("sending");
    const err = await sendMagicLink(email.trim());
    setError(err);
    setState(err ? "idle" : "sent");
    cue(err ? "tick" : "confirm");
  };
  return (
    <main className="screen" style={{ justifyContent: "center" }}>
      <h1 className="title">Coach</h1>
      <p style={{ margin: 0, color: "var(--text-2)" }}>Sign in with the email you registered. You'll get a link that opens the app.</p>
      {state === "sent" ? (
        <div className="card arrive" role="status">
          <span className="section-title">Check your email</span>
          <span className="small" style={{ fontSize: 14 }}>Open the link on this phone. It signs you in and brings you back here.</span>
        </div>
      ) : (
        <form className="card" onSubmit={send}>
          <label className="small" htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} style={{ minHeight: 48, borderRadius: 12, border: "1px solid var(--line-2)", background: "var(--inset)", padding: "0 14px", fontSize: 16 }} />
          {error && <span className="warn-text">{error}</span>}
          <button className="btn primary press" type="submit" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Email me a sign-in link"}</button>
        </form>
      )}
      <button className="btn press" style={{ background: "none", border: 0, color: "var(--muted)" }} onClick={onOffline}>Use on this device only</button>
    </main>
  );
}
