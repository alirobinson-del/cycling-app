// Plain-language session descriptions (what a ride is, which zone, how many, what rest)
// and the power-profile scoring behind the Progress spider chart.

import type { Block, Step, Workout } from "./types";

/** Coggan power zones by %FTP. */
export const ZONES = [
  { z: 1, name: "recovery", max: 55 },
  { z: 2, name: "endurance", max: 75 },
  { z: 3, name: "tempo", max: 90 },
  { z: 4, name: "threshold", max: 105 },
  { z: 5, name: "VO2max", max: 120 },
  { z: 6, name: "anaerobic", max: 150 },
  { z: 7, name: "sprint", max: Infinity },
] as const;

export function zoneFor(pct: number): (typeof ZONES)[number] {
  return ZONES.find((z) => pct <= z.max) ?? ZONES[6];
}

export function fmtDur(s: number): string {
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 120) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${String(m % 60).padStart(2, "0")}`;
}

/** "at 402–413 W", or "all out (546 W+)" for sprints. */
function watts(step: Step, ftp: number): string {
  const lo = Math.round((step.lowPct / 100) * ftp);
  if (step.highPct >= 180) return `all out (${lo} W+)`;
  const hi = Math.round((step.highPct / 100) * ftp);
  return lo === hi ? `at ${lo} W` : `at ${lo}–${hi} W`;
}

const mid = (s: Step) => (s.lowPct + s.highPct) / 2;
const zoneLabel = (s: Step) => {
  const z = zoneFor(mid(s));
  return `Z${z.z} ${z.name}`;
};
const isEasy = (s: Step) => mid(s) < 76;
const signature = (b: Block) => `${b.repeat}|${b.steps.map((s) => `${s.durationS}:${s.lowPct}-${s.highPct}`).join(",")}`;

export interface Description {
  /** One line for lists, e.g. "4 × 8 min at 402–413 W (Z4 threshold), 4 min easy". */
  headline: string;
  /** Full structure, warm-up to cool-down. */
  lines: string[];
  /** Dominant zone of the main set. */
  zone: number;
}

export function describeWorkout(w: Workout, ftp: number): Description {
  const lines: string[] = [];
  const main: Block[] = [];
  for (const b of w.blocks) {
    const total = b.steps.reduce((t, s) => t + s.durationS, 0) * b.repeat;
    if (/warm/i.test(b.title ?? "")) lines.push(`Warm up ${fmtDur(total)}${b.steps.some((s) => !isEasy(s)) ? ", with a short opener" : ""}`);
    else if (/cool/i.test(b.title ?? "")) lines.push(`Cool down ${fmtDur(total)}`);
    else main.push(b);
  }

  // Collapse repeated sets (e.g. three identical 30/15 sets with easy riding between).
  const work = main.filter((b) => !/rest/i.test(b.title ?? ""));
  const rests = main.filter((b) => !work.includes(b));
  const groups: { block: Block; count: number }[] = [];
  for (const b of work) {
    const g = groups.find((x) => signature(x.block) === signature(b));
    if (g) g.count++;
    else groups.push({ block: b, count: 1 });
  }

  const mainLines = groups.map(({ block: b, count }) => {
    const hard = b.steps.filter((s) => !isEasy(s));
    const easy = b.steps.filter(isEasy);
    let text: string;
    if (b.repeat === 1 && hard.length === 0) {
      const s = b.steps[0]!;
      text = `${fmtDur(s.durationS)} steady ${watts(s, ftp)} (${zoneLabel(s)})`;
    } else if (b.repeat === 1 && b.steps.length === 1) {
      const s = b.steps[0]!;
      text = `${fmtDur(s.durationS)} ${watts(s, ftp)} (${zoneLabel(s)})`;
    } else if (hard.length === 1) {
      const h = hard[0]!;
      const rest = easy.reduce((t, s) => t + s.durationS, 0);
      const reps = b.repeat > 1 ? `${b.repeat} × ` : "";
      text = `${reps}${fmtDur(h.durationS)} ${watts(h, ftp)} (${zoneLabel(h)})${rest ? `, ${fmtDur(rest)} easy ${b.repeat > 1 ? "between" : "after"}` : ""}`;
    } else if (hard.length > 2 && hard.length % 2 === 0 && hard.every((s, i) => signature({ repeat: 1, steps: [s] }) === signature({ repeat: 1, steps: [hard[i % 2]!] }))) {
      // Alternating pattern such as over-unders: name one round and count it.
      const [u, o] = [hard[0]!, hard[1]!];
      const rest = easy.reduce((t, s) => t + s.durationS, 0);
      text = `${b.repeat} × (${hard.length / 2} rounds of ${fmtDur(u.durationS)} ${watts(u, ftp)} / ${fmtDur(o.durationS)} ${watts(o, ftp)}) (${zoneLabel(o)})${rest ? `, ${fmtDur(rest)} easy between` : ""}`;
    } else {
      const parts = b.steps.map((s) => `${fmtDur(s.durationS)} ${watts(s, ftp)}`).join(", ");
      text = `${b.repeat > 1 ? `${b.repeat} × (` : ""}${parts}${b.repeat > 1 ? ")" : ""} (${zoneLabel(hard[0] ?? b.steps[0]!)})`;
    }
    return count > 1 ? `${count} sets of ${text}` : text;
  });
  if (rests.length && groups.some((g) => g.count > 1)) {
    const r = rests[0]!.steps.reduce((t, s) => t + s.durationS, 0);
    mainLines.push(`${fmtDur(r)} easy between sets`);
  }
  // Late efforts after a steady opening (durability rides).
  const out = [...lines.slice(0, 1).filter((l) => l.startsWith("Warm")), ...mainLines, ...lines.filter((l) => l.startsWith("Cool"))];

  const hardest = main.flatMap((b) => b.steps).reduce<Step | null>((a, s) => (!a || mid(s) > mid(a) ? s : a), null);
  const keyStep = main.flatMap((b) => b.steps).filter((s) => !isEasy(s)).sort((a, b) => b.durationS - a.durationS)[0] ?? hardest;
  return { headline: mainLines.join(", then ") || "Easy riding", lines: out, zone: keyStep ? zoneFor(mid(keyStep)).z : 1 };
}

/** Power-profile reference in W/kg (men), untrained to world class. Coggan's table for
 * 5 s, 1 min, 5 min and FTP; 30 s, 3 min, 20 min and 60 min interpolated. Indicative only. */
export const PROFILE_REF: Record<number, { label: string; low: number; high: number }> = {
  5: { label: "5 s", low: 10.17, high: 24.04 },
  30: { label: "30 s", low: 7.5, high: 16.0 },
  60: { label: "1 min", low: 5.64, high: 11.5 },
  180: { label: "3 min", low: 3.2, high: 8.8 },
  300: { label: "5 min", low: 2.33, high: 7.6 },
  1200: { label: "20 min", low: 2.0, high: 6.7 },
  3600: { label: "60 min", low: 1.86, high: 6.4 },
};

export const PROFILE_DURATIONS = [5, 30, 60, 180, 300, 1200, 3600];

/** 0-100 position between untrained and world class for each duration. */
export function profileScores(bests: Record<number, number | null | undefined>, weightKg: number): Record<number, number | null> {
  const out: Record<number, number | null> = {};
  for (const d of PROFILE_DURATIONS) {
    const w = bests[d];
    const ref = PROFILE_REF[d]!;
    out[d] = w ? Math.max(0, Math.min(100, ((w / weightKg - ref.low) / (ref.high - ref.low)) * 100)) : null;
  }
  return out;
}
