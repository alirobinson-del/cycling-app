// Session library v1 (spec 4.4). Only sessions with a source in the evidence review.
// Power is %FTP. Each entry builds a Workout from parameters within its ranges.

import type { Block, LibraryEntry, ParamSpec, Params, Step, Workout } from "./types";

const st = (min: number, lo: number, hi: number, cue?: string): Step =>
  cue ? { durationS: Math.round(min * 60), lowPct: lo, highPct: hi, cue } : { durationS: Math.round(min * 60), lowPct: lo, highPct: hi };
const sec = (s: number, lo: number, hi: number, cue?: string): Step =>
  cue ? { durationS: s, lowPct: lo, highPct: hi, cue } : { durationS: s, lowPct: lo, highPct: hi };
const once = (title: string, ...steps: Step[]): Block => ({ title, repeat: 1, steps });
const rep = (repeat: number, title: string, ...steps: Step[]): Block => ({ title, repeat, steps });

const warmup = (hard = false): Block =>
  hard
    ? once("Warm up", st(10, 50, 60), st(5, 65, 75), st(1, 95, 105, "Opener"), st(4, 50, 60))
    : once("Warm up", st(10, 50, 60), st(5, 65, 75));
const cooldown = (): Block => once("Cool down", st(10, 45, 55));

const p = (min: number, max: number, def: number, unit?: string): ParamSpec => (unit ? { min, max, default: def, unit } : { min, max, default: def });

const STD_ABORT_LONG = [
  "Cut a rep after two consecutive reps more than 5% below target (lap average).",
  "Convert to endurance if heart rate is more than 5 bpm above normal on rep one.",
];
const STD_ABORT_VO2 = [
  "End the set when power drops below 95% of the first rep's target twice in a row.",
  "Convert to endurance if heart rate is more than 5 bpm above normal on rep one.",
];
const STD_ABORT_SPRINT = ["Stop if the first sprint is more than 8% below your recent 5-second best."];

type Def = Omit<LibraryEntry, "variants"> & { variants?: LibraryEntry["variants"] };
const entry = (d: Def): LibraryEntry => ({ variants: {}, ...d });

