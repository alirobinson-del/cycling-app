// Screen measurements overlay, for diagnosing iPhone layout from inside the home-screen app.
const KEY = "coach.debugLayout";

export function layoutDebugOn(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function toggleLayoutDebug() {
  try {
    if (layoutDebugOn()) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "1");
  } catch {
    // Storage blocked: nothing to remember.
  }
  location.reload();
}

export function showLayoutDebug() {
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;top:120px;left:12px;right:12px;z-index:99;background:#000c;color:#fff;font:12px monospace;padding:8px;border-radius:8px;white-space:pre;pointer-events:none";
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;left:0;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);visibility:hidden";
  document.body.append(box, probe);
  const show = () => {
    const cs = getComputedStyle(probe);
    const nav = navigator as Navigator & { standalone?: boolean };
    const bar = document.querySelector(".tabbar")?.getBoundingClientRect();
    box.textContent = [
      `build ${document.querySelector<HTMLScriptElement>("script[type=module][src]")?.src.split("/").pop() ?? "dev"}`,
      `home-screen app ${nav.standalone === true ? "yes" : "no"}`,
      `screen ${screen.width}x${screen.height}`,
      `inner ${innerWidth}x${innerHeight}  visual ${Math.round(window.visualViewport?.height ?? 0)}`,
      `inset top ${cs.paddingTop} bottom ${cs.paddingBottom}`,
      `missing ${getComputedStyle(document.documentElement).getPropertyValue("--missing").trim() || "0"}  doc ${document.documentElement.getBoundingClientRect().height}`,
      `--tab-gap ${getComputedStyle(document.documentElement).getPropertyValue("--tab-gap").trim() || "unset"}`,
      `app ${Math.round(document.querySelector(".app")?.getBoundingClientRect().height ?? 0)}  bar ${bar ? `${Math.round(bar.top)}-${Math.round(bar.bottom)}` : "none"}`,
    ].join("\n");
  };
  setInterval(show, 1000);
}
