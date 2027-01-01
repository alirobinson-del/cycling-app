// Who a request or worker run is for: their account, their own database view, and their key.
import type { Device } from "@coach/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RiderDb } from "./rider-db";
import { SupabaseStore } from "./supabase-store";

export interface RiderAccount {
  userId: string;
  isOwner: boolean;
  name: string;
  athleteId: string | null;
  device: Device;
  /** Monthly AI limit for a guest rider, in pounds; 0 = no AI. The owner has the app's own caps. */
  aiCapGbp: number;
  connected: boolean;
}

export const accountOf = (r: Record<string, unknown>): RiderAccount => ({
  userId: r.user_id as string,
  isOwner: Boolean(r.is_owner),
  name: (r.name as string) ?? "",
  athleteId: (r.athlete_id as string | null) ?? null,
  device: r.device === "garmin" ? "garmin" : "wahoo",
  aiCapGbp: Number(r.ai_cap_gbp ?? 0),
  connected: Boolean(r.is_owner || r.key_secret),
});

/** Open one rider. Without an id (an older schedule), the owner. Null if there is no such rider. */
export async function openRider(admin: SupabaseClient, ownerKey: string | undefined, userId?: string) {
  const q = admin.from("riders").select("*");
  const { data, error } = await (userId ? q.eq("user_id", userId) : q.eq("is_owner", true)).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const account = accountOf(data);
  let apiKey: string | null = null;
  if (data.key_secret) {
    const k = await admin.rpc("get_rider_key", { p_user: account.userId });
    if (k.error) throw new Error(k.error.message);
    apiKey = (k.data as string | null) ?? null;
  } else if (account.isOwner) apiKey = ownerKey ?? null; // the app's own key is only ever the owner's
  const db = new RiderDb(admin, account.userId);
  return { account, apiKey, db, store: new SupabaseStore(db) };
}

/** May Claude be called for this rider now? (The owner's own caps are checked where it's used.) */
export async function aiAllowed(a: Pick<RiderAccount, "isOwner" | "aiCapGbp">, store: Pick<SupabaseStore, "usageSince">, today: string): Promise<boolean> {
  if (a.isOwner) return true;
  if (!(a.aiCapGbp > 0)) return false;
  const spent = (await store.usageSince(`${today.slice(0, 7)}-01`)).reduce((t, u) => t + u.costGbp, 0);
  return spent < a.aiCapGbp;
}
