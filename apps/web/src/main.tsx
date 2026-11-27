import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { layoutDebugOn, showLayoutDebug } from "./layoutDebug";
import "./styles.css";

// Where the floating tab bar sits. Installed on iOS, WebKit only draws the app down to
// innerHeight, which can stop short of the screen by the status-bar height; the home indicator
// is then inside that undrawn strip. So the bar keeps clear of the home indicator only by the
// part of it that is actually drawn, and is never placed in the undrawn strip.
function placeTabBar() {
  const root = document.documentElement;
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;bottom:0;padding-bottom:env(safe-area-inset-bottom);visibility:hidden";
  document.body.append(probe);
  const inset = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
  probe.remove();
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const landscape = window.matchMedia?.("(orientation: landscape)").matches;
  const screenH = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
  const undrawn = standalone ? Math.max(0, screenH - window.innerHeight) : 0;
  root.style.setProperty("--tab-gap", `${Math.max(10, inset - undrawn)}px`);
  root.style.removeProperty("--app-h");
}
placeTabBar();
window.addEventListener("resize", placeTabBar);
window.addEventListener("orientationchange", () => setTimeout(placeTabBar, 200));

// Layout readout for diagnosing iPhone sizing: ?debug=layout, or Settings > Screen measurements.
if (new URLSearchParams(location.search).get("debug") === "layout" || layoutDebugOn()) showLayoutDebug();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}
