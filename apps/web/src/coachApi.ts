// Calls to the coach-chat Edge Function and reads of the stored conversation.
import type { MenuItem, ReturnAnswer, RiderType } from "@coach/core";
import { supabase } from "./remote";

export interface ProposalCard {
  id: number;
  kind?: "change" | "return";
  summary: string;
  changes: { date: string; before: string; after: string }[];
  status?: "pending" | "accepted" | "kept" | "stale" | "failed";
}

export interface ChatItem {
  role: "user" | "coach";
  text: string;
  unmatched?: string[];
}

export async function loadConversation(): Promise<ChatItem[]> {
  if (!supabase) return [];
  const t = await supabase.from("chat_threads").select("id").order("id", { ascending: false }).limit(1).maybeSingle();
  if (!t.data) return [];
  const { data } = await supabase.from("chat_messages").select("role, content, unmatched_numbers").eq("thread_id", t.data.id).order("id", { ascending: false }).limit(200); // newest 200, shown oldest first below
  const out: ChatItem[] = [];
  for (const m of [...(data ?? [])].reverse()) {
    if (m.role === "user" && typeof m.content === "string") out.push({ role: "user", text: m.content });
    if (m.role === "assistant" && Array.isArray(m.content)) {
      const text = (m.content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      if (text) out.push({ role: "coach", text, unmatched: m.unmatched_numbers ?? [] });
    }
  }
  return out;
}

export async function pendingProposals(): Promise<ProposalCard[]> {
  if (!supabase) return [];
  const { data } = await supabase.from("proposals").select("id, kind, summary, status, created_at").eq("status", "pending").order("id", { ascending: false }).limit(3);
  return (data ?? []).map((p) => ({ id: p.id, kind: p.kind, summary: p.summary, changes: [], status: p.status }));
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error("Sign in to use the coach.");
  const { data, error } = await supabase.functions.invoke("coach-chat", { body });
  if (error) throw new Error(error.message);
  return data as T;
}

export const sendMessage = (text: string) => call<{ text: string; proposals: ProposalCard[]; unmatched: string[]; warning?: string }>({ action: "message", text });
export const acceptCard = (proposalId: number) => call<{ ok: boolean; message?: string }>({ action: "accept", proposalId });
export const keepCard = (proposalId: number) => call<{ ok: boolean }>({ action: "keep", proposalId });

export type RideMenu = { id: string; label: string; blurb: string; items: MenuItem[] }[];
/** Every ride for a day, grouped and judged on the server (so anything offered can be saved). */
export const rideOptions = (date: string, minutes: number, indoor?: boolean) => call<{ ok: boolean; minutes: number; groups: RideMenu }>({ action: "options", date, minutes, ...(indoor !== undefined ? { indoor } : {}) });

export const swapRide = (date: string, libraryId: string | null, params: Record<string, number>) => call<{ ok: boolean; message?: string; rebalancing?: boolean; rebalanced?: string[]; summary?: string }>({ action: "swap", date, libraryId, params });

export interface FtpSuggestion {
  id: number;
  ftp_w: number;
  previous_w: number;
  source: "test" | "effort" | "model";
  evidence: { best_20min_w?: number; date?: string; direction?: "up" | "down"; reasons?: string[]; cp_w?: number; w_prime_j?: number };
}

export async function pendingFtp(): Promise<FtpSuggestion | null> {
  if (!supabase) return null;
  const { data } = await supabase.from("ftp_suggestions").select("id, ftp_w, previous_w, source, evidence").eq("status", "pending").order("id", { ascending: false }).limit(1).maybeSingle();
  return (data as FtpSuggestion | null) ?? null;
}

export const decideFtp = (suggestionId: number, accept: boolean) => call<{ ok: boolean; ftp?: number; message?: string }>({ action: "ftp", suggestionId, accept });

/** Ask the server to re-plan the fortnight now (after plan, week, gym or event changes). */
export const reportRideApi = (date: string, kind: string, minutes: number, rpe: number) => call<{ ok: boolean; message?: string; rebalancing?: boolean; rebalanced?: string[] }>({ action: "report", date, kind, minutes, rpe });
export const boltStatus = () => call<{ ok: boolean | null; issues?: string[]; checkedAt?: string; days?: number }>({ action: "bolt-status" });
export const resendToBolt = () => call<{ ok: boolean; message?: string; written?: number }>({ action: "resend" });
export const planStatus = () => call<{ busy: boolean }>({ action: "plan-status" });
export interface ReadinessStatus {
  state: "green" | "amber" | "red" | null;
  /** The rider type and approach the plan was last built for, and each week's hours under it (by Monday). */
  style?: string;
  hours?: Record<string, number>;
  reasons?: string[];
  hrvBaseline?: boolean;
  /** Mornings with HRV in the last 14 days, and the latest. */
  hrvDays?: number;
  lastHrv?: string | null;
  wellnessDays?: number;
  signals?: ("hrv" | "wellness" | "sessions")[];
  /** Today's morning check-in: done, or pre-filled from Intervals.icu where it has answers. */
  checkin?: { date: string; done: boolean; prefilled: boolean; values: Partial<Record<CheckinField, number>> };
  loadingRun?: number;
  at?: string;
  cadence?: import("@coach/core").Cadence;
}
export const readinessStatus = () => call<ReadinessStatus>({ action: "readiness" });
export type CheckinField = "sleep" | "soreness" | "fatigue" | "stress" | "motivation";
export const submitCheckin = (checkin: Partial<Record<CheckinField, number>>) =>
  call<{ ok: boolean; readiness: { state: "green" | "amber" | "red"; reasons: string[] }; replanning: boolean }>({ action: "checkin", checkin });
/** Re-plan now. `design` says the goal or a race changed, so the block is worth designing afresh;
 * anything else is re-planned by rule. */
export const requestReplan = (dates?: string[], design = false) => call<{ ok: boolean; message?: string }>({ action: "replan", ...(dates?.length ? { dates } : {}), ...(design ? { design: true } : {}) });
export interface ReturnOutline { days_off: number; until: string; weeks: string[] }
export const previewReturn = () => call<{ ok: boolean; message?: string; summary?: string; outline?: ReturnOutline | null }>({ action: "return-preview" });
export const startReturn = () => call<{ ok: boolean; message?: string }>({ action: "return" });
export interface MoveLine { hours: number; keys: number }
export interface MovePreview { label: string; now: [MoveLine, MoveLine]; then: [MoveLine, MoveLine]; firstHard?: { date: string; name: string }; cautions: string[]; declare: string; stamp: string }
export interface MoveRequest { choice: string; hours: number; weeks: number }
export const previewMove = (m: MoveRequest) => call<{ ok: boolean; message?: string; preview?: MovePreview }>({ action: "move-preview", ...m });
export const confirmMove = (m: MoveRequest & { stamp: string; declared: boolean }) => call<{ ok: boolean; message?: string; changed?: boolean; label?: string }>({ action: "move", ...m });
export const undoMove = () => call<{ ok: boolean; message?: string }>({ action: "move-undo" });
/** What the rider's own riding says about their type. */
export interface RidingProfile { hours: number | null; suggested: RiderType | null; outgrown?: RiderType }
export const ridingProfile = () => call<RidingProfile>({ action: "rider-type" });
/** The week back the rider hasn't been asked about yet, and their answer. */
export interface ReturnCheck { week: number; weeks: number; end: string }
export const returnCheck = () => call<{ due: ReturnCheck | null }>({ action: "return-check" });
export const answerReturnCheck = (answer: ReturnAnswer, end: string) => call<{ ok: boolean; message?: string; changed?: boolean }>({ action: "return-check", answer, end });
export type WeeklyReview = import("@coach/core").WeeklyReview;
export const weeklyReview = () => call<{ review: WeeklyReview | null }>({ action: "review" });
export const syncFtp = () => call<{ ok: boolean; message?: string }>({ action: "ftp-sync" });

export interface FitnessData {
  at: string;
  ftp: number;
  ftpEstimate: number | null;
  sources: { best20?: number; best60?: number; cp?: number };
  cp: number | null;
  wPrime: number | null;
  durability: { pct: number; over: 5 | 20; afterKj: number; watts: number; date: string } | null;
  direction: "up" | "down" | "hold" | "stale";
  suggest: number | null;
  evidence: string[];
}

export interface LoggedProjection { blockId: number; madeOn: string; targetDate: string; start: number; low: number; high: number; actual?: number | null; basis: string[] }
export interface ProgressData {
  calibration?: import("@coach/core").Calibration;
  recentPredictions?: { date: string; system: string; predicted: import("@coach/core").Difficulty; successPct: number; clean: boolean }[];
  projections?: LoggedProjection[];
  /** The block the server is logging projections for now. */
  blockId?: number | null;
  fitness?: FitnessData | null;
  fitnessLog?: { date: string; ftp_w: number; ftp_estimate: number | null; cp_w: number | null; w_prime_j: number | null; durability_pct: number | null; direction: string }[];
  curves: Record<string, Record<string, number | null>>;
  weightKg: number;
  streak: number;
  levels: Record<string, number>;
  levelLog: { date: string; system: string; session: string; session_level: number; before: number; after: number; score: number | null; rpe: number | null }[];
  badges: { id: string; name: string; earned: boolean; detail: string; progress?: number }[];
}
export const loadProgress = () => call<ProgressData>({ action: "progress" });

export const testPush = () => call<{ ok: boolean; message?: string }>({ action: "test-push" });
