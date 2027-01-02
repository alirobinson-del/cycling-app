// The rider's account: who they are, their Intervals.icu connection, and (owner only) the others.
import type { Device } from "@coach/core";
import { supabase } from "./remote";

export interface Account {
  isOwner: boolean;
  name: string;
  device: Device;
  aiCapGbp: number;
  /** They use their own Claude key. */
  ownClaude: boolean;
}

/** What Intervals.icu shares with each bike computer, and the rides the app can read. */
export interface Connection {
  connected: boolean;
  message?: string;
  device?: Device;
  athlete?: { ftp: number | null; weightKg: number | null; maxHr: number | null; links: Record<Device, { rides: boolean; workouts: boolean }> };
  rides?: number;
  hidden?: number;
  /** Hours in a typical good week, from those rides. */
  hours?: number | null;
}

export interface Guest {
  userId: string;
  name: string;
  connected: boolean;
  aiCapGbp: number;
  ownClaude: boolean;
}

export async function loadAccount(): Promise<Account | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from("riders").select("is_owner, name, device, ai_cap_gbp, claude_secret").maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { isOwner: data.is_owner, name: data.name, device: data.device, aiCapGbp: Number(data.ai_cap_gbp), ownClaude: Boolean(data.claude_secret) } : null;
}

type Reply<T> = ({ ok: true } & T) | ({ ok: false; message?: string } & Partial<T>);

export async function accountCall<T = object>(body: Record<string, unknown>): Promise<Reply<T>> {
  if (!supabase) return { ok: false, message: "Sign-in isn't configured in this build." } as Reply<T>;
  const { data, error } = await supabase.functions.invoke("account", { body });
  if (error) return { ok: false, message: "Couldn't reach the app's server. Check your signal and try again." } as Reply<T>;
  return data as Reply<T>;
}
