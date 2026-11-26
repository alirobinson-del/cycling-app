import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// iOS home-screen apps report a layout height that is short by part of the safe areas, which
// left a strip under the tab bar. Installed, the app always fills the whole screen, so size it
// to the screen itself. In a browser tab the CSS fallback (100%) applies.
function sizeToScreen() {
  // iOS only (navigator.standalone exists only in Safari on iOS): desktop and Android installs
  // have a window smaller than the screen, so screen.height would push the tab bar off it.
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const root = document.documentElement;
  if (!standalone) {
    root.style.removeProperty("--app-h");
    return;
  }
  const landscape = window.matchMedia?.("(orientation: landscape)").matches;
  const h = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
  root.style.setProperty("--app-h", `${h}px`);
}
sizeToScreen();
window.addEventListener("resize", sizeToScreen);
window.addEventListener("orientationchange", () => setTimeout(sizeToScreen, 200));

// Layout readout for diagnosing iPhone sizing: open the app with ?debug=layout.
if (new URLSearchParams(location.search).get("debug") === "layout") {
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;top:120px;left:12px;right:12px;z-index:99;background:#000c;color:#fff;font:12px monospace;padding:8px;border-radius:8px;white-space:pre";
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;left:0;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);visibility:hidden";
  document.body.append(box, probe);
  const show = () => {
    const cs = getComputedStyle(probe);
    box.textContent = `screen ${screen.width}x${screen.height}\ninner ${innerWidth}x${innerHeight}\nclient ${document.documentElement.clientHeight}\ninset top ${cs.paddingTop} bottom ${cs.paddingBottom}\n--app-h ${getComputedStyle(document.documentElement).getPropertyValue("--app-h") || "unset"}\napp ${document.querySelector(".app")?.getBoundingClientRect().height}`;
  };
  setInterval(show, 1000);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}
