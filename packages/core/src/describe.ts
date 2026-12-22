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

/** How to ride each kind of session: feel (RPE) and pacing advice, for the Bolt's workout notes. */
const COACHING: Record<string, { feel: string; pacing: string[] }> = {
  recovery: { feel: "Very easy, RPE 2. You could chat the whole way.", pacing: ["Keep it in the small ring and spin light. If in doubt, go easier.", "This ride only works if it's easy; there's nothing to gain by pushing."] },
  endurance: { feel: "Steady and comfortable, RPE 3-4. Full sentences, breathing through the nose most of the time.", pacing: ["Keep power smooth on rises: shift down rather than surge over them.", "Eat from the first hour on rides over 90 minutes, about 60 g of carbs an hour."] },
  tempo: { feel: "Comfortably hard, RPE 5-6. Short sentences only.", pacing: ["Settle into the range and hold it; don't drift up as you warm up.", "Seated, steady cadence around 85-95."] },
  threshold: { feel: "Hard but controlled, RPE 7. You can hold it, but you don't want to talk.", pacing: ["Start each rep at the bottom of the range for the first minute, then hold the middle.", "The last rep should feel like the hardest but still in range. If you can't hold the bottom of the range, stop the set there.", "Seated, cadence 85-95, relaxed shoulders."] },
  race_pace: { feel: "Race effort for the distance, RPE 7-8.", pacing: ["Even pacing: first quarter at the bottom of the range, never above it.", "Practise your race position and drinking at speed."] },
  vo2: { feel: "Very hard, RPE 8-9. Breathing heavily by the end of each rep.", pacing: ["Get to target quickly, in the first 15-20 seconds, then hold it; don't start with a sprint.", "Rest really easy between reps so the next one is quality.", "If power drops more than 5% below range for two reps in a row, finish the session."] },
  anaerobic: { feel: "Close to maximal, RPE 9.", pacing: ["Hit each rep hard from the start; it's fine for power to fade in the second half.", "Full recovery between reps: soft pedalling only."] },
  sprint: { feel: "Maximal for a few seconds, RPE 10, then fully easy.", pacing: ["Pick a safe, straight, quiet road. Roll in at moderate speed, then jump out of the saddle.", "Quality over quantity: stop if the sprints get noticeably slower."] },
  test: { feel: "A true maximal 20 minutes, RPE 9-10 by the end.", pacing: ["Start a little below what you think you can hold, at about your FTP, for the first 5 minutes.", "Build in the middle 10 and empty the tank in the last 5.", "Choose a steady road or climb with no junctions; FTP is set at 95% of the 20-minute average."] },
};

/** The ceiling for an easy ride in watts, or null for harder sessions. Easy rides ridden too hard cost
 * the next key session, and a number on the head unit is easier to hold to than "easy". */
export function powerCap(w: Workout, energySystem: string, ftp: number): number | null {
  const pct = energySystem === "recovery" ? 60 : energySystem === "endurance" ? 76 : null;
  // A ride with efforts in it (sprint touches, a tempo finish) has no single ceiling.
  if (!pct || w.blocks.some((b) => b.steps.some((s) => s.highPct > pct))) return null;
  return Math.round((pct * ftp) / 500) * 5;
}

/** A short briefing for the workout notes: what it is, how hard, and how to ride it. */
export function briefing(w: Workout, energySystem: string, ftp: number, opts: { minutes?: number; tss?: number; outdoorNotes?: string } = {}): string {
  const d = describeWorkout(w, ftp);
  const c = COACHING[energySystem] ?? COACHING.endurance!;
  const stats = [opts.minutes ? fmtDur(Math.round(opts.minutes * 60)) : "", opts.tss ? `TSS ${Math.round(opts.tss)}` : ""].filter(Boolean).join(", ");
  return [
    `What: ${d.headline}.${stats ? ` ${stats}.` : ""}`,
    `How hard: ${c.feel}`,
    `How to ride it: ${c.pacing.join(" ")}`,
    ...(powerCap(w, energySystem, ftp) ? [`Power cap: stay under ${powerCap(w, energySystem, ftp)} W, climbs included.`] : []),
    ...(opts.outdoorNotes ? [`Where: ${opts.outdoorNotes}`] : []),
  ].join("\n");
}

