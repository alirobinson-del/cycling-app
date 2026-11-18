// Workout compiler for Intervals.icu text (spec 4.5 step 4).
// Supported subset only: %FTP power ranges, repeats, plain-text cues. No ramps and
// no mixed target types, because Intervals.icu's Wahoo upload rejects or silently
// drops them.

import type { Block, Step, Workout } from "./types";

const MAX_PCT = 200;

export class WorkoutError extends Error {}

function fmtDuration(totalS: number): string {
  if (!Number.isInteger(totalS) || totalS <= 0) throw new WorkoutError(`Bad duration: ${totalS}`);
  const h = Math.floor(totalS / 3600);
  const m = Math.floor((totalS % 3600) / 60);
  const s = totalS % 60;
  return [h ? `${h}h` : "", m ? `${m}m` : "", s ? `${s}s` : ""].join("");
}

function fmtPower(step: Step): string {
  const lo = Math.round(step.lowPct);
  const hi = Math.round(step.highPct);
  if (lo <= 0 || hi > MAX_PCT || lo > hi) throw new WorkoutError(`Bad power range: ${lo}-${hi}%`);
  return lo === hi ? `${lo}%` : `${lo}-${hi}%`;
}

function cleanCue(cue: string): string {
  // Cues must not contain anything the parser could read as a duration or power.
  const c = cue.replace(/[\n\r]/g, " ").trim();
  if (/\d+\s*(h|m|s|%)\b/i.test(c) || c.startsWith("-")) throw new WorkoutError(`Cue looks like a step: "${c}"`);
  return c;
}

/** Compile to Intervals.icu workout text. */
export function compile(w: Workout): string {
  if (w.blocks.length === 0) throw new WorkoutError("Workout has no blocks");
  const out: string[] = [];
  for (const b of w.blocks) {
    if (!Number.isInteger(b.repeat) || b.repeat < 1) throw new WorkoutError(`Bad repeat: ${b.repeat}`);
    if (b.steps.length === 0) throw new WorkoutError("Block has no steps");
    if (b.title) out.push(cleanCue(b.title));
    if (b.repeat > 1) out.push(`${b.repeat}x`);
    for (const s of b.steps) {
      const cue = s.cue ? `${cleanCue(s.cue)} ` : "";
      out.push(`- ${cue}${fmtDuration(s.durationS)} ${fmtPower(s)}`);
    }
    out.push("");
  }
  return out.join("\n").trimEnd() + "\n";
}

const STEP_RE = /^-\s+(?:(.*?)\s+)?(\d+h(?:\d+m)?(?:\d+s)?|\d+m(?:\d+s)?|\d+s)\s+(\d+)(?:-(\d+))?%$/;

function parseDuration(d: string): number {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(d);
  if (!m || d === "") throw new WorkoutError(`Bad duration: ${d}`);
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/** Parse the subset that `compile` emits. Any unrecognised line is an error, never ignored. */
export function parse(text: string, name = "parsed"): Workout {
  const blocks: Block[] = [];
  let cur: Block | null = null;
  let pendingTitle: string | undefined;
  let pendingRepeat = 1;

  const close = () => {
    if (cur) blocks.push(cur);
    cur = null;
  };

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "") {
      close();
      continue;
    }
    const rep = /^(\d+)x$/.exec(line);
    if (rep) {
      close();
      pendingRepeat = Number(rep[1]);
      continue;
    }
    if (line.startsWith("-")) {
      const m = STEP_RE.exec(line);
      if (!m) throw new WorkoutError(`Unparseable step: "${line}"`);
      if (!cur) {
        cur = { repeat: pendingRepeat, steps: [] };
        if (pendingTitle) cur.title = pendingTitle;
        pendingTitle = undefined;
        pendingRepeat = 1;
      }
      const lo = Number(m[3]);
      const hi = m[4] ? Number(m[4]) : lo;
      const step: Step = { durationS: parseDuration(m[2] ?? ""), lowPct: lo, highPct: hi };
      if (m[1]) step.cue = m[1];
      cur.steps.push(step);
      continue;
    }
    if (cur) throw new WorkoutError(`Text inside a block: "${line}"`);
    pendingTitle = line;
  }
  close();
  if (blocks.length === 0) throw new WorkoutError("No steps found");
  return { name, blocks };
}

/** Duration in seconds. */
export function durationS(w: Workout): number {
  return w.blocks.reduce((t, b) => t + b.repeat * b.steps.reduce((s, st) => s + st.durationS, 0), 0);
}

/** Estimated TSS: sum of hours × IF² × 100, using the middle of each range. */
export function estimateTss(w: Workout): number {
  let tss = 0;
  for (const b of w.blocks) {
    for (const s of b.steps) {
      const intensity = (s.lowPct + s.highPct) / 200;
      tss += b.repeat * (s.durationS / 3600) * intensity * intensity * 100;
    }
  }
  return tss;
}

/** Spec rule 13: compile, parse back, and require load within 5%. Returns the text. */
export function compileChecked(w: Workout): string {
  const text = compile(w);
  const back = parse(text, w.name);
  const a = estimateTss(w);
  const b = estimateTss(back);
  if (Math.abs(a - b) > 0.05 * Math.max(a, 1)) throw new WorkoutError(`Load mismatch after round trip: ${a} vs ${b}`);
  if (durationS(back) !== durationS(w)) throw new WorkoutError("Duration mismatch after round trip");
  return text;
}
