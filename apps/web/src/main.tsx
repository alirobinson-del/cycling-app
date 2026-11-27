import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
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

// Layout readout for diagnosing iPhone sizing: open the app with ?debug=layout.
if (new URLSearchParams(location.search).get("debug") === "layout") {
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;top:120px;left:12px;right:12px;z-index:99;background:#000c;color:#fff;font:12px monospace;padding:8px;border-radius:8px;white-space:pre";
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;left:0;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);visibility:hidden";
  document.body.append(box, probe);
  const show = () => {
    const cs = getComputedStyle(probe);
    box.textContent = `screen ${screen.width}x${screen.height}\ninner ${innerWidth}x${innerHeight}\nclient ${document.documentElement.clientHeight}\ninset top ${cs.paddingTop} bottom ${cs.paddingBottom}\n--tab-gap ${getComputedStyle(document.documentElement).getPropertyValue("--tab-gap") || "unset"}\napp ${document.querySelector(".app")?.getBoundingClientRect().height}`;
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
