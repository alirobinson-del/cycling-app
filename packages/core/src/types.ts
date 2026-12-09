// Domain types shared by the web app, Edge Functions and tests (spec sections 4 and 5).

export type EnergySystem =
  | "recovery"
  | "endurance"
  | "tempo"
  | "threshold"
  | "vo2"
  | "anaerobic"
  | "sprint"
  | "race_pace"
  | "test";

/** Strong: several RCTs or meta-analyses in trained athletes. Moderate: one or two controlled
 * trials in trained cyclists. Weak: a small study, another population or extrapolation.
 * Practice-only: coaching or vendor convention with no trial behind it. */
export type EvidenceGrade = "strong" | "moderate" | "weak" | "practice_only";

export type Terrain = "any" | "flat_loop" | "steady_climb" | "quiet_sprint_road";

export type WeekType = "base" | "build" | "specialty" | "recovery" | "taper" | "race";

export type Slot = "morning" | "evening" | "commute";

/** One power step. Power is a %FTP range; Intervals.icu receives it as a range. */
export interface Step {
  durationS: number;
  lowPct: number;
  highPct: number;
  cue?: string;
}

/** A block of steps, optionally repeated (e.g. "4x"). */
export interface Block {
  title?: string;
  repeat: number;
  steps: Step[];
}

export interface Workout {
  name: string;
  blocks: Block[];
}

export interface ParamSpec {
  min: number;
  max: number;
  default: number;
  step?: number;
  unit?: string;
}

export type Params = Record<string, number>;

export interface LibraryEntry {
  id: string;
  name: string;
  energySystem: EnergySystem;
  isKey: boolean;
  evidenceGrade: EvidenceGrade;
  source: string;
  terrain: Terrain;
  outdoorNotes: string;
  abortRules: string[];
  params: Record<string, ParamSpec>;
  variants: { easier?: string; harder?: string; shorter?: string; longer?: string };
  build: (p: Params) => Workout;
}

export type EventKind = "race" | "group_ride";
export type RacePriority = "A" | "B" | "C";
export type GroupRidePriority = "key" | "train_through";

export interface TrainingEvent {
  date: string; // YYYY-MM-DD, Europe/London
  kind: EventKind;
  name: string;
  priority: RacePriority | GroupRidePriority;
  expectedMinutes: number;
  expectedTss: number;
}

export interface GymDay {
  date: string;
  type: "heavy_legs" | "upper_body";
  time: "morning" | "evening";
}

export interface HealthFlag {
  kind: "ill" | "injured" | "pain";
  startedAt: string;
  clearedAt?: string;
}

export interface PlannedDay {
  date: string;
  slot: Slot;
  libraryId: string;
  params: Params;
  reason: string;
  horizonState: "committed" | "draft";
}
