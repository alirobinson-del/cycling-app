import { useEffect, useState } from "react";
import { accountCall } from "../account";
import { cue } from "../cue";
import { signInWithPassword } from "../remote";

/** Opened from an invite link: choose an email and password, and you're in. */
export function Join({ code, onLeave }: { code: string; onLeave: () => void }) {
  const [invite, setInvite] = useState<{ name: string } | { problem: string } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void accountCall<{ name: string }>({ action: "check", code }).then((r) => setInvite(r.ok ? { name: r.name } : { problem: r.message ?? "This invite can't be used. Ask for a new link." }));
  }, [code]);

  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return setError("Use a password of at least 8 characters.");
    setBusy(true);
    const r = await accountCall({ action: "join", code, email: email.trim(), password });
    const err = r.ok ? await signInWithPassword(email.trim(), password) : (r.message ?? "Couldn't make your account. Try again.");
    setBusy(false);
    setError(err);
    cue(err ? "tick" : "win");
    if (!err) onLeave();
  };

  if (!invite) return <main className="screen" aria-busy="true" />;
  if ("problem" in invite)
    return (
      <main className="screen" style={{ justifyContent: "center" }}>
        <h1 className="title">Invite not valid</h1>
        <p style={{ margin: 0, color: "var(--text-2)" }}>{invite.problem}</p>
        <button className="btn press" onClick={onLeave}>I already have an account</button>
      </main>
    );
  return (
    <main className="screen" style={{ justifyContent: "center" }}>
      <h1 className="title">Welcome, {invite.name}</h1>
      <p style={{ margin: 0, color: "var(--text-2)" }}>Coach plans your rides, sends them to your bike computer and adjusts as you go. Choose how you'll sign in, then it takes about five minutes to set up.</p>
      <form className="card" onSubmit={join}>
        <label className="small" htmlFor="join-email">Email</label>
        <input id="join-email" className="field" type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <label className="small" htmlFor="join-password">Choose a password (8 characters or more)</label>
        <input id="join-password" className="field" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <span className="small">Let your phone save it: you'll use it once more at the end.</span>
        {error && <span className="warn-text" role="alert">{error}</span>}
        <button className="btn primary press" type="submit" disabled={busy || !email || !password}>{busy ? "Making your account…" : "Create my account"}</button>
      </form>
      <button className="btn press" style={{ background: "none", border: 0, color: "var(--muted)" }} onClick={onLeave}>I already have an account</button>
    </main>
  );
}
