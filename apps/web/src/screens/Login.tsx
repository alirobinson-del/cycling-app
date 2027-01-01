import { useState } from "react";
import { cue } from "../cue";
import { isInstalledApp, sendSetupLink, signInWithPassword } from "../remote";

const EMAIL_KEY = "coach.email";
const remembered = () => {
  try {
    return localStorage.getItem(EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
};

const input: React.CSSProperties = { minHeight: 50, borderRadius: 12, border: "1px solid var(--line-2)", background: "var(--inset)", padding: "0 14px", fontSize: 16 };

/** Email and password sign-in. Done once in the home-screen app; the session then persists. */
export function Login({ onOffline }: { onOffline: () => void }) {
  const [email, setEmail] = useState(remembered);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkSent, setLinkSent] = useState(false);
  const installed = isInstalledApp();

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const err = await signInWithPassword(email.trim(), password);
    setBusy(false);
    setError(err);
    cue(err ? "tick" : "confirm");
    if (!err) {
      try {
        localStorage.setItem(EMAIL_KEY, email.trim());
      } catch {
        // ignore
      }
    }
  };

  const setup = async () => {
    if (!email.trim()) return setError("Enter your email first.");
    setBusy(true);
    const err = await sendSetupLink(email.trim());
    setBusy(false);
    setError(err);
    setLinkSent(!err);
    cue(err ? "tick" : "confirm");
  };

  return (
    <main className="screen" style={{ justifyContent: "center" }}>
      <h1 className="title">Coach</h1>
      <p style={{ margin: 0, color: "var(--text-2)" }}>
        {installed ? "Sign in once. You'll stay signed in on this phone." : "For the best experience, add Coach to your Home Screen (Share, then Add to Home Screen) and sign in there."}
      </p>
      <form className="card" onSubmit={signIn}>
        <label className="small" htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} style={input} />
        <label className="small" htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} style={input} />
        {error && <span className="warn-text" role="alert">{error}</span>}
        <button className="btn primary press" type="submit" disabled={busy || !email || !password}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      {linkSent ? (
        <div className="card arrive" role="status">
          <span className="section-title">Check your email</span>
          <span className="small" style={{ fontSize: 14 }}>The link opens Safari, where you set your password. Then come back to the Coach app on your Home Screen and sign in with it. Nothing arrived? If someone invited you, ask them for a password link.</span>
        </div>
      ) : (
        <button className="btn press" style={{ background: "none", border: 0, color: "var(--info)" }} onClick={setup} disabled={busy}>First time, or forgot it? Email me a link to set a password</button>
      )}
      <button className="btn press" style={{ background: "none", border: 0, color: "var(--muted)" }} onClick={onOffline}>Use on this device only</button>
    </main>
  );
}
