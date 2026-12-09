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
    params: { minutes: p(180, 300, 210, "min"), reps: p(2, 3, 2), effort_min: p(10, 20, 15, "min"), effort_pct: p(85, 92, 88, "%FTP") },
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
    evidenceGrade: "practice_only", source: "Practitioner method; no RCT as a named method", terrain: "flat_loop",
    outdoorNotes: "Steady roads with few junctions.", abortRules: STD_ABORT_LONG,
    params: { reps: p(2, 4, 3), rep_min: p(10, 20, 15, "min"), rest_min: p(3, 6, 5, "min") },
    build: (x) => ({ name: "Sweet spot", blocks: [warmup(), rep(x.reps!, "Sweet spot", st(x.rep_min!, 88, 93, "Press lap"), st(x.rest_min!, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "threshold-2x20", name: "Threshold 2 × 20", energySystem: "threshold", isKey: true,
    evidenceGrade: "weak", source: "Coaching practice; threshold durability (evidence review s.2)", terrain: "flat_loop",
    outdoorNotes: "Pace on lap average, not instant power.", abortRules: STD_ABORT_LONG,
    params: { reps: p(1, 3, 2), rep_min: p(12, 20, 20, "min"), rest_min: p(4, 8, 5, "min"), work_pct: p(94, 100, 97, "%FTP") },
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
    evidenceGrade: "practice_only", source: "TT specificity: long intervals at race pace (Newton, British Cycling); no trial of the format", terrain: "flat_loop",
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
    params: { reps: p(3, 5, 4), rep_min: p(6, 8, 8, "min"), rest_min: p(3, 5, 4, "min"), work_pct: p(102, 105, 105, "%FTP") },
    variants: { easier: "threshold-3x12", harder: "vo2-5x4", shorter: "threshold-3x12" },
    build: (x) => ({ name: "Threshold 4 × 8", blocks: [warmup(true), rep(x.reps!, "Threshold", st(x.rep_min!, x.work_pct! - 2, x.work_pct! + 1, "Press lap"), st(x.rest_min!, 50, 60)), cooldown()] }),
  }),
  entry({
    id: "over-unders", name: "Over-unders", energySystem: "threshold", isKey: true,
    evidenceGrade: "practice_only", source: "Practitioner method; no RCT in trained cyclists", terrain: "flat_loop",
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
    params: { sets: p(2, 3, 3), reps: p(10, 13, 13), on_pct: p(115, 122, 120, "%FTP"), set_rest_min: p(3, 4, 3, "min") },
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
    params: { reps: p(4, 6, 5), rep_min: p(3, 5, 4, "min"), work_pct: p(108, 118, 114, "%FTP") },
    variants: { easier: "threshold-4x8", harder: "vo2-30-15" },
    build: (x) => ({ name: "VO2 intervals", blocks: [warmup(true), rep(x.reps!, "VO2", st(x.rep_min!, x.work_pct! - 3, x.work_pct! + 3, "Press lap"), st(x.rep_min!, 50, 60)), cooldown()] }),
  }),
  entry({
    id: "anaerobic-reps", name: "Anaerobic reps", energySystem: "anaerobic", isKey: true,
    evidenceGrade: "weak", source: "Sprint/HIIT equivalence (evidence review s.5); W' trainability unmeasured", terrain: "steady_climb",
    outdoorNotes: "Short steep climbs or a quiet straight. Full recovery between reps.",
    abortRules: STD_ABORT_VO2,
    params: { reps: p(4, 6, 6), rep_s: p(60, 120, 90, "s"), rest_min: p(3, 5, 4, "min"), work_pct: p(122, 140, 130, "%FTP") },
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
    evidenceGrade: "practice_only", source: "Taper practice (openers tagged weak in evidence review)", terrain: "flat_loop",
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
  // ---------- Library v2: variety (Nov 2026). Formats seen across JOIN, TrainerRoad, Zwift and
  // Xert, kept only where the energy system has support in the evidence review; the format
  // itself is often practice-based, and graded so. ----------

  // Recovery and endurance variety
  entry({
    id: "recovery-spin-ups", name: "Recovery with spin-ups", energySystem: "recovery", isKey: false,
    evidenceGrade: "weak", source: "Coaching practice (neuromuscular cadence work); recovery riding per Seiler 2010", terrain: "flat_loop",
    outdoorNotes: "Flat roads. Spin-ups are light: high cadence, not high power.", abortRules: [],
    params: { minutes: p(30, 60, 45, "min"), reps: p(4, 8, 6) },
    build: (x) => ({ name: "Recovery with spin-ups", blocks: [once("Easy", st(x.minutes! - x.reps! * 2 - 5, 45, 55)), rep(x.reps!, "Spin-ups", st(1, 50, 60, "High cadence, light"), st(1, 45, 55)), once("Easy", st(5, 45, 55))] }),
  }),
  entry({
    id: "z2-cadence-drills", name: "Endurance with cadence drills", energySystem: "endurance", isKey: false,
    evidenceGrade: "weak", source: "Coaching practice (pedalling skill); endurance volume per Seiler 2010", terrain: "flat_loop",
    outdoorNotes: "Flat or gently rolling. Drills are smooth, fast pedalling at endurance power.", abortRules: [],
    params: { minutes: p(60, 150, 90, "min"), reps: p(4, 8, 5) },
    variants: { easier: "z2-endurance" },
    build: (x) => ({ name: "Endurance with cadence drills", blocks: [once("Settle in", st(15, 56, 68)), rep(x.reps!, "Cadence drills", st(3, 60, 72, "Cadence high and smooth"), st(5, 60, 72)), once("Steady", st(Math.max(5, x.minutes! - 15 - x.reps! * 8), 60, 72))] }),
  }),
  entry({
    id: "z2-low-cadence", name: "Endurance with low-cadence blocks", energySystem: "tempo", isKey: false,
    evidenceGrade: "weak", source: "Kristoffersen et al. 2014 (no added benefit vs free cadence); kept for variety and climbing feel", terrain: "steady_climb",
    outdoorNotes: "Use a steady drag in a big gear, seated, about 55-65 rpm. Stop if knees complain.", abortRules: ["Stop the low-cadence blocks at any knee discomfort."],
    params: { minutes: p(75, 150, 90, "min"), reps: p(3, 6, 4), rep_min: p(5, 8, 6, "min") },
    variants: { easier: "z2-endurance" },
    build: (x) => ({ name: "Endurance with low-cadence blocks", blocks: [warmup(), rep(x.reps!, "Low cadence", st(x.rep_min!, 76, 85, "Big gear, seated, low cadence"), st(4, 56, 68)), once("Steady", st(Math.max(5, x.minutes! - 15 - x.reps! * (x.rep_min! + 4)), 60, 72))] }),
  }),
  entry({
    id: "z2-sprint-touches", name: "Endurance with sprint touches", energySystem: "endurance", isKey: false,
    evidenceGrade: "moderate", source: "Almquist et al. 2020 (sprints inside endurance rides kept sprint and 20-min power)", terrain: "any",
    outdoorNotes: "Short sprints on quiet straights, spread through the ride; everything else easy.", abortRules: [],
    params: { minutes: p(60, 180, 90, "min"), reps: p(4, 8, 6) },
    variants: { easier: "z2-endurance" },
    build: (x) => ({ name: "Endurance with sprint touches", blocks: [once("Settle in", st(15, 56, 68)), rep(x.reps!, "Sprint touches", sec(10, 150, 200, "Sprint"), st(5, 56, 68)), once("Steady", st(Math.max(5, x.minutes! - 15 - x.reps! * 5), 60, 72))] }),
  }),
  entry({
    id: "z2-rolling", name: "Rolling endurance", energySystem: "endurance", isKey: false,
    evidenceGrade: "weak", source: "Pyramidal distribution practice (Rosenblat et al. 2025); outdoor terrain variety", terrain: "any",
    outdoorNotes: "A rolling route. Ride climbs at the top of endurance, not over it; spin the descents.", abortRules: [],
    params: { minutes: p(60, 180, 105, "min"), reps: p(3, 6, 4) },
    variants: { easier: "z2-endurance" },
    build: (x) => ({ name: "Rolling endurance", blocks: [once("Settle in", st(15, 56, 68)), rep(x.reps!, "Rollers", st(4, 72, 80, "Climb steady"), st(6, 56, 68)), once("Steady", st(Math.max(5, x.minutes! - 15 - x.reps! * 10), 58, 70))] }),
  }),
  entry({
    id: "z2-progressive", name: "Progressive endurance", energySystem: "endurance", isKey: false,
    evidenceGrade: "weak", source: "Coaching practice (progression run/ride); endurance volume per Seiler 2010", terrain: "flat_loop",
    outdoorNotes: "Start properly easy and finish at the top of endurance. Never into tempo.", abortRules: [],
    params: { minutes: p(60, 180, 90, "min") },
    variants: { easier: "z2-endurance" },
    build: (x) => {
      const t = Math.floor(x.minutes! / 3);
      return { name: "Progressive endurance", blocks: [once("Easy", st(t, 55, 62)), once("Steady", st(t, 62, 68)), once("Strong", st(x.minutes! - 2 * t, 68, 75, "Top of endurance"))] };
    },
  }),
  entry({
    id: "long-ride-tempo-finish", name: "Long ride with tempo finish", energySystem: "endurance", isKey: false,
    evidenceGrade: "moderate", source: "Spragg et al. 2023; Leo et al. 2024 (durability: power late in long rides)", terrain: "any",
    outdoorNotes: "Eat early and often. The finish is steady tempo on tired legs, not a race home.", abortRules: ["Skip the tempo finish if you've under-fuelled or feel dizzy."],
    params: { minutes: p(150, 300, 210, "min"), finish_min: p(20, 45, 30, "min") },
    variants: { easier: "long-ride" },
    build: (x) => ({ name: "Long ride with tempo finish", blocks: [once("Steady", st(x.minutes! - x.finish_min! - 10, 58, 72)), once("Tempo finish", st(x.finish_min!, 78, 86, "Steady tempo")), once("Cool down", st(10, 50, 60))] }),
  }),
  entry({
    id: "long-ride-climbs", name: "Long ride with sweet-spot climbs", energySystem: "threshold", isKey: true,
    evidenceGrade: "moderate", source: "Spragg et al. 2023 (durability); sub-threshold work per Seiler et al. 2013 (4×16 group)", terrain: "steady_climb",
    outdoorNotes: "Plan a route with 3-4 climbs of about 10 minutes. Hold sweet spot on each, easy between.", abortRules: STD_ABORT_LONG,
    params: { minutes: p(150, 300, 210, "min"), reps: p(2, 5, 3), rep_min: p(8, 15, 10, "min") },
    variants: { easier: "long-ride" },
    build: (x) => ({ name: "Long ride with sweet-spot climbs", blocks: [once("Steady", st(30, 58, 70)), rep(x.reps!, "Climbs", st(x.rep_min!, 88, 93, "Steady climb"), st(15, 56, 68)), once("Steady", st(Math.max(10, x.minutes! - 30 - x.reps! * (x.rep_min! + 15)), 58, 70))] }),
  }),

  // Tempo and sweet spot variety
  entry({
    id: "tempo-long", name: "Long tempo", energySystem: "tempo", isKey: false,
    evidenceGrade: "weak", source: "Coaching practice; pyramidal distribution (Rosenblat et al. 2025)", terrain: "flat_loop",
    outdoorNotes: "Long, uninterrupted roads. Hold it steady; it should feel controlled throughout.", abortRules: [],
    params: { reps: p(1, 2, 2), rep_min: p(20, 40, 25, "min") },
    variants: { easier: "z2-endurance", harder: "sweet-spot-long" },
    build: (x) => ({ name: "Long tempo", blocks: [warmup(), rep(x.reps!, "Tempo", st(x.rep_min!, 76, 87, "Steady tempo"), st(5, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "tempo-bursts", name: "Tempo with bursts", energySystem: "tempo", isKey: false,
    evidenceGrade: "weak", source: "Coaching practice (race-like variability; TrainerRoad and Zwift formats)", terrain: "flat_loop",
    outdoorNotes: "Short punchy bursts out of the saddle every two minutes, then straight back to tempo.", abortRules: [],
    params: { sets: p(2, 3, 2), bursts: p(4, 6, 5) },
    variants: { easier: "tempo" },
    build: (x) => {
      const blocks: Block[] = [warmup()];
      for (let i = 0; i < x.sets!; i++) {
        blocks.push(rep(x.bursts!, `Set ${["one", "two", "three"][i]}`, sec(110, 78, 86), sec(10, 140, 170, "Burst")));
        blocks.push(once("Easy", st(5, 55, 65)));
      }
      blocks.push(cooldown());
      return { name: "Tempo with bursts", blocks };
    },
  }),
  entry({
    id: "sweet-spot-long", name: "Long sweet spot", energySystem: "threshold", isKey: true,
    evidenceGrade: "practice_only", source: "Practitioner method; sub-threshold long intervals per Seiler et al. 2013", terrain: "flat_loop",
    outdoorNotes: "Long steady roads or a long climb. Seated, even pacing.", abortRules: STD_ABORT_LONG,
    params: { reps: p(2, 3, 2), rep_min: p(20, 30, 25, "min") },
    variants: { easier: "tempo-long", harder: "threshold-2x20" },
    build: (x) => ({ name: "Long sweet spot", blocks: [warmup(), rep(x.reps!, "Sweet spot", st(x.rep_min!, 88, 93, "Press lap"), st(6, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "sweet-spot-progressive", name: "Progressive sweet spot", energySystem: "threshold", isKey: true,
    evidenceGrade: "practice_only", source: "Practitioner method; progressive intensity per Sylta et al. 2016", terrain: "flat_loop",
    outdoorNotes: "Each rep steps up a little: start at the bottom of sweet spot, finish near threshold.", abortRules: STD_ABORT_LONG,
    params: { reps: p(2, 4, 3), step_min: p(4, 6, 5, "min") },
    variants: { easier: "sweet-spot" },
    build: (x) => ({ name: "Progressive sweet spot", blocks: [warmup(), rep(x.reps!, "Build", st(x.step_min!, 86, 89, "Press lap"), st(x.step_min!, 89, 92, "Up a notch"), st(x.step_min!, 92, 95, "Up again"), st(5, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "sweet-spot-hills", name: "Sweet-spot hill repeats", energySystem: "threshold", isKey: true,
    evidenceGrade: "practice_only", source: "Practitioner method; climbing specificity", terrain: "steady_climb",
    outdoorNotes: "A 6-10 minute climb. Ride up at sweet spot, roll back down easy.", abortRules: STD_ABORT_LONG,
    params: { reps: p(3, 6, 4), rep_min: p(6, 10, 8, "min") },
    variants: { easier: "z2-rolling", harder: "climb-repeats-threshold" },
    build: (x) => ({ name: "Sweet-spot hill repeats", blocks: [warmup(), rep(x.reps!, "Climbs", st(x.rep_min!, 88, 93, "Climb steady"), st(Math.max(4, Math.round(x.rep_min! * 0.7)), 45, 60, "Roll down")), cooldown()] }),
  }),

  // Threshold variety
  entry({
    id: "threshold-2x15", name: "Threshold 2 × 15", energySystem: "threshold", isKey: true,
    evidenceGrade: "moderate", source: "Seiler et al. 2013; Sylta et al. 2016 (threshold-type intervals raise performance)", terrain: "flat_loop",
    outdoorNotes: "Steady roads with few junctions, or a long climb.", abortRules: STD_ABORT_LONG,
    params: { reps: p(2, 3, 2), rep_min: p(12, 18, 15, "min") },
    variants: { easier: "sweet-spot", harder: "threshold-2x20" },
    build: (x) => ({ name: "Threshold 2 × 15", blocks: [warmup(true), rep(x.reps!, "Threshold", st(x.rep_min!, 95, 100, "Press lap"), st(6, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "threshold-5x6", name: "Threshold 5 × 6", energySystem: "threshold", isKey: true,
    evidenceGrade: "moderate", source: "Seiler et al. 2013 (repeated 4-8 min efforts at high sustainable power)", terrain: "flat_loop",
    outdoorNotes: "Short enough to find a clear road for each rep.", abortRules: STD_ABORT_LONG,
    params: { reps: p(4, 6, 5), rep_min: p(5, 7, 6, "min") },
    variants: { easier: "threshold-3x12", harder: "threshold-4x8" },
    build: (x) => ({ name: "Threshold 5 × 6", blocks: [warmup(true), rep(x.reps!, "Threshold", st(x.rep_min!, 100, 105, "Press lap"), st(2, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "threshold-ladder", name: "Threshold ladder", energySystem: "threshold", isKey: true,
    evidenceGrade: "practice_only", source: "Practitioner format; threshold dose per Seiler et al. 2013", terrain: "flat_loop",
    outdoorNotes: "Reps go up then down in length. Same power on every one.", abortRules: STD_ABORT_LONG,
    params: { peak_min: p(8, 12, 10, "min") },
    variants: { easier: "threshold-3x12" },
    build: (x) => {
      const pk = x.peak_min!;
      const lens = [pk - 4, pk - 2, pk, pk - 2, pk - 4];
      return { name: "Threshold ladder", blocks: [warmup(true), ...lens.map((m, i) => once(`Rung ${i + 1}`, st(m, 96, 101, "Press lap"), st(3, 55, 65))), cooldown()] };
    },
  }),
  entry({
    id: "threshold-cruise", name: "Cruise intervals", energySystem: "threshold", isKey: true,
    evidenceGrade: "practice_only", source: "Daniels (cruise intervals); short-rest threshold practice", terrain: "flat_loop",
    outdoorNotes: "Short rests keep you near threshold all session. Rests are easy spinning, not stopping.", abortRules: STD_ABORT_LONG,
    params: { reps: p(5, 8, 6), rep_min: p(4, 6, 5, "min") },
    variants: { easier: "sweet-spot", harder: "threshold-2x20" },
    build: (x) => ({ name: "Cruise intervals", blocks: [warmup(true), rep(x.reps!, "Cruise", st(x.rep_min!, 98, 102, "Press lap"), st(1, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "sub-threshold-4x16", name: "Sub-threshold 4 × 16", energySystem: "threshold", isKey: true,
    evidenceGrade: "moderate", source: "Seiler et al. 2013 (4×16 at ~95% of 4×8 power improved performance)", terrain: "flat_loop",
    outdoorNotes: "Long reps a touch under threshold. Pace them evenly; the last should be as strong as the first.", abortRules: STD_ABORT_LONG,
    params: { reps: p(3, 4, 3), rep_min: p(12, 16, 14, "min") },
    variants: { easier: "sweet-spot", harder: "threshold-2x20" },
    build: (x) => ({ name: "Sub-threshold 4 × 16", blocks: [warmup(), rep(x.reps!, "Sub-threshold", st(x.rep_min!, 90, 95, "Press lap"), st(3, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "threshold-hardstart", name: "Hard-start threshold", energySystem: "threshold", isKey: true,
    evidenceGrade: "weak", source: "Fast-start principle: Rønnestad et al. 2022; Mølmen & Rønnestad 2024 review", terrain: "flat_loop",
    outdoorNotes: "First minute of each rep hard to get breathing up quickly, then settle to threshold.", abortRules: STD_ABORT_LONG,
    params: { reps: p(3, 5, 4), rep_min: p(6, 10, 8, "min") },
    variants: { easier: "threshold-4x8" },
    build: (x) => ({ name: "Hard-start threshold", blocks: [warmup(true), rep(x.reps!, "Hard start", st(1, 110, 118, "Hard start"), st(x.rep_min! - 1, 97, 102, "Settle to threshold"), st(4, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "climb-repeats-threshold", name: "Threshold hill repeats", energySystem: "threshold", isKey: true,
    evidenceGrade: "moderate", source: "Threshold intervals per Seiler et al. 2013; climbing specificity (Nimmerichter et al. 2012)", terrain: "steady_climb",
    outdoorNotes: "A 5-8 minute climb. Threshold on the way up, roll back down easy.", abortRules: STD_ABORT_LONG,
    params: { reps: p(4, 6, 5), rep_min: p(5, 8, 6, "min") },
    variants: { easier: "sweet-spot-hills", harder: "vo2-hill-repeats" },
    build: (x) => ({ name: "Threshold hill repeats", blocks: [warmup(true), rep(x.reps!, "Climbs", st(x.rep_min!, 100, 105, "Climb at threshold"), st(Math.max(3, Math.round(x.rep_min! * 0.7)), 45, 60, "Roll down")), cooldown()] }),
  }),
  entry({
    id: "threshold-surges", name: "Threshold with surges", energySystem: "threshold", isKey: true,
    evidenceGrade: "practice_only", source: "Race-specific variability (Xert-style surges); threshold dose per Seiler et al. 2013", terrain: "flat_loop",
    outdoorNotes: "Every two minutes, a 15-second surge, then back to just under threshold without easing off.", abortRules: STD_ABORT_LONG,
    params: { sets: p(2, 3, 3), surges: p(3, 5, 4), rest_min: p(4, 6, 5, "min") },
    variants: { easier: "over-unders" },
    build: (x) => {
      const blocks: Block[] = [warmup(true)];
      for (let i = 0; i < x.sets!; i++) {
        blocks.push(rep(x.surges!, `Set ${["one", "two", "three"][i]}`, sec(105, 92, 97), sec(15, 140, 160, "Surge")));
        if (i < x.sets! - 1) blocks.push(once("Set rest", st(x.rest_min!, 55, 65)));
      }
      blocks.push(cooldown());
      return { name: "Threshold with surges", blocks };
    },
  }),

  // Race pace and TT
  entry({
    id: "race-pace-3x10", name: "Race pace 3 × 10", energySystem: "race_pace", isKey: true,
    evidenceGrade: "moderate", source: "Specificity principle; threshold intervals per Seiler et al. 2013", terrain: "flat_loop",
    outdoorNotes: "Race position, race cadence. Practise drinking without sitting up.", abortRules: STD_ABORT_LONG,
    params: { reps: p(2, 4, 3), rep_min: p(5, 15, 10, "min"), work_pct: p(95, 105, 100, "%FTP") },
    variants: { easier: "threshold-3x12" },
    build: (x) => ({ name: "Race pace 3 × 10", blocks: [warmup(true), rep(x.reps!, "Race pace", st(x.rep_min!, x.work_pct! - 2, x.work_pct! + 2, "Race position"), st(4, 55, 65)), cooldown()] }),
  }),
  entry({
    id: "tt-simulation", name: "TT simulation", energySystem: "race_pace", isKey: true,
    evidenceGrade: "practice_only", source: "Pacing practice: even pacing is optimal for flat TTs (Abbiss & Laursen 2008)", terrain: "flat_loop",
    outdoorNotes: "Ride it like the event: full warm-up, controlled first five minutes, empty it in the last five.", abortRules: STD_ABORT_LONG,
    params: { minutes: p(15, 40, 25, "min"), work_pct: p(92, 102, 98, "%FTP") },
    variants: { easier: "race-pace-3x10" },
    build: (x) => ({
      name: "TT simulation",
      blocks: [warmup(true), once("Race warm-up", st(3, 100, 105, "Race pace"), st(5, 55, 65)), once("Start", st(5, x.work_pct! - 4, x.work_pct! - 1, "Controlled start")), once("Middle", st(x.minutes! - 10, x.work_pct! - 2, x.work_pct! + 2, "Hold race pace")), once("Finish", st(5, x.work_pct! + 1, x.work_pct! + 6, "Empty it")), cooldown()],
    }),
  }),

  // VO2max variety
  entry({
    id: "vo2-40-20", name: "40/20s", energySystem: "vo2", isKey: true,
    evidenceGrade: "moderate", source: "Short-interval HIT: Rønnestad et al. 2015, 2020; Laursen & Jenkins 2002", terrain: "steady_climb",
    outdoorNotes: "Best on a steady drag. Pace on 3-second power; the 20s are very easy.", abortRules: STD_ABORT_VO2,
    params: { sets: p(2, 3, 3), reps: p(8, 10, 9), on_pct: p(112, 120, 117, "%FTP"), set_rest_min: p(3, 5, 4, "min") },
    variants: { easier: "threshold-5x6", shorter: "vo2-30-15" },
    build: (x) => {
      const blocks: Block[] = [warmup(true)];
      for (let i = 0; i < x.sets!; i++) {
        blocks.push(rep(x.reps!, `Set ${["one", "two", "three"][i]}`, sec(40, x.on_pct! - 3, x.on_pct! + 3), sec(20, 45, 55)));
        if (i < x.sets! - 1) blocks.push(once("Set rest", st(x.set_rest_min!, 50, 60)));
      }
      blocks.push(cooldown());
      return { name: "40/20s", blocks };
    },
  }),
  entry({
    id: "vo2-30-30", name: "30/30s", energySystem: "vo2", isKey: true,
    evidenceGrade: "moderate", source: "Billat et al. 2000 (30-30s hold VO2max longer than continuous)", terrain: "any",
    outdoorNotes: "Even 30-second efforts with 30 seconds easy. Any quiet road works.", abortRules: STD_ABORT_VO2,
    params: { sets: p(2, 3, 2), reps: p(8, 10, 10), on_pct: p(120, 130, 125, "%FTP") },
    variants: { easier: "threshold-5x6", longer: "vo2-40-20" },
    build: (x) => {
      const blocks: Block[] = [warmup(true)];
      for (let i = 0; i < x.sets!; i++) {
        blocks.push(rep(x.reps!, `Set ${["one", "two", "three"][i]}`, sec(30, x.on_pct! - 3, x.on_pct! + 3), sec(30, 45, 55)));
        if (i < x.sets! - 1) blocks.push(once("Set rest", st(5, 50, 60)));
      }
      blocks.push(cooldown());
      return { name: "30/30s", blocks };
    },
  }),
  entry({
    id: "vo2-hardstart", name: "Hard-start VO2 4 × 4", energySystem: "vo2", isKey: true,
    evidenceGrade: "moderate", source: "Rønnestad et al. 2022; Bossi et al. 2020 (fast starts and varied power raise time near VO2max)", terrain: "steady_climb",
    outdoorNotes: "First 60 seconds hard to get breathing up, then hold just above your 5-minute pace.", abortRules: STD_ABORT_VO2,
    params: { reps: p(3, 6, 4), rep_min: p(3, 5, 4, "min") },
    variants: { easier: "threshold-hardstart", shorter: "vo2-30-15" },
    build: (x) => ({ name: "Hard-start VO2", blocks: [warmup(true), rep(x.reps!, "VO2", st(1, 120, 130, "Hard start"), st(x.rep_min! - 1, 106, 112, "Hold"), st(x.rep_min!, 50, 60)), cooldown()] }),
  }),
  entry({
    id: "vo2-6x3", name: "VO2 6 × 3", energySystem: "vo2", isKey: true,
    evidenceGrade: "moderate", source: "Laursen et al. 2002; Seiler et al. 2013 (4-min-type VO2 efforts)", terrain: "any",
    outdoorNotes: "Three minutes is short enough to find a clear road each time. Start controlled.", abortRules: STD_ABORT_VO2,
    params: { reps: p(5, 8, 6), work_pct: p(110, 120, 115, "%FTP") },
    variants: { easier: "threshold-5x6", longer: "vo2-5x4" },
    build: (x) => ({ name: "VO2 6 × 3", blocks: [warmup(true), rep(x.reps!, "VO2", st(3, x.work_pct! - 3, x.work_pct! + 3, "Press lap"), st(3, 50, 60)), cooldown()] }),
  }),
  entry({
    id: "vo2-varied", name: "Varied-power VO2", energySystem: "vo2", isKey: true,
    evidenceGrade: "moderate", source: "Bossi et al. 2020 (varied-power reps: more time above 90% VO2max, same effort)", terrain: "steady_climb",
    outdoorNotes: "Inside each rep: 30 seconds hard, a minute at VO2 pace, repeat. Don't ease off between.", abortRules: STD_ABORT_VO2,
    params: { reps: p(3, 5, 4), rounds: p(2, 3, 3) },
    variants: { easier: "vo2-6x3" },
    build: (x) => ({ name: "Varied-power VO2", blocks: [warmup(true), ...Array.from({ length: x.reps! }, (_, i) => rep(x.rounds!, `Rep ${i + 1}`, sec(30, 125, 135, "Hard"), sec(60, 103, 108, "Hold"))).flatMap((b) => [b, once("Recover", st(3, 50, 60))]), cooldown()] }),
  }),
  entry({
    id: "vo2-descending", name: "VO2 descending ladder", energySystem: "vo2", isKey: true,
    evidenceGrade: "practice_only", source: "Decreasing work-interval format (Mølmen & Rønnestad 2024 review)", terrain: "any",
    outdoorNotes: "Reps get shorter and a touch harder: 5, 4, 3, 2, 1 minutes.", abortRules: STD_ABORT_VO2,
    params: { recovery_min: p(2, 4, 3, "min") },
    variants: { easier: "vo2-6x3" },
    build: (x) => ({ name: "VO2 descending ladder", blocks: [warmup(true), ...[5, 4, 3, 2, 1].map((m, i) => once(`Rung ${i + 1}`, st(m, 105 + i * 3, 110 + i * 3, "Press lap"), st(x.recovery_min!, 50, 60))), cooldown()] }),
  }),
  entry({
    id: "vo2-hill-repeats", name: "VO2 hill repeats", energySystem: "vo2", isKey: true,
    evidenceGrade: "moderate", source: "VO2 intervals (Seiler et al. 2013; Rønnestad et al. 2020); climbing specificity", terrain: "steady_climb",
    outdoorNotes: "A 3-5 minute climb. Hard and even to the top, easy roll back down.", abortRules: STD_ABORT_VO2,
    params: { reps: p(4, 6, 5), rep_min: p(3, 5, 4, "min") },
    variants: { easier: "climb-repeats-threshold", shorter: "vo2-6x3" },
    build: (x) => ({ name: "VO2 hill repeats", blocks: [warmup(true), rep(x.reps!, "Climbs", st(x.rep_min!, 108, 116, "Climb hard and even"), st(x.rep_min! + 1, 45, 60, "Roll down")), cooldown()] }),
  }),
  entry({
    id: "vo2-pyramid", name: "VO2 pyramid", energySystem: "vo2", isKey: true,
    evidenceGrade: "practice_only", source: "Practitioner format (Zwift and TrainerRoad pyramids); VO2 dose per Rønnestad et al. 2020", terrain: "any",
    outdoorNotes: "1, 2, 3, 2, 1 minutes, then again. Recover as long as you worked.", abortRules: STD_ABORT_VO2,
    params: { sets: p(1, 2, 2) },
    variants: { easier: "vo2-6x3" },
    build: (x) => {
      const blocks: Block[] = [warmup(true)];
      for (let s = 0; s < x.sets!; s++) {
        for (const [i, m] of [1, 2, 3, 2, 1].entries()) blocks.push(once(`Set ${s + 1} step ${i + 1}`, st(m, 110, 120, "Press lap"), st(m, 50, 60)));
        if (s < x.sets! - 1) blocks.push(once("Set rest", st(5, 50, 60)));
      }
      blocks.push(cooldown());
      return { name: "VO2 pyramid", blocks };
    },
  }),

  // Anaerobic and race-specific
  entry({
    id: "tabata", name: "20/10s (Tabata)", energySystem: "anaerobic", isKey: true,
    evidenceGrade: "moderate", source: "Tabata et al. 1996 (20/10 × 8 raised VO2max and anaerobic capacity)", terrain: "steady_climb",
    outdoorNotes: "Eight 20-second efforts with 10 seconds easy. A slight drag stops you spinning out.", abortRules: ["Stop the set if form breaks down; this is short and brutal by design."],
    params: { sets: p(1, 2, 2), set_rest_min: p(5, 10, 8, "min") },
    variants: { easier: "vo2-30-15" },
    build: (x) => {
      const blocks: Block[] = [warmup(true)];
      for (let i = 0; i < x.sets!; i++) {
        blocks.push(rep(8, `Set ${["one", "two", "three"][i]}`, sec(20, 150, 175, "Hard"), sec(10, 40, 50)));
        if (i < x.sets! - 1) blocks.push(once("Set rest", st(x.set_rest_min!, 50, 60)));
      }
      blocks.push(cooldown());
      return { name: "20/10s", blocks };
    },
  }),
  entry({
    id: "pursuit-2min", name: "2-minute efforts", energySystem: "anaerobic", isKey: true,
    evidenceGrade: "moderate", source: "Anaerobic capacity intervals (Laursen 2010 review; Xert pursuiter focus)", terrain: "steady_climb",
    outdoorNotes: "Two minutes as hard as you can hold evenly. Full recovery between.", abortRules: STD_ABORT_VO2,
    params: { reps: p(4, 6, 5), work_pct: p(118, 130, 122, "%FTP") },
    variants: { easier: "vo2-6x3", shorter: "anaerobic-reps" },
    build: (x) => ({ name: "2-minute efforts", blocks: [warmup(true), rep(x.reps!, "Efforts", st(2, x.work_pct! - 3, x.work_pct! + 3, "Press lap"), st(5, 45, 55)), cooldown()] }),
  }),
  entry({
    id: "punchy-climbs", name: "Punchy hill repeats", energySystem: "anaerobic", isKey: true,
    evidenceGrade: "moderate", source: "Anaerobic intervals (Laursen 2010); short-climb specificity", terrain: "steady_climb",
    outdoorNotes: "A 60-90 second kicker. Attack the bottom, hold it over the top, roll back easy.", abortRules: STD_ABORT_VO2,
    params: { reps: p(6, 8, 8), rep_s: p(60, 90, 75, "s") },
    variants: { easier: "vo2-hill-repeats" },
    build: (x) => ({ name: "Punchy hill repeats", blocks: [warmup(true), rep(x.reps!, "Kickers", sec(x.rep_s!, 125, 140, "Attack the climb"), st(4, 45, 55, "Roll down")), cooldown()] }),
  }),
  entry({
    id: "crit-simulation", name: "Crit simulation", energySystem: "anaerobic", isKey: true,
    evidenceGrade: "practice_only", source: "Race demands of criteriums (Ebert et al. 2006); specificity", terrain: "flat_loop",
    outdoorNotes: "Repeated corner accelerations: 15 seconds hard out of the saddle, then 45 seconds holding the wheel.", abortRules: STD_ABORT_VO2,
    params: { sets: p(2, 3, 2), reps: p(8, 12, 10) },
    variants: { easier: "tempo-bursts" },
    build: (x) => {
      const blocks: Block[] = [warmup(true)];
      for (let i = 0; i < x.sets!; i++) {
        blocks.push(rep(x.reps!, `Lap set ${i + 1}`, sec(15, 150, 180, "Accelerate"), sec(45, 80, 90, "Hold the wheel")));
        blocks.push(once("Easy", st(6, 50, 60)));
      }
      blocks.push(cooldown());
      return { name: "Crit simulation", blocks };
    },
  }),
  entry({
    id: "road-race-simulation", name: "Road race simulation", energySystem: "race_pace", isKey: true,
    evidenceGrade: "practice_only", source: "Road race demands (Ebert et al. 2005); specificity and durability (Spragg et al. 2023)", terrain: "any",
    outdoorNotes: "Steady tempo with attacks: one minute hard, then settle back to tempo without sitting up.", abortRules: STD_ABORT_LONG,
    params: { minutes: p(75, 180, 105, "min"), attacks: p(4, 8, 6) },
    variants: { easier: "tempo-bursts" },
    build: (x) => ({ name: "Road race simulation", blocks: [once("Steady", st(Math.max(20, x.minutes! - x.attacks! * 6 - 10), 60, 72)), rep(x.attacks!, "Attacks", st(1, 125, 140, "Attack"), st(5, 80, 88, "Settle to tempo")), once("Cool down", st(10, 50, 60))] }),
  }),

  // Sprint variety
  entry({
    id: "sprints-standing", name: "Standing-start sprints", energySystem: "sprint", isKey: true,
    evidenceGrade: "moderate", source: "Neuromuscular power training (Kristoffersen et al. 2019)", terrain: "quiet_sprint_road",
    outdoorNotes: "From almost stopped in a big gear, out of the saddle. Quiet road only.", abortRules: STD_ABORT_SPRINT,
    params: { reps: p(5, 8, 6), rep_s: p(8, 12, 10, "s") },
    variants: { easier: "sprints-short" },
    build: (x) => ({ name: "Standing-start sprints", blocks: [warmup(true), rep(x.reps!, "Standing starts", sec(x.rep_s!, 160, 200, "Big gear, all out"), st(5, 45, 55)), cooldown()] }),
  }),
  entry({
    id: "lead-out-sprints", name: "Lead-out sprints", energySystem: "sprint", isKey: true,
    evidenceGrade: "practice_only", source: "Race-finish specificity; sprint power after fatigue (Menaspà et al. 2015)", terrain: "quiet_sprint_road",
    outdoorNotes: "A minute fast like a lead-out, then sprint for the line. Quiet straight road.", abortRules: STD_ABORT_SPRINT,
    params: { reps: p(4, 6, 5), sprint_s: p(12, 20, 15, "s") },
    variants: { easier: "sprints-short" },
    build: (x) => ({ name: "Lead-out sprints", blocks: [warmup(true), rep(x.reps!, "Lead-outs", st(1, 105, 115, "Lead-out"), sec(x.sprint_s!, 160, 200, "Sprint"), st(6, 45, 55)), cooldown()] }),
  }),
  entry({
    id: "sprints-cadence", name: "High-speed sprints", energySystem: "sprint", isKey: true,
    evidenceGrade: "practice_only", source: "Neuromuscular practice: sprint speed from a rolling start", terrain: "quiet_sprint_road",
    outdoorNotes: "Rolling start at speed, small gear, spin it up as fast as you can.", abortRules: STD_ABORT_SPRINT,
    params: { reps: p(5, 8, 6) },
    variants: { easier: "sprints-short" },
    build: (x) => ({ name: "High-speed sprints", blocks: [warmup(true), rep(x.reps!, "Sprints", sec(12, 150, 200, "Small gear, max cadence"), st(5, 45, 55)), cooldown()] }),
  }),
  // Studied sessions added from the goal-plans report (2026-12).
  entry({
    id: "vo2-pmax", name: "Pmax intervals", energySystem: "vo2", isKey: true,
    evidenceGrade: "moderate", source: "Laursen et al. 2002 (8 × 60% Tmax at Pmax: 40 km TT +4.4-5.8% in highly trained cyclists)", terrain: "steady_climb",
    outdoorNotes: "About 2.5 minutes at the power you could hold for 4-5 minutes. Rest twice as long as the work.", abortRules: STD_ABORT_VO2,
    params: { reps: p(5, 8, 6), rep_s: p(120, 180, 150, "s"), work_pct: p(115, 125, 120, "%FTP") },
    variants: { easier: "vo2-5x4" },
    build: (x) => ({ name: "Pmax intervals", blocks: [warmup(true), rep(x.reps!, "Pmax", sec(x.rep_s!, x.work_pct! - 3, x.work_pct! + 3, "Press lap"), sec(x.rep_s! * 2, 45, 55)), cooldown()] }),
  }),
  // Long-ride formats (variety for the weekend rides; same easy dose, different shape).
  entry({
    id: "long-ride-rolling", name: "Rolling long ride", energySystem: "endurance", isKey: false,
    evidenceGrade: "weak", source: "Durability (Spragg et al. 2022); outdoor terrain variety within a pyramidal distribution (Rosenblat et al. 2025)", terrain: "any",
    outdoorNotes: "A hilly or rolling route. Ride each climb at the top of endurance, never into tempo; spin the descents and eat on them.", abortRules: [],
    params: { minutes: p(120, 300, 180, "min"), climbs: p(4, 8, 6) },
    variants: { easier: "long-ride" },
    build: (x) => ({ name: "Rolling long ride", blocks: [once("Settle in", st(20, 56, 68)), rep(x.climbs!, "Climbs", st(5, 70, 76, "Climb steady"), st(Math.max(5, Math.floor((x.minutes! - 30 - x.climbs! * 5) / x.climbs!)), 58, 70)), once("Steady", st(10, 56, 66))] }),
  }),
  entry({
    id: "long-ride-sprints", name: "Long ride with sprints", energySystem: "endurance", isKey: false,
    evidenceGrade: "moderate", source: "Almquist et al. 2020 (sprints inside endurance rides kept sprint power and 20-min power)", terrain: "any",
    outdoorNotes: "A 10-15 second sprint on a quiet straight every 20 minutes or so; everything else easy. Stop the sprints if they get slower.", abortRules: STD_ABORT_SPRINT,
    params: { minutes: p(120, 300, 180, "min"), reps: p(4, 8, 6) },
    variants: { easier: "long-ride" },
    build: (x) => {
      const gap = Math.max(5, Math.floor((x.minutes! - 30) / x.reps!) - 1);
      return { name: "Long ride with sprints", blocks: [once("Settle in", st(20, 56, 68)), rep(x.reps!, "Sprints", sec(12, 150, 200, "Sprint"), st(gap, 58, 70)), once("Steady", st(Math.max(5, x.minutes! - 20 - x.reps! * (gap + 0.2)), 56, 68))] };
    },
  }),
  entry({
    id: "long-ride-late-sprints", name: "Long ride with late sprints", energySystem: "endurance", isKey: false,
    evidenceGrade: "moderate", source: "Almquist et al. 2020; sprint power when fatigued decides races (van Erp et al. 2022)", terrain: "any",
    outdoorNotes: "All easy for the first two hours, eating well, then a handful of 15-second sprints on tired legs with 5 minutes easy between.", abortRules: STD_ABORT_SPRINT,
    params: { minutes: p(150, 300, 180, "min"), reps: p(4, 6, 5) },
    variants: { easier: "long-ride" },
    build: (x) => ({ name: "Long ride with late sprints", blocks: [once("Steady", st(Math.max(60, x.minutes! - x.reps! * 5.25 - 10), 58, 72)), rep(x.reps!, "Late sprints", sec(15, 150, 200, "Sprint"), st(5, 55, 65)), once("Cool down", st(10, 50, 60))] }),
  }),
  entry({
    id: "long-ride-progressive", name: "Progressive long ride", energySystem: "endurance", isKey: false,
    evidenceGrade: "weak", source: "Durability: holding power late in long rides (Spragg et al. 2022; Leo et al. 2024); coaching practice for the shape", terrain: "any",
    outdoorNotes: "Start properly easy and build through the ride, finishing at the top of endurance. Never into tempo. Eat from the first hour.", abortRules: [],
    params: { minutes: p(120, 300, 180, "min") },
    variants: { easier: "long-ride" },
    build: (x) => {
      const t = Math.floor(x.minutes! / 3);
      return { name: "Progressive long ride", blocks: [once("Easy", st(t, 55, 63)), once("Steady", st(t, 62, 69)), once("Strong", st(x.minutes! - 2 * t, 68, 75, "Top of endurance"))] };
    },
  }),
  entry({
    id: "long-ride-cadence", name: "Long ride with cadence work", energySystem: "endurance", isKey: false,
    evidenceGrade: "practice_only", source: "Coaching practice (pedalling skill); endurance volume per Seiler 2010", terrain: "flat_loop",
    outdoorNotes: "Every half hour, a few minutes spinning fast (100-110 rpm) at the same easy power, then back to your normal cadence.", abortRules: [],
    params: { minutes: p(120, 300, 180, "min"), blocks: p(3, 6, 4) },
    variants: { easier: "long-ride" },
    build: (x) => ({ name: "Long ride with cadence work", blocks: [once("Settle in", st(20, 56, 68)), rep(x.blocks!, "Fast spin", st(4, 60, 70, "100-110 rpm, same easy power"), st(Math.max(5, Math.floor((x.minutes! - 30) / x.blocks!) - 4), 58, 70)), once("Steady", st(10, 56, 66))] }),
  }),
  entry({
    id: "long-ride-tempo-blocks", name: "Long ride with tempo blocks", energySystem: "endurance", isKey: false,
    evidenceGrade: "moderate", source: "Durability (Spragg et al. 2023); pyramidal distribution (Rosenblat et al. 2025)", terrain: "any",
    outdoorNotes: "After an hour of easy riding, two or three blocks of steady tempo with easy riding between; then home easy. Eat through the tempo.", abortRules: ["Skip the last block if you've under-fuelled or feel dizzy."],
    params: { minutes: p(150, 300, 180, "min"), blocks: p(2, 3, 2), block_min: p(10, 20, 15, "min") },
    variants: { easier: "long-ride" },
    build: (x) => ({ name: "Long ride with tempo blocks", blocks: [once("Steady", st(60, 58, 70)), rep(x.blocks!, "Tempo", st(x.block_min!, 78, 86, "Steady tempo"), st(10, 56, 66)), once("Steady", st(Math.max(10, x.minutes! - 60 - x.blocks! * (x.block_min! + 10)), 56, 68))] }),
  }),
  entry({
    id: "race-pace-long", name: "Long race pace", energySystem: "race_pace", isKey: true,
    evidenceGrade: "practice_only", source: "50-mile TT pacing (88-92% for 1 h 45-2 h); durability (Barsumyan 2025) and fuelling 60-90 g/h (Jeukendrup 2014); no trial of the format", terrain: "flat_loop",
    outdoorNotes: "In your race position, after an hour of steady riding. Eat and drink as you would in the race: 70-90 g of carbs an hour.", abortRules: STD_ABORT_LONG,
    params: { rep_min: p(40, 90, 60, "min"), work_pct: p(85, 92, 89, "%FTP") },
    variants: { easier: "race-pace-1x40" },
    build: (x) => ({ name: "Long race pace", blocks: [warmup(), once("Race pace", st(x.rep_min!, x.work_pct! - 2, x.work_pct! + 2, "Race position, eat and drink")), cooldown()] }),
  }),
  entry({
    id: "sprints-kristoffersen", name: "Maximal sprint sets", energySystem: "sprint", isKey: true,
    evidenceGrade: "moderate", source: "Kristoffersen et al. 2019 (3 × 4 maximal sprints twice a week: 30 s power +8.0% vs +2.6% for heavy strength)", terrain: "quiet_sprint_road",
    outdoorNotes: "Seated, rolling at about 25 km/h, then all out. Two minutes easy between sprints, five between sets. Quiet straight road.", abortRules: STD_ABORT_SPRINT,
    params: { sets: p(2, 3, 3), reps: p(3, 4, 4), rep_s: p(4, 10, 6, "s") },
    variants: { easier: "sprints-short" },
    build: (x) => {
      const blocks: Block[] = [warmup(true)];
      for (let i = 0; i < x.sets!; i++) {
        blocks.push(rep(x.reps!, `Sprint set ${i + 1}`, sec(x.rep_s!, 160, 200, "All out"), st(2, 45, 55)));
        if (i < x.sets! - 1) blocks.push(once("Easy", st(3, 50, 60)));
      }
      blocks.push(cooldown());
      return { name: "Maximal sprint sets", blocks };
    },
  }),
];

export const LIBRARY_BY_ID: Record<string, LibraryEntry> = Object.fromEntries(LIBRARY.map((e) => [e.id, e]));

export class ParamError extends Error {}

/** The session's name with its actual sets and reps: "Threshold 5 × 6" at 4 reps is
 * "Threshold 4 × 6", so the name on the Bolt always matches the workout inside it. */
export function sessionTitle(id: string, params: Params = {}): string {
  const e = LIBRARY_BY_ID[id];
  if (!e) return id;
  const p = resolveParams(e, params);
  return e.name.replace(/(\d+) × (\d+)/, (_m, a: string, b: string) => `${p.reps ?? a} × ${p.rep_min ?? b}`);
}

/** Fill defaults and reject anything outside the entry's ranges (spec rule 14). */
/** Easy endurance added to a key session after its main set (and before the cool-down), to use
 * spare time on the day without changing the intervals. Valid on key sessions only. */
export const EXTEND = { min: 0, max: 180 } as const;

export function resolveParams(entry: LibraryEntry, given: Params = {}): Params {
  const out: Params = {};
  if (given.extend_min !== undefined) {
    const v = given.extend_min;
    if (!entry.isKey) throw new ParamError(`${entry.id}: extend_min is only for key sessions`);
    if (!Number.isFinite(v) || v < EXTEND.min || v > EXTEND.max) throw new ParamError(`${entry.id}: extend_min=${v} outside ${EXTEND.min}-${EXTEND.max}`);
    if (v > 0) out.extend_min = Math.round(v);
  }
  for (const k of Object.keys(given)) if (k !== "extend_min" && !(k in entry.params)) throw new ParamError(`${entry.id}: unknown parameter "${k}"`);
  for (const [k, spec] of Object.entries(entry.params)) {
    const v = given[k] ?? spec.default;
    if (!Number.isFinite(v) || v < spec.min || v > spec.max) throw new ParamError(`${entry.id}: ${k}=${v} outside ${spec.min}-${spec.max}`);
    out[k] = v;
  }
  return out;
}

/** Parameters stored under an older library version, brought inside today's ranges (unknown
 * parameters dropped). Use on anything read back from storage, so a library change can never
 * make a saved plan fail to load or sync. */
export function clampParams(id: string, given: Params = {}): Params {
  const e = LIBRARY_BY_ID[id];
  if (!e) return given;
  const out: Params = {};
  for (const [k, v] of Object.entries(given)) {
    const spec = e.params[k];
    if (spec && Number.isFinite(v)) out[k] = Math.min(spec.max, Math.max(spec.min, v));
  }
  if (e.isKey && Number.isFinite(given.extend_min) && given.extend_min! > 0) out.extend_min = Math.min(EXTEND.max, Math.round(given.extend_min!));
  return out;
}

export function buildSession(id: string, given: Params = {}): Workout {
  const e = LIBRARY_BY_ID[id];
  if (!e) throw new ParamError(`Unknown session "${id}"`);
  const p = resolveParams(e, given);
  const w = e.build(p);
  const ext = p.extend_min ?? 0;
  if (ext < 10) return w;
  // Extra endurance goes after the main set, before the cool-down if there is one.
  const extra = once("Extra endurance", st(ext, 58, 70, "Easy endurance"));
  const last = w.blocks.at(-1);
  const blocks = last && /cool/i.test(last.title ?? "") ? [...w.blocks.slice(0, -1), extra, last] : [...w.blocks, extra];
  return { ...w, blocks };
}

/** Same parameters, whatever the key order (the database stores JSON keys in its own order, so a
 * plain JSON.stringify comparison saw a change that wasn't there). */
export function sameParams(a: Record<string, number> | undefined, b: Record<string, number> | undefined): boolean {
  const ka = Object.keys(a ?? {}).sort();
  const kb = Object.keys(b ?? {}).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a![k] === b![k]);
}
