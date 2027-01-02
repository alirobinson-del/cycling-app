// What a rider's own riding says about their type (core ridertype.ts): the suggestion behind the
// "What kind of rider are you?" question, and the nudge to move up once they've outgrown it.
import { addDays, daysBetween, isRiderType, RIDER_TYPES, type RiderType, suggestRiderType, typicalHours, weekStart } from "@coach/core";
import type { RiderDb } from "./rider-db";

const LOOK_BACK_WEEKS = 16;
/** Weeks seen before what the app saw outranks what the rider estimated. */
const ENOUGH_WEEKS = 4;
/** Days on a type before the app says they've outgrown it. */
const SETTLED_DAYS = 42;

export interface RidingProfile {
  /** Hours in a typical good week, or null when the app hasn't seen any riding. */
  hours: number | null;
  suggested: RiderType | null;
  /** The type their last six weeks fit, when it's above the one they chose. */
  outgrown?: RiderType;
}

export async function ridingProfile(db: RiderDb, today: string): Promise<RidingProfile> {
  const monday = weekStart(today);
  const from = addDays(monday, -7 * LOOK_BACK_WEEKS);
  const [profile, acts] = await Promise.all([
    db.from("profile").select("ftp_w, weight_kg, rider_type, rider_type_set_on, untracked_hours").limit(1).maybeSingle(),
    db.from("activities").select("start_utc, duration_s").gte("start_utc", `${from}T00:00:00Z`).lt("start_utc", `${monday}T00:00:00Z`),
  ]);
  if (profile.error || acts.error) throw new Error((profile.error ?? acts.error)!.message);
  const p = profile.data;
  const by = new Map<string, number>();
  for (const a of acts.data ?? []) {
    const w = weekStart(String(a.start_utc).slice(0, 10));
    by.set(w, (by.get(w) ?? 0) + a.duration_s / 3600);
  }
  // Weeks since the first ride seen: a new account isn't marked down for weeks it couldn't see.
  const first = [...by.keys()].sort()[0];
  const weeks = first ? Array.from({ length: daysBetween(first, monday) / 7 }, (_, i) => by.get(addDays(first, 7 * i)) ?? 0) : [];
  // Riding the rider says went unseen only counts until there's enough real riding to go by.
  const seen = weeks.length ? typicalHours(weeks) : 0;
  const hours = weeks.length >= ENOUGH_WEEKS ? seen : Math.max(seen, Number(p?.untracked_hours ?? 0));
  const wkg = p?.ftp_w && Number(p.weight_kg) > 0 ? p.ftp_w / Number(p.weight_kg) : undefined;
  const out: RidingProfile = { hours: hours > 0 ? Math.round(hours * 2) / 2 : null, suggested: hours > 0 ? suggestRiderType(hours, wkg) : null };
  const type = p?.rider_type;
  if (isRiderType(type) && p?.rider_type_set_on && daysBetween(p.rider_type_set_on, today) >= SETTLED_DAYS) {
    const now = suggestRiderType(typicalHours(Array.from({ length: 6 }, (_, i) => by.get(addDays(monday, -7 * (i + 1))) ?? 0)), wkg);
    if (RIDER_TYPES.indexOf(now) > RIDER_TYPES.indexOf(type)) out.outgrown = now;
  }
  return out;
}
