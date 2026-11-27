import { useEffect, useState } from "react";
import { cue, setSound } from "./cue";
import { Coach } from "./screens/Coach";
import { Debrief } from "./screens/Debrief";
import { Login } from "./screens/Login";
import { SetPassword } from "./screens/SetPassword";
import { Settings } from "./screens/Settings";
import { Plan } from "./screens/Plan";
import { Progress } from "./screens/Progress";
import { Today } from "./screens/Today";
import { useApp } from "./state";
import { IconCoach, IconPlan, IconProgress, IconToday } from "./ui/Icons";

type Tab = "today" | "plan" | "coach" | "progress" | "debrief" | "settings";
const TABS: { id: Tab; label: string; icon: () => JSX.Element }[] = [
  { id: "today", label: "Today", icon: IconToday },
  { id: "plan", label: "Plan", icon: IconPlan },
  { id: "coach", label: "Coach", icon: IconCoach },
  { id: "progress", label: "Progress", icon: IconProgress },
];

function initialTab(): Tab {
  const h = location.hash.replace("#", "") as Tab;
  return ["today", "plan", "coach", "progress", "debrief", "settings"].includes(h) ? h : "today";
}

export function App() {
  const app = useApp();
  const [tab, setTab] = useState<Tab>(initialTab);
  useEffect(() => setSound(app.settings.sound), [app.settings.sound]);
  useEffect(() => {
    history.replaceState(null, "", `#${tab}`);
  }, [tab]);
  useEffect(() => {
    const onHash = () => setTab(initialTab());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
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
      {tab === "coach" && <Coach app={app} />}
      {tab === "progress" && <Progress app={app} />}
      {tab === "debrief" && <Debrief app={app} onBack={() => setTab("today")} />}
      {tab === "settings" && <Settings app={app} onBack={() => setTab("today")} />}
      <nav className="tabbar" aria-label="Main">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} className="tab press" aria-current={active === id ? "page" : undefined} onClick={() => { if (id !== tab) cue("tick"); setTab(id); }}>
            <Icon />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
