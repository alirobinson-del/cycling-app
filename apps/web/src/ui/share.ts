// Share a planned workout: a 1080×1350 image card (drawn on a canvas, no libraries) and a short
// text description, sent through the phone's share sheet. Falls back to text only, then to
// copying the text, where file sharing isn't supported.
import { buildSession, describeWorkout, type Workout, summarise } from "@coach/core";

const W = 1080;
const H = 1350;
const C = { bg: "#07090c", card: "#11151b", line: "#252c37", text: "#f2f5f8", text2: "#c4ccd6", muted: "#9aa4b2", accent: "#c8f04a", z1: "#5b6677", z2: "#3d8bfd", z3: "#2bc4b4", z4: "#ffb547", z5: "#ff6b3d" };
const zoneColour = (p: number) => (p >= 120 ? C.z5 : p >= 95 ? C.z4 : p >= 76 ? C.z3 : p >= 56 ? C.z2 : C.z1);

export interface ShareInput {
  libraryId: string;
  params: Record<string, number>;
  title: string;
  when: string; // e.g. "Tomorrow, Sun 29 Nov"
  ftp: number;
  purpose?: string;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

function profile(ctx: CanvasRenderingContext2D, w: Workout, x: number, y: number, width: number, height: number) {
  const bars: { s: number; p: number }[] = [];
  for (const b of w.blocks) for (let r = 0; r < b.repeat; r++) for (const st of b.steps) bars.push({ s: st.durationS, p: (st.lowPct + st.highPct) / 2 });
  const total = bars.reduce((t, b) => t + b.s, 0);
  const max = Math.max(115, ...bars.map((b) => b.p));
  let cx = x;
  for (const b of bars) {
    const bw = Math.max(2, (b.s / total) * width - 2);
    const bh = Math.max(8, (b.p / max) * height);
    ctx.fillStyle = zoneColour(b.p);
    ctx.globalAlpha = b.p >= 95 ? 1 : 0.75;
    ctx.beginPath();
    ctx.roundRect(cx, y + height - bh, bw, bh, [6, 6, 0, 0]);
    ctx.fill();
    cx += (b.s / total) * width;
  }
  ctx.globalAlpha = 1;
}

export async function shareImage(s: ShareInput): Promise<Blob> {
  await document.fonts?.ready;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const w = buildSession(s.libraryId, s.params);
  const load = summarise(w);
  const d = describeWorkout(w, s.ftp);
  const pad = 72;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = C.card;
  ctx.beginPath();
  ctx.roundRect(40, 40, W - 80, H - 80, 48);
  ctx.fill();

  ctx.fillStyle = C.accent;
  ctx.font = "600 34px Inter, system-ui, sans-serif";
  ctx.fillText(s.when.toUpperCase(), pad, 140);
  ctx.fillStyle = C.text;
  ctx.font = "700 84px 'Space Grotesk', Inter, sans-serif";
  let y = 240;
  for (const l of wrap(ctx, s.title, W - pad * 2).slice(0, 2)) {
    ctx.fillText(l, pad, y);
    y += 92;
  }
  ctx.fillStyle = C.text2;
  ctx.font = "400 38px Inter, system-ui, sans-serif";
  for (const l of wrap(ctx, d.headline, W - pad * 2).slice(0, 3)) {
    ctx.fillText(l, pad, y + 10);
    y += 52;
  }

  profile(ctx, w, pad, y + 50, W - pad * 2, 260);
  y += 50 + 260 + 30;
  ctx.fillStyle = C.line;
  ctx.fillRect(pad, y, W - pad * 2, 2);

  const stats: [string, string][] = [["Time", `${Math.floor(load.minutes / 60)}:${String(Math.round(load.minutes % 60)).padStart(2, "0")}`], ["Load", `${Math.round(load.tss)} TSS`], ["Threshold+", `${Math.round(load.zones.high)} min`]];
  stats.forEach(([k, v], i) => {
    const x = pad + i * ((W - pad * 2) / 3);
    ctx.fillStyle = C.muted;
    ctx.font = "500 30px Inter, system-ui, sans-serif";
    ctx.fillText(k, x, y + 70);
    ctx.fillStyle = C.text;
    ctx.font = "700 52px 'JetBrains Mono', ui-monospace, monospace";
    ctx.fillText(v, x, y + 135);
  });
  y += 190;

  if (s.purpose) {
    ctx.fillStyle = C.text2;
    ctx.font = "400 34px Inter, system-ui, sans-serif";
    for (const l of wrap(ctx, s.purpose, W - pad * 2).slice(0, 3)) {
      ctx.fillText(l, pad, y + 20);
      y += 48;
    }
  }

  ctx.fillStyle = C.muted;
  ctx.font = "500 28px Inter, system-ui, sans-serif";
  ctx.fillText("Planned with Coach", pad, H - 90);
  return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't draw the image"))), "image/png"));
}

export function shareText(s: ShareInput): string {
  const w = buildSession(s.libraryId, s.params);
  const load = summarise(w);
  const d = describeWorkout(w, s.ftp);
  return `${s.when}: ${s.title}. ${d.headline}. ${Math.round(load.minutes)} min, ${Math.round(load.tss)} TSS.${s.purpose ? ` ${s.purpose}` : ""}`;
}

/** Share through the phone's share sheet. Returns what happened, for a status message. */
export async function shareWorkout(s: ShareInput): Promise<"shared" | "copied" | "cancelled"> {
  const text = shareText(s);
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  try {
    const blob = await shareImage(s);
    const file = new File([blob], `${s.title.replace(/[^\w]+/g, "-").toLowerCase()}.png`, { type: "image/png" });
    if (nav.share && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file], text, title: s.title });
      return "shared";
    }
    if (nav.share) {
      await nav.share({ text, title: s.title });
      return "shared";
    }
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
  }
  await navigator.clipboard?.writeText(text);
  return "copied";
}
