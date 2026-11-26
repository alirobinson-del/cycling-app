import { useState } from "react";
import { cue } from "../cue";
import { setPassword } from "../remote";

const input: React.CSSProperties = { minHeight: 50, borderRadius: 12, border: "1px solid var(--line-2)", background: "var(--inset)", padding: "0 14px", fontSize: 16 };

/** Shown in Safari after the emailed link: set the password used in the home-screen app. */
export function SetPassword({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 8) return setError("Use at least 8 characters.");
    if (pw !== pw2) return setError("The two passwords don't match.");
    const err = await setPassword(pw);
    setError(err);
    setDone(!err);
    cue(err ? "tick" : "win");
  };
  return (
    <main className="screen" style={{ justifyContent: "center" }}>
      <h1 className="title">Set your password</h1>
      {done ? (
        <div className="card arrive" role="status">
          <span className="section-title">Password saved</span>
          <span className="small" style={{ fontSize: 14 }}>Now open Coach from your Home Screen and sign in with your email and this password. You'll stay signed in after that.</span>
          <button className="btn press" onClick={onDone}>Continue here instead</button>
        </div>
      ) : (
        <form className="card" onSubmit={save}>
          <label className="small" htmlFor="new-password">New password</label>
          <input id="new-password" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} style={input} />
          <label className="small" htmlFor="new-password-2">Same again</label>
          <input id="new-password-2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} style={input} />
          {error && <span className="warn-text" role="alert">{error}</span>}
          <button className="btn primary press" type="submit">Save password</button>
        </form>
      )}
    </main>
  );
}