/** What each session is for: a short tag for lists, and a plain explanation of why it works. */
export const PURPOSE: Record<string, { short: string; why: string }> = {
  "recovery-spin": { short: "Flush the legs, absorb training", why: "Light pedalling moves blood through tired muscles without adding fatigue, so you absorb the hard days and arrive fresher for the next key session." },
  "z2-endurance": { short: "Aerobic base, low fatigue", why: "Steady zone 2 builds the aerobic engine (more mitochondria, better fat use, stronger heart) that every harder effort sits on, at a cost you recover from overnight." },
  "long-ride": { short: "Endurance and durability", why: "Long steady hours build aerobic capacity and durability, your ability to still produce power late in a ride when most riders fade." },
  "long-ride-late-efforts": { short: "Power when already tired", why: "Hard efforts after two hours train durability directly: holding threshold-type power on tired legs, which is what decides long races and TTs." },
  tempo: { short: "Muscular endurance", why: "Sustained tempo raises the power you can hold for long periods with moderate strain, a bridge between endurance riding and threshold work." },
  "sweet-spot": { short: "Threshold at lower cost", why: "Just under threshold gives a strong stimulus for FTP with less fatigue than full threshold work, so it fits weeks with plenty else going on." },
  "threshold-2x20": { short: "Raise FTP, hold it longer", why: "Long blocks at FTP push the power you can sustain for an hour and train you to hold it steadily, the core of TT and climbing performance." },
  "threshold-3x12": { short: "Raise FTP", why: "Medium-length threshold reps are the classic FTP builder: enough time at intensity to drive adaptation, broken up so you can hold quality." },
  "race-pace-1x40": { short: "Race-pace rehearsal", why: "One long effort at target race power teaches pacing and position at speed, and builds the specific endurance for your event." },
  "threshold-4x8": { short: "Raise FTP, slightly above", why: "Shorter reps at or just over FTP give a high-quality threshold stimulus and touch VO2, lifting the ceiling FTP can rise into." },
  "over-unders": { short: "Clear lactate, handle surges", why: "Alternating just above and below FTP trains your body to clear lactate while still working hard, which is what surges in a race demand." },
  "vo2-30-15": { short: "Raise VO2max", why: "Short on-off reps keep oxygen uptake near its maximum for many minutes, the most time-efficient way to raise your aerobic ceiling." },
  "vo2-5x4": { short: "Raise VO2max", why: "Efforts of a few minutes above FTP push maximal oxygen uptake, lifting the ceiling that FTP and climbing power can rise into." },
  "anaerobic-reps": { short: "Punch above threshold", why: "Hard 1-2 minute efforts build anaerobic capacity: the punch for short climbs, attacks and closing gaps." },
  "sprints-short": { short: "Peak power and snap", why: "Short maximal sprints train neuromuscular power, the top-end snap that wins sprints, with little fatigue." },
  "sprints-30s": { short: "Sprint and anaerobic power", why: "Thirty-second sprints build peak power and anaerobic capacity, and keep your top end sharp during aerobic blocks." },
  "recovery-spin-ups": { short: "Recover, keep legs supple", why: "An easy ride with a few light, fast-pedalling minutes: recovery first, with a little pedalling skill so the legs don't feel flat." },
  "z2-cadence-drills": { short: "Aerobic base plus pedalling", why: "Zone 2 for the aerobic engine, with high-cadence drills that make your pedal stroke smoother and more efficient at speed." },
  "z2-low-cadence": { short: "Climbing feel, aerobic base", why: "Endurance with blocks in a big gear at low cadence. The research says it adds little over normal riding, so it's here as variety and to practise grinding climbs." },
  "z2-sprint-touches": { short: "Base with top-end kept", why: "Aerobic riding with a handful of short sprints, which keeps sprint and neuromuscular power alive during long endurance phases at almost no fatigue cost." },
  "z2-rolling": { short: "Aerobic base, real terrain", why: "Endurance on a rolling route: the climbs nudge the top of zone 2 so you learn to pace hills without spiking into hard efforts." },
  "z2-progressive": { short: "Aerobic base, building", why: "Starts very easy and finishes at the top of endurance, so you get the aerobic stimulus with a gentle build that stays well clear of fatigue." },
  "long-ride-tempo-finish": { short: "Durability on tired legs", why: "Holding tempo at the end of a long ride trains durability, the ability to keep producing power late in a race when everyone else is fading." },
  "long-ride-climbs": { short: "Endurance plus climbing power", why: "A long ride with sweet-spot climbs combines aerobic volume with sustained climbing power, and trains you to repeat it when tired." },
  "tempo-long": { short: "Muscular endurance", why: "Long, steady tempo builds the ability to hold firm pressure for an hour or more, useful for long TTs and breakaways." },
  "tempo-bursts": { short: "Endurance with race snap", why: "Tempo with short bursts mimics the stop-start of real riding: you learn to surge and settle straight back to a steady effort." },
  "sweet-spot-long": { short: "FTP at moderate cost", why: "Long sweet-spot reps give a big dose of threshold-type work with less fatigue than full threshold, ideal for building FTP across a base block." },
  "sweet-spot-progressive": { short: "FTP, stepping up", why: "Each rep climbs through sweet spot towards threshold, so the hardest minutes come when you're already working, without ever going over." },
  "sweet-spot-hills": { short: "FTP on climbs", why: "Sweet spot uphill builds sustainable climbing power and teaches even pacing on gradients, with the descents as built-in recovery." },
  "threshold-2x15": { short: "Raise FTP", why: "Long threshold blocks: a classic way to lift the power you can hold for an hour while learning to pace it evenly." },
  "threshold-5x6": { short: "Raise FTP, sharper reps", why: "Shorter threshold reps at the top of the range: high-quality FTP work that stays controlled because each rep is short." },
  "threshold-ladder": { short: "Raise FTP, keeps it fresh", why: "Threshold reps that grow then shrink: the same FTP stimulus as straight reps, laid out so the session doesn't feel like the last one." },
  "threshold-cruise": { short: "Raise FTP, short rests", why: "Threshold reps with only a minute between, so you spend most of the session near FTP: a dense dose for raising sustainable power." },
  "sub-threshold-4x16": { short: "FTP and durability", why: "Long reps just under threshold, as in Seiler's 4×16 group: lots of time at high sustainable power with manageable fatigue." },
  "threshold-hardstart": { short: "Raise FTP, faster uptake", why: "A hard first minute gets breathing and oxygen uptake up quickly, so more of each rep is spent at a high aerobic load before you settle to threshold." },
  "climb-repeats-threshold": { short: "Climbing FTP", why: "Threshold up a real climb trains sustained power exactly where you use it, with the descent giving you a natural recovery." },
  "threshold-surges": { short: "FTP plus surge tolerance", why: "Near-threshold riding broken by short surges teaches you to absorb accelerations without blowing up, as in a race or fast group ride." },
  "race-pace-3x10": { short: "Race-pace rehearsal", why: "Blocks at target race power in race position build the specific endurance and pacing feel for your event." },
  "tt-simulation": { short: "Race-day rehearsal", why: "A full time-trial dress rehearsal: warm-up, controlled start, even middle and hard finish, so pacing on the day is automatic." },
  "vo2-40-20": { short: "Raise VO2max", why: "Forty-second efforts with short rests keep oxygen uptake high for many minutes, a time-efficient way to raise your aerobic ceiling." },
  "vo2-30-30": { short: "Raise VO2max", why: "Billat's 30/30s hold you near VO2max for longer than one continuous effort would, with each rep short enough to stay high quality." },
  "vo2-hardstart": { short: "Raise VO2max, faster", why: "A hard first minute gets you to near-maximal oxygen uptake sooner, so each rep gives more time at the level that drives VO2max gains." },
  "long-ride-rolling": { short: "Long ride, rolling route", why: "The weekend's easy volume on a rolling route: climbs at the top of endurance add variety without adding fatigue." },
  "long-ride-sprints": { short: "Long ride with sprints", why: "Easy volume with a short sprint every 20 minutes: keeps your top-end power alive at almost no cost to the ride." },
  "long-ride-late-sprints": { short: "Long ride, sprints when tired", why: "Two easy hours, then sprints on tired legs: races are decided by the power you have left late on." },
  "long-ride-progressive": { short: "Long ride, building", why: "Starts very easy and finishes at the top of endurance: trains holding power late in a long ride without any hard efforts." },
  "long-ride-cadence": { short: "Long ride with fast spin", why: "Easy volume with a few minutes of fast pedalling every half hour, for a smoother stroke at the same easy power." },
  "long-ride-tempo-blocks": { short: "Long ride with tempo blocks", why: "Two or three steady tempo blocks in the middle of a long ride: the controlled middle-intensity work of a pyramidal plan, done with an hour already in the legs." },
  "vo2-pmax": { short: "Raise VO2max, 10-mile TT", why: "About 2.5 minutes at the power you could hold for 4-5 minutes, with double rest: the intervals that improved 40 km TT time by 4-6% in highly trained cyclists." },
  "sprints-kristoffersen": { short: "Peak sprint power", why: "Three sets of four maximal seated sprints with full recovery: the protocol that raised 30-second sprint power about 8% in trained cyclists, more than heavy strength work did." },
  "race-pace-long": { short: "50-mile TT pace and fuelling", why: "A long block at 50-mile race pace in position, eating and drinking as on race day: it builds the durability and gut tolerance a two-hour TT needs." },
  "vo2-6x3": { short: "Raise VO2max", why: "Three-minute efforts at VO2 power: long enough to reach maximal oxygen uptake, short enough to repeat many times well." },
  "vo2-varied": { short: "Raise VO2max, varied", why: "Short surges inside each rep raised time near VO2max in Bossi's study for the same perceived effort, so you get more stimulus for the same pain." },
  "vo2-descending": { short: "Raise VO2max, finish strong", why: "Reps get shorter and slightly harder, so you stay near your ceiling as fatigue builds and finish on the hardest minute." },
  "vo2-hill-repeats": { short: "VO2max on climbs", why: "VO2 efforts uphill build the power for 3-5 minute climbs, where gravity keeps power steady and the descent is your recovery." },
  "vo2-pyramid": { short: "Raise VO2max, varied", why: "Efforts of 1 to 3 minutes in a pyramid give a solid VO2 dose with constant changes, which makes the time pass quickly." },
  tabata: { short: "Anaerobic and VO2 punch", why: "Tabata's 20/10s raised both VO2max and anaerobic capacity in the original study, in very little time. Brutal, so used sparingly." },
  "pursuit-2min": { short: "Anaerobic capacity", why: "Two-minute all-in efforts build the capacity to go well above threshold for a short climb or chase, and to recover for the next." },
  "punchy-climbs": { short: "Short-climb punch", why: "Attacking 60-90 second climbs builds the anaerobic punch and power-to-weight that decide short, steep hills." },
  "crit-simulation": { short: "Repeated accelerations", why: "Hard accelerations every minute mimic crit corners, training you to recover from surges while still holding a high pace." },
  "road-race-simulation": { short: "Attack and recover", why: "Steady tempo broken by attacks trains you to cover moves and settle back without sitting up, the pattern of a hard road race." },
  "sprints-standing": { short: "Explosive power", why: "Sprints from almost a standstill in a big gear build maximal force and acceleration, the jump that starts a sprint." },
  "lead-out-sprints": { short: "Sprint when already fast", why: "A hard minute then a sprint trains you to produce top power when already fatigued and at speed, as at the end of a race." },
  "sprints-cadence": { short: "Top-end leg speed", why: "Rolling sprints in a small gear train how fast you can spin, which raises the top speed you can reach in a sprint." },
  openers: { short: "Wake the legs before an event", why: "A few short efforts the day before an event prime the legs so race pace feels normal, without tiring you." },
  "ftp-test-20": { short: "Re-set your training zones", why: "A 20-minute maximal effort re-calibrates FTP so every target in the plan matches your current fitness." },
};

