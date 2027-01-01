import { useEffect, useState } from "react";
import { cue, setSound } from "./cue";
import { Coach } from "./screens/Coach";
import { Debrief } from "./screens/Debrief";
import { Join } from "./screens/Join";
import { Login } from "./screens/Login";
import { SetPassword } from "./screens/SetPassword";
import { Settings } from "./screens/Settings";
import { Plan } from "./screens/Plan";
import { Progress } from "./screens/Progress";
import { Today } from "./screens/Today";
import { Welcome } from "./screens/Welcome";
import { useApp } from "./state";
import { IconCoach, IconPlan, IconProgress, IconToday } from "./ui/Icons";

type Tab = "today" | "plan" | "coach" | "progress" | "debrief" | "settings";
const TABS: { id: Tab; label: string; icon: () => JSX.Element }[] = [
  { id: "today", label: "Today", icon: IconToday },
  { id: "plan", label: "Plan", icon: IconPlan },
  { id: "coach", label: "Coach", icon: IconCoach },
  { id: "progress", label: "Progress", icon: IconProgress },
];

const joinCode = () => location.hash.match(/^#join=([\w-]+)$/)?.[1] ?? null;

function initialTab(): Tab {
  const h = location.hash.replace("#", "") as Tab;
  return ["today", "plan", "coach", "progress", "debrief", "settings"].includes(h) ? h : "today";
}

export function App() {
  const app = useApp();
  const [join, setJoin] = useState<string | null>(joinCode); // read before the tab takes over the address
  const [tab, setTab] = useState<Tab>(initialTab);
  useEffect(() => { if (app.auth === "signed_in") setJoin(null); }, [app.auth]); // an invite is only for someone without an account
  useEffect(() => setSound(app.settings.sound), [app.settings.sound]);
  useEffect(() => {
    if (!join) history.replaceState(null, "", `#${tab}`);
  }, [tab, join]);
  useEffect(() => {
    const onHash = () => { setJoin(joinCode()); setTab(initialTab()); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const tabs = TABS.filter((t) => t.id !== "coach" || app.hasAi);
  useEffect(() => { if (tab === "coach" && !app.hasAi) setTab("today"); }, [tab, app.hasAi]);
  const go = (t: string) => setTab(t as Tab);
  const active = tab === "debrief" || tab === "settings" ? "today" : tab;
  const [setup, setSetup] = useState(() => new URLSearchParams(location.search).has("setup"));
  if (app.auth === "checking") return <div className="app" aria-busy="true" />;
  if (setup && app.auth === "signed_in")
    return (
      <div className="app">
        <SetPassword onDone={() => { history.replaceState(null, "", "/#today"); setSetup(false); }} />
      </div>
    );
  if (join && app.auth === "signed_out")
    return (
      <div className="app">
        <Join code={join} onLeave={() => setJoin(null)} />
      </div>
    );
  if (app.auth === "signed_in" && app.needsSetup)
    return (
      <div className="app">
        <Welcome app={app} />
      </div>
    );
  if (app.auth === "signed_out")
    return (
      <div className="app">
        <Login onOffline={() => app.setAuth("local")} />
      </div>
    );
  return (
    <div className="app">
      {app.syncError && <div className="banner" role="status" style={{ margin: "8px 16px 0" }}>Not saved to your account: {app.syncError}</div>}
      {app.replanning && <div className="banner arrive replan-banner" role="status"><span className="typing-dot" /> Re-planning your fortnight around the change…</div>}
      {tab === "today" && <Today app={app} go={go} />}
      {tab === "plan" && <Plan app={app} />}
      {tab === "coach" && app.hasAi && <Coach app={app} />}
      {tab === "progress" && <Progress app={app} />}
      {tab === "debrief" && <Debrief app={app} onBack={() => setTab("today")} />}
      {tab === "settings" && <Settings app={app} onBack={() => setTab("today")} />}
      <nav className="tabbar" aria-label="Main" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} className="tab press" aria-current={active === id ? "page" : undefined} onClick={() => { if (id !== tab) cue("tick"); setTab(id); }}>
            <Icon />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
