// Sound and haptic cues (docs/motion-sound-touch.md). Synthesised, quiet, never on load.
export type Cue = "tick" | "confirm" | "win";

let ctx: AudioContext | null = null;
let soundOn = true;

export function setSound(on: boolean) {
  soundOn = on;
}

const NOTES: Record<Cue, [freq: number, start: number, dur: number, vol: number][]> = {
  tick: [[1760, 0, 0.03, 0.035]],
  confirm: [[784, 0, 0.12, 0.06], [1175, 0.08, 0.22, 0.06]],
  win: [[659, 0, 0.16, 0.05], [784, 0.09, 0.16, 0.05], [1047, 0.18, 0.4, 0.06]],
};

const VIBRATE: Record<Cue, number | number[]> = { tick: 8, confirm: 14, win: [12, 50, 18] };

export function cue(kind: Cue) {
  try {
    navigator.vibrate?.(VIBRATE[kind]);
    if (!soundOn) return;
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = "ambient"; // respect the silent switch, don't stop music
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return;
    ctx ??= new C();
    const t = ctx.currentTime;
    for (const [f, s, d, v] of NOTES[kind]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + s);
      g.gain.linearRampToValueAtTime(v, t + s + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + s + d);
      o.connect(g).connect(ctx.destination);
      o.start(t + s);
      o.stop(t + s + d + 0.02);
    }
  } catch {
    // Cues are decoration; never let them break the app.
  }
}