export const LIBRARY: LibraryEntry[] = [
  entry({
    id: "recovery-spin", name: "Recovery spin", energySystem: "recovery", isKey: false,
    evidenceGrade: "moderate", source: "Seiler; Meeusen et al. 2013 (unloading)", terrain: "flat_loop",
    outdoorNotes: "Flat roads, small gears. Keep it genuinely easy.", abortRules: [],
    params: { minutes: p(30, 75, 45, "min") },
    build: (x) => ({ name: "Recovery spin", blocks: [once("Easy", st(x.minutes!, 45, 55))] }),
  }),
  entry({
    id: "z2-endurance", name: "Endurance", energySystem: "endurance", isKey: false,
    evidenceGrade: "strong", source: "Rosenblat et al. 2025; Oliveira et al. 2024 (large easy base)", terrain: "any",
    outdoorNotes: "Steady Zone 2. Soft-pedal descents, don't chase climbs.", abortRules: [],
    params: { minutes: p(45, 180, 90, "min") },
    variants: { longer: "long-ride", easier: "recovery-spin" },
    build: (x) => ({ name: "Endurance", blocks: [once("Steady", st(x.minutes!, 60, 72))] }),
  }),
  entry({
    id: "long-ride", name: "Long ride", energySystem: "endurance", isKey: false,
    evidenceGrade: "moderate", source: "Spragg et al. 2022; Maunder et al. (durability)", terrain: "any",
    outdoorNotes: "Fuel every 30-45 minutes. Hilly routes are fine at endurance effort.", abortRules: [],
    params: { minutes: p(150, 300, 210, "min") },
    variants: { harder: "long-ride-late-efforts", shorter: "z2-endurance" },
    build: (x) => ({ name: "Long ride", blocks: [once("Steady", st(x.minutes!, 60, 72))] }),
  }),
  entry({
    id: "long-ride-late-efforts", name: "Long ride with late efforts", energySystem: "endurance", isKey: true,
    evidenceGrade: "moderate", source: "Leo et al. 2024; Spragg et al. 2022 (durability)", terrain: "flat_loop",
    outdoorNotes: "Efforts start after about 2 hours. Pick a flat stretch for them.", abortRules: STD_ABORT_LONG,
    params: { minutes: p(180, 300, 210, "min"), reps: p(2, 4, 2), effort_min: p(10, 30, 15, "min"), effort_pct: p(85, 95, 88, "%FTP") },
    variants: { easier: "long-ride" },
    build: (x) => {
      const effortTotal = x.reps! * x.effort_min! + (x.reps! - 1) * 5;
      const steady = x.minutes! - effortTotal - 15;
      return {
        name: "Long ride with late efforts",
        blocks: [
          once("Steady", st(steady, 60, 72)),
          rep(x.reps!, "Late efforts", st(x.effort_min!, x.effort_pct! - 2, x.effort_pct! + 2, "Press lap"), st(5, 55, 65)),
          once("Cool down", st(10, 50, 60)),
        ],
      } satisfies Workout;
    },
  }),
  entry({
    id: "tempo", name: "Tempo", energySystem: "tempo", isKey: false,
    evidenceGrade: "weak", source: "Coaching practice; pyramidal distribution (Rosenblat et al. 2025)", terrain: "flat_loop",
    outdoorNotes: "Good for a headwind leg or an extended commute.", abortRules: [],
    params: { reps: p(2, 4, 3), rep_min: p(10, 20, 10, "min"), rest_min: p(3, 6, 5, "min") },
    variants: { easier: "z2-endurance", harder: "threshold-2x20" },
    build: (x) => ({ name: "Tempo", blocks: [warmup(), rep(x.reps!, "Tempo", st(x.rep_min!, 76, 87, "Press lap"), st(x.rest_min!, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "sweet-spot", name: "Sweet spot", energySystem: "threshold", isKey: true,
    evidenceGrade: "weak", source: "Practitioner method; no RCT as a named method", terrain: "flat_loop",
    outdoorNotes: "Steady roads with few junctions.", abortRules: STD_ABORT_LONG,
    params: { reps: p(2, 4, 3), rep_min: p(10, 20, 15, "min"), rest_min: p(3, 6, 5, "min") },
    build: (x) => ({ name: "Sweet spot", blocks: [warmup(), rep(x.reps!, "Sweet spot", st(x.rep_min!, 88, 93, "Press lap"), st(x.rest_min!, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "threshold-2x20", name: "Threshold 2 × 20", energySystem: "threshold", isKey: true,
    evidenceGrade: "weak", source: "Coaching practice; threshold durability (evidence review s.2)", terrain: "flat_loop",
    outdoorNotes: "Pace on lap average, not instant power.", abortRules: STD_ABORT_LONG,
    params: { reps: p(1, 3, 2), rep_min: p(12, 25, 20, "min"), rest_min: p(4, 8, 5, "min"), work_pct: p(94, 100, 97, "%FTP") },
    variants: { easier: "tempo", harder: "race-pace-1x40", shorter: "threshold-3x12" },
    build: (x) => ({ name: "Threshold", blocks: [warmup(true), rep(x.reps!, "Threshold", st(x.rep_min!, x.work_pct! - 2, x.work_pct! + 2, "Press lap"), st(x.rest_min!, 50, 60)), cooldown()] }),
  }),
  entry({
    id: "threshold-3x12", name: "Threshold 3 × 12", energySystem: "threshold", isKey: true,
    evidenceGrade: "moderate", source: "Seiler et al. 2013 (longer intervals near threshold)", terrain: "steady_climb",
    outdoorNotes: "Works on long drags or chained climbs.", abortRules: STD_ABORT_LONG,
    params: { reps: p(2, 4, 3), rep_min: p(10, 15, 12, "min"), rest_min: p(4, 6, 5, "min"), work_pct: p(96, 103, 100, "%FTP") },
    variants: { longer: "threshold-2x20", harder: "threshold-4x8" },
    build: (x) => ({ name: "Threshold 3 × 12", blocks: [warmup(true), rep(x.reps!, "Threshold", st(x.rep_min!, x.work_pct! - 2, x.work_pct! + 2, "Press lap"), st(x.rest_min!, 50, 60)), cooldown()] }),
  }),
  entry({
    id: "race-pace-1x40", name: "Race pace 1 × 40", energySystem: "race_pace", isKey: true,
    evidenceGrade: "weak", source: "TT specificity (evidence review s.3); coaching practice", terrain: "flat_loop",
    outdoorNotes: "Even pacing, 5-10% more into headwinds and up drags. First 3 minutes no more than 5% over target.",
    abortRules: STD_ABORT_LONG,
    params: { rep_min: p(25, 50, 40, "min"), work_pct: p(92, 100, 97, "%FTP") },
    variants: { easier: "threshold-2x20" },
    build: (x) => ({ name: "Race pace", blocks: [warmup(true), once("Race pace", st(x.rep_min!, x.work_pct! - 2, x.work_pct! + 2, "Press lap")), cooldown()] }),
  }),
  entry({
    id: "threshold-4x8", name: "Threshold 4 × 8", energySystem: "threshold", isKey: true,
    evidenceGrade: "moderate", source: "Seiler et al. 2013 (4 × 8 best of 4×4, 4×8, 4×16)", terrain: "steady_climb",
    outdoorNotes: "Steady climb or a quiet flat road. Hold the floor for the first 2 minutes, then build.",
    abortRules: STD_ABORT_LONG,
    params: { reps: p(3, 5, 4), rep_min: p(6, 10, 8, "min"), rest_min: p(3, 5, 4, "min"), work_pct: p(102, 108, 105, "%FTP") },
    variants: { easier: "threshold-3x12", harder: "vo2-5x4", shorter: "threshold-3x12" },
    build: (x) => ({ name: "Threshold 4 × 8", blocks: [warmup(true), rep(x.reps!, "Threshold", st(x.rep_min!, x.work_pct! - 2, x.work_pct! + 1, "Press lap"), st(x.rest_min!, 50, 60)), cooldown()] }),
  }),
  entry({
    id: "over-unders", name: "Over-unders", energySystem: "threshold", isKey: true,
    evidenceGrade: "weak", source: "Practitioner method; no RCT in trained cyclists", terrain: "flat_loop",
    outdoorNotes: "Rolling roads suit the surges.", abortRules: STD_ABORT_LONG,
    params: { sets: p(2, 4, 3), rest_min: p(4, 6, 5, "min") },
    build: (x) => ({
      name: "Over-unders",
      blocks: [warmup(true), rep(x.sets!, "Over-unders", st(2, 93, 96, "Under"), st(1, 103, 106, "Over"), st(2, 93, 96, "Under"), st(1, 103, 106, "Over"), st(2, 93, 96, "Under"), st(1, 103, 106, "Over"), st(x.rest_min!, 50, 60)), cooldown()],
    }),
  }),
  entry({
    id: "vo2-30-15", name: "30/15s", energySystem: "vo2", isKey: true,
    evidenceGrade: "moderate", source: "Rønnestad et al. 2015, 2020 (30/15 beat 4×5)", terrain: "steady_climb",
    outdoorNotes: "Pace on 3-second power. Hold the first set slightly back so the sets stay even.",
    abortRules: STD_ABORT_VO2,
    params: { sets: p(2, 3, 3), reps: p(10, 13, 13), on_pct: p(115, 125, 120, "%FTP"), set_rest_min: p(3, 4, 3, "min") },
    variants: { easier: "threshold-4x8", shorter: "vo2-5x4" },
    build: (x) => {
      const blocks: Block[] = [warmup(true)];
      for (let i = 0; i < x.sets!; i++) {
        blocks.push(rep(x.reps!, `Set ${["one", "two", "three"][i]}`, sec(30, x.on_pct! - 3, x.on_pct! + 3), sec(15, 45, 55)));
        if (i < x.sets! - 1) blocks.push(once("Set rest", st(x.set_rest_min!, 50, 60)));
      }
      blocks.push(cooldown());
      return { name: "30/15s", blocks };
    },
  }),
  entry({
    id: "vo2-5x4", name: "VO2 5 × 4", energySystem: "vo2", isKey: true,
    evidenceGrade: "moderate", source: "Rønnestad et al. 2015; Seiler et al. 2013; Norte et al. 2024", terrain: "steady_climb",
    outdoorNotes: "Climbs of 4-5 minutes, e.g. Ditchling Beacon or Steyning Bostal. Pace on 10-second power.",
    abortRules: STD_ABORT_VO2,
    params: { reps: p(4, 6, 5), rep_min: p(3, 5, 4, "min"), work_pct: p(108, 120, 114, "%FTP") },
    variants: { easier: "threshold-4x8", harder: "vo2-30-15" },
    build: (x) => ({ name: "VO2 intervals", blocks: [warmup(true), rep(x.reps!, "VO2", st(x.rep_min!, x.work_pct! - 3, x.work_pct! + 3, "Press lap"), st(x.rep_min!, 50, 60)), cooldown()] }),
  }),
  entry({
    id: "anaerobic-reps", name: "Anaerobic reps", energySystem: "anaerobic", isKey: true,
    evidenceGrade: "weak", source: "Sprint/HIIT equivalence (evidence review s.5); W' trainability unmeasured", terrain: "steady_climb",
    outdoorNotes: "Short steep climbs or a quiet straight. Full recovery between reps.",
    abortRules: STD_ABORT_VO2,
    params: { reps: p(4, 8, 6), rep_s: p(60, 180, 90, "s"), rest_min: p(3, 5, 4, "min"), work_pct: p(122, 140, 130, "%FTP") },
    variants: { easier: "vo2-5x4" },
    build: (x) => ({ name: "Anaerobic reps", blocks: [warmup(true), rep(x.reps!, "Hard reps", sec(x.rep_s!, x.work_pct! - 4, x.work_pct! + 4, "Press lap"), st(x.rest_min!, 45, 55)), cooldown()] }),
  }),
  entry({
    id: "sprints-short", name: "Short sprints", energySystem: "sprint", isKey: true,
    evidenceGrade: "moderate", source: "Kristoffersen et al. 2019; Almquist et al. 2020", terrain: "quiet_sprint_road",
    outdoorNotes: "Quiet road with long sightlines. Seated and standing starts.",
    abortRules: STD_ABORT_SPRINT,
    params: { reps: p(6, 10, 8), rep_s: p(8, 15, 12, "s"), rest_min: p(4, 6, 5, "min") },
    variants: { longer: "sprints-30s" },
    build: (x) => ({ name: "Short sprints", blocks: [warmup(true), rep(x.reps!, "Sprints", sec(x.rep_s!, 150, 200, "All out"), st(x.rest_min!, 45, 55)), cooldown()] }),
  }),
  entry({
    id: "sprints-30s", name: "30-second sprints", energySystem: "sprint", isKey: true,
    evidenceGrade: "moderate", source: "Almquist et al. 2020 (30 s sprints kept 20-min power)", terrain: "quiet_sprint_road",
    outdoorNotes: "Quiet road, slight drag is ideal.", abortRules: STD_ABORT_SPRINT,
    params: { reps: p(4, 6, 4), rest_min: p(4, 6, 5, "min") },
    variants: { shorter: "sprints-short" },
    build: (x) => ({ name: "30-second sprints", blocks: [warmup(true), rep(x.reps!, "Sprints", sec(30, 140, 200, "All out"), st(x.rest_min!, 45, 55)), cooldown()] }),
  }),
  entry({
    id: "openers", name: "Openers", energySystem: "race_pace", isKey: false,
    evidenceGrade: "weak", source: "Taper practice (openers tagged weak in evidence review)", terrain: "flat_loop",
    outdoorNotes: "Day before a race. Short and sharp, then home.", abortRules: [],
    params: { minutes: p(40, 75, 50, "min"), reps: p(2, 4, 3) },
    build: (x) => ({
      name: "Openers",
      blocks: [once("Easy", st(x.minutes! - 15 - x.reps! * 4, 55, 68)), rep(x.reps!, "Openers", st(1, 100, 110, "Race pace"), st(3, 50, 60)), once("Cool down", st(15, 50, 60))],
    }),
  }),
  entry({
    id: "ftp-test-20", name: "FTP check (20 min)", energySystem: "test", isKey: true,
    evidenceGrade: "moderate", source: "Borszcz et al. 2018 (20-min test reliable, CV 2.9%)", terrain: "flat_loop",
    outdoorNotes: "Flat loop or steady climb with no junctions. Zero-offset the power meter first.", abortRules: [],
    params: {},
    build: () => ({
      name: "FTP check",
      blocks: [warmup(true), once("Blow-out", st(5, 105, 115, "Hard"), st(10, 50, 60)), once("Test", st(20, 95, 110, "Best even effort")), cooldown()],
    }),
  }),
];

export const LIBRARY_BY_ID: Record<string, LibraryEntry> = Object.fromEntries(LIBRARY.map((e) => [e.id, e]));

export class ParamError extends Error {}

/** Fill defaults and reject anything outside the entry's ranges (spec rule 14). */
export function resolveParams(entry: LibraryEntry, given: Params = {}): Params {
  const out: Params = {};
  for (const k of Object.keys(given)) if (!(k in entry.params)) throw new ParamError(`${entry.id}: unknown parameter "${k}"`);
  for (const [k, spec] of Object.entries(entry.params)) {
    const v = given[k] ?? spec.default;
    if (!Number.isFinite(v) || v < spec.min || v > spec.max) throw new ParamError(`${entry.id}: ${k}=${v} outside ${spec.min}-${spec.max}`);
    out[k] = v;
  }
  return out;
}

export function buildSession(id: string, given: Params = {}): Workout {
  const e = LIBRARY_BY_ID[id];
  if (!e) throw new ParamError(`Unknown session "${id}"`);
  return e.build(resolveParams(e, given));
}
