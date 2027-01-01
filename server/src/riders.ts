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
  /** A guest's own Claude key is saved, and the monthly limit they set for it. */
  ownClaude: boolean;
  claudeCapGbp: number;
}

export const accountOf = (r: Record<string, unknown>): RiderAccount => ({
  userId: r.user_id as string,
  isOwner: Boolean(r.is_owner),
  name: (r.name as string) ?? "",
  athleteId: (r.athlete_id as string | null) ?? null,
  device: r.device === "garmin" ? "garmin" : "wahoo",
  aiCapGbp: Number(r.ai_cap_gbp ?? 0),
  connected: Boolean(r.is_owner || r.key_secret),
  ownClaude: !r.is_owner && Boolean(r.claude_secret),
  claudeCapGbp: Number(r.claude_cap_gbp ?? 0),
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

/** This rider's Claude spend this month, on whichever key the store is counting. */
export const spentThisMonth = async (store: Pick<SupabaseStore, "usageSince">, today: string) => (await store.usageSince(`${today.slice(0, 7)}-01`)).reduce((t, u) => t + u.costGbp, 0);

/** The Claude key to use for this rider now, or null for no AI. A guest's own key comes first, up to
 * their own limit, and never falls back to the owner's: otherwise the owner would pay without knowing.
 * The store then counts spend against whoever is paying. (The owner's own caps are checked where it's used.) */
export async function claudeKey(admin: Pick<SupabaseClient, "rpc">, a: RiderAccount, store: Pick<SupabaseStore, "usageSince" | "ownKey">, ownerKey: string | undefined, today: string): Promise<string | null> {
  store.ownKey = a.ownClaude;
  if (a.isOwner) return ownerKey || null;
  const cap = a.ownClaude ? a.claudeCapGbp : a.aiCapGbp;
  if (!(cap > 0) || (await spentThisMonth(store, today)) >= cap) return null;
  if (!a.ownClaude) return ownerKey || null;
  const k = await admin.rpc("get_claude_key", { p_user: a.userId });
  if (k.error) throw new Error(k.error.message);
  return (k.data as string | null) || null;
}