/** One line on where a session fits in the block, from the week type. */
export function planRole(weekType: string, isKey: boolean): string {
  const phase: Record<string, string> = {
    base: "In the base phase the aim is aerobic volume with controlled intensity, laying the foundation for harder work.",
    build: "In the build phase intensity rises to push FTP and VO2max up from the base you've laid.",
    specialty: "In the race-specific phase the work matches the demands of your goal as closely as possible.",
    recovery: "This is an easier week: load drops so your body adapts to the last three weeks and comes back stronger.",
    taper: "This is the taper: volume drops and some intensity stays, so you arrive fresh but sharp.",
    race: "Race week: stay sharp, stay fresh.",
  };
  return `${phase[weekType] ?? ""} ${isKey ? "This is one of the week's key sessions, so it's the one to protect." : "It supports the key sessions without eating into recovery."}`.trim();
}

/** Feel and pacing advice for a session's energy system. */
export function coaching(energySystem: string): { feel: string; pacing: string[] } {
  return COACHING[energySystem] ?? COACHING.endurance!;
}

export interface StructureRow {
  title: string;
  repeat: number;
  steps: { durationS: number; lowW: number; highW: number; zone: number; cue?: string; hard: boolean }[];
}

/** The workout as a table: each block with its repeats and steps in watts and zones. */
export function structure(w: Workout, ftp: number): StructureRow[] {
  return w.blocks.map((b) => ({
    title: b.title ?? "",
    repeat: b.repeat,
    steps: b.steps.map((st) => ({
      durationS: st.durationS,
      lowW: Math.round((st.lowPct / 100) * ftp),
      highW: Math.round((st.highPct / 100) * ftp),
      zone: zoneFor((st.lowPct + st.highPct) / 2).z,
      ...(st.cue ? { cue: st.cue } : {}),
      hard: (st.lowPct + st.highPct) / 2 >= 76,
    })),
  }));
}
