import { useEffect, useState } from "react";
import { accountCall, type Guest } from "../account";
import { cue } from "../cue";

/** Share sheet on a phone; otherwise copy. */
async function share(text: string, url: string): Promise<string> {
  try {
    if (navigator.share) {
      await navigator.share({ text, url });
      return "Shared.";
    }
    await navigator.clipboard.writeText(url);
    return "Link copied.";
  } catch {
    return "Press and hold the link to copy it.";
  }
}

/** Owner only: invite people and see who has joined. Their training is never shown here. */
export function Riders() {
  const [guests, setGuests] = useState<Guest[]>([]);
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState("");
  const [link, setLink] = useState<{ url: string; text: string; note: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => accountCall<{ riders: Guest[] }>({ action: "riders" }).then((r) => { if (r.ok) setGuests(r.riders); });
  useEffect(() => { void load(); }, []);

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await accountCall<{ code: string; expires: string }>({ action: "invite", name });
    cue(r.ok ? "confirm" : "tick");
    if (!r.ok) return setMsg(r.message ?? "Couldn't make the invite. Try again.");
    setMsg(null);
    setAsking(false);
    setLink({ url: `${location.origin}/#join=${r.code}`, text: "Here's your invite to Coach. Open it on your phone.", note: `For ${name.trim()}. Works once, until ${new Date(r.expires).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}. Making another link cancels this one if it hasn't been used.` });
    setName("");
  };
  const passwordLink = async (g: Guest) => {
    const r = await accountCall<{ link: string }>({ action: "password-link", userId: g.userId });
    if (!r.ok) return setMsg(r.message ?? "Couldn't make the link. Try again.");
    setLink({ url: r.link, text: "Here's your link to set a new Coach password.", note: `For ${g.name} only: it signs them in. Works once, for an hour.` });
  };
  const ai = async (g: Guest) => {
    const capGbp = g.aiCapGbp > 0 ? 0 : 2;
    const r = await accountCall({ action: "ai", userId: g.userId, capGbp });
    if (!r.ok) return setMsg(r.message ?? "Couldn't save that. Try again.");
    cue("tick");
    void load();
  };

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <span className="section-title">Other riders</span>
      <span className="small">Each has their own account, plan and Intervals.icu. You can't see their training here, and they can't see yours.</span>
      {guests.map((g) => (
        <div key={g.userId} className="card" style={{ gap: 10 }}>
          <div className="section-head"><span style={{ fontWeight: 600 }}>{g.name}</span><span className="small">{g.connected ? "Connected" : "Joined, not connected yet"}</span></div>
          {g.ownClaude ? <span className="small">Uses their own Claude key, so their AI costs you nothing.</span> : (
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="small">Coach chat and AI ride comments{g.aiCapGbp > 0 ? `, up to £${g.aiCapGbp} a month on your account` : ""}</span>
            <button className="chip press" aria-pressed={g.aiCapGbp > 0} aria-label={`AI for ${g.name}`} onClick={() => ai(g)}>{g.aiCapGbp > 0 ? "On" : "Off"}</button>
          </div>
          )}
          <button className="btn press" style={{ minHeight: 44 }} onClick={() => passwordLink(g)}>Forgotten password link</button>
        </div>
      ))}
      {link && (
        <div className="card arrive" role="status">
          <span className="mono" style={{ fontSize: 13, overflowWrap: "anywhere", userSelect: "all" }}>{link.url}</span>
          <span className="small">{link.note}</span>
          <button className="btn primary press" onClick={async () => setMsg(await share(link.text, link.url))}>Share link</button>
        </div>
      )}
      {asking ? (
        <form className="card arrive" onSubmit={invite}>
          <label className="small" htmlFor="invite-name">Their first name</label>
          <input id="invite-name" className="field" value={name} maxLength={40} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          <button className="btn primary press" type="submit" disabled={!name.trim()}>Make invite link</button>
        </form>
      ) : <button className="btn press" onClick={() => { cue("tick"); setLink(null); setAsking(true); }}>Invite someone</button>}
      {msg && <span className="small" role="status">{msg}</span>}
    </section>
  );
}
