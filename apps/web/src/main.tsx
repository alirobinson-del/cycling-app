import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { layoutDebugOn, showLayoutDebug } from "./layoutDebug";
import "./styles.css";

// iOS home-screen apps (black-translucent status bar) can report a viewport that is short of
// the screen by the status-bar height (874 screen, 812 inner on an iPhone 16 Pro), and WebKit
// then leaves that strip at the bottom black. Fixed elements are clipped at the short height, but
// document content isn't, so the page itself is made taller by the missing strip (html.ios-short
// in styles.css) and the app box is positioned in the document rather than fixed.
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
  const missing = standalone ? Math.max(0, screenH - window.innerHeight) : 0;
  root.classList.toggle("ios-short", missing > 0);
  root.style.setProperty("--missing", `${missing}px`);
  root.style.setProperty("--tab-gap", `${Math.max(10, inset)}px`);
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
