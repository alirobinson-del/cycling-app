// account Edge Function logic: invites, joining, connecting Intervals.icu, and the owner's rider
// list. Joining needs a one-time invite from the owner; public sign-up stays off in Supabase.
import { addDays, daysBetween, type Device, typicalHours } from "@coach/core";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { checkClaudeKey } from "./anthropic";
import { kickWorker } from "./coach-handler";
import { type AthleteSummary, IntervalsClient, IntervalsError, readAthlete } from "./intervals";
import { type RiderAccount, accountOf, openRider, spentThisMonth } from "./riders";
import { londonNow } from "./time";
import type { Env } from "./worker";

export const INVITE_DAYS = 14;
const DUPLICATE = "23505";

type Body = { action: "check" | "join" | "status" | "connect" | "device" | "ready" | "delete" | "invite" | "riders" | "ai" | "password-link" | "claude" | "claude-key" | "claude-cap" | "claude-remove"; code?: string; email?: string; password?: string; key?: string; device?: Device; name?: string; userId?: string; capGbp?: number };

const hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const newCode = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");

/** What's connected and what still needs switching on, from a live look at Intervals.icu. */
export interface Connection {
  athlete: Omit<AthleteSummary, "id">;
  /** Rides the app can read in the last six weeks, and ones Strava's terms keep from it. */
  rides: number;
  hidden: number;
  /** Hours in a typical good week, from those rides (null = none seen). */
  hours: number | null;
}

async function look(client: IntervalsClient, today: string): Promise<{ id: string; seen: Connection }> {
  const [a, acts] = await Promise.all([client.athlete(), client.activities(addDays(today, -42), today)]);
  const { id, ...athlete } = readAthlete(a);
  const rides = acts.filter((x) => /Ride/.test(x.type ?? ""));
  const weeks = [0, 1, 2, 3, 4, 5].map((k) => rides.filter((x) => { const ago = daysBetween(String(x.start_date_local).slice(0, 10), today); return ago >= 7 * k && ago < 7 * k + 7; }).reduce((t, x) => t + (x.moving_time ?? 0), 0) / 3600);
  return { id, seen: { athlete, rides: rides.length, hidden: acts.filter((x) => !x.type).length, hours: rides.length ? Math.round(typicalHours(weeks) * 2) / 2 : null } };
}

/** Garmin unless Intervals.icu only talks to a Wahoo. */
export function guessDevice(links: AthleteSummary["links"]): Device {
  const garmin = links.garmin.rides || links.garmin.workouts;
  const wahoo = links.wahoo.rides || links.wahoo.workouts;
  return wahoo && !garmin ? "wahoo" : "garmin";
}

export async function handleAccount(req: Request, env: Env, opts: { fetch?: typeof fetch; admin?: SupabaseClient } = {}): Promise<Response> {
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
  const no = (message: string) => json({ ok: false, message });
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "missing configuration" }, 500);
  const admin = opts.admin ?? createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const body = (await req.json().catch(() => ({}))) as Body;
  const today = londonNow(Date.now()).date;
  const intervals = (apiKey: string) => new IntervalsClient({ apiKey, retries: 1, ...(opts.fetch ? { fetch: opts.fetch } : {}) });

  // Before signing in: an invite link.
  const GONE = "This invite has been used or has expired. Ask for a new link.";
  if (body.action === "check" || body.action === "join") {
    if (typeof body.code !== "string" || !/^[\w-]{22}$/.test(body.code)) return no(GONE);
    const code_hash = await hash(body.code);
    const now = new Date().toISOString();
    if (body.action === "check") {
      const { data } = await admin.from("invites").select("name").eq("code_hash", code_hash).is("used_at", null).gt("expires_at", now).maybeSingle();
      return data ? json({ ok: true, name: data.name }) : no(GONE);
    }
    const email = String(body.email ?? "").trim();
    const password = String(body.password ?? "");
    if (!/^\S+@\S+\.\S+$/.test(email)) return no("Check your email address.");
    if (password.length < 8) return no("Use a password of at least 8 characters.");
    // Claimed in one statement, so a link can never make two accounts; released if anything fails.
    const claim = await admin.from("invites").update({ used_at: now }).eq("code_hash", code_hash).is("used_at", null).gt("expires_at", now).select("id, name").maybeSingle();
    if (claim.error) return json({ error: "Couldn't check the invite. Try again." }, 500);
    if (!claim.data) return no(GONE);
    const release = () => admin.from("invites").update({ used_at: null }).eq("id", claim.data!.id);
    const made = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (made.error || !made.data.user) {
      await release();
      return no(/already|exists/i.test(made.error?.message ?? "") ? "There's already an account with that email. Sign in instead." : (made.error?.message ?? "Couldn't make the account. Try again."));
    }
    const row = await admin.from("riders").insert({ user_id: made.data.user.id, name: claim.data.name, device: "garmin" });
    if (row.error) {
      await admin.auth.admin.deleteUser(made.data.user.id);
      await release();
      return json({ error: "Couldn't make the account. Try again." }, 500);
    }
    return json({ ok: true });
  }

  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const userId = (await admin.auth.getUser(jwt)).data.user?.id;
  if (!userId) return json({ error: "not signed in" }, 401);
  let open = await openRider(admin, env.INTERVALS_API_KEY, userId);
  if (!open) {
    // A fresh copy of the app: the first person in is its owner. Anyone else needs an invite.
    const { count, error } = await admin.from("riders").select("user_id", { count: "exact", head: true });
    if (error || count !== 0) return json({ error: "This account isn't set up for the app." }, 403);
    await admin.from("riders").insert({ user_id: userId, is_owner: true });
    open = await openRider(admin, env.INTERVALS_API_KEY, userId);
    if (!open) return json({ error: "This account isn't set up for the app." }, 403);
  }
  const me: RiderAccount = open.account;

  if (body.action === "status") {
    if (!open.apiKey) return json({ ok: true, connected: false });
    try {
      const { seen } = await look(intervals(open.apiKey), today);
      return json({ ok: true, connected: true, device: me.device, ...seen });
    } catch (e) {
      if (e instanceof IntervalsError && [401, 403].includes(e.status)) return json({ ok: true, connected: false, message: "Intervals.icu no longer accepts your key. Paste a new one." });
      return no("Couldn't reach Intervals.icu. Try again in a minute.");
    }
  }

  if (body.action === "connect") {
    const key = String(body.key ?? "").trim();
    if (!/^[\w-]{10,100}$/.test(key)) return no("That doesn't look like an Intervals.icu API key. Copy it again from Developer Settings.");
    let c: Awaited<ReturnType<typeof look>>;
    try {
      c = await look(intervals(key), today);
    } catch (e) {
      return no(e instanceof IntervalsError && [401, 403].includes(e.status) ? "Intervals.icu didn't accept that key. Copy it again from Developer Settings." : "Couldn't reach Intervals.icu. Try again in a minute.");
    }
    if (!c.id) return no("Couldn't read that Intervals.icu account. Try again in a minute.");
    // The app's own key belongs to the owner's Intervals.icu account, whether or not it's on record yet.
    const owner = me.isOwner ? null : await openRider(admin, env.INTERVALS_API_KEY);
    if (owner?.apiKey && !owner.account.athleteId) {
      const id = readAthlete(await intervals(owner.apiKey).athlete()).id;
      if (id) await admin.from("riders").update({ athlete_id: id }).eq("user_id", owner.account.userId);
    }
    if (me.athleteId && me.athleteId !== c.id) return no("That key is for a different Intervals.icu account from the one you first connected.");
    const device = me.athleteId ? me.device : guessDevice(c.seen.athlete.links);
    const saved = await admin.from("riders").update({ athlete_id: c.id, device }).eq("user_id", userId);
    if (saved.error) return no(saved.error.code === DUPLICATE ? "That Intervals.icu account is already connected to another rider here. Use your own key." : "Couldn't save that. Try again.");
    const set = await admin.rpc("set_rider_key", { p_user: userId, p_key: key });
    if (set.error) return no("Couldn't save the key. Try again.");
    return json({ ok: true, connected: true, device, ...c.seen });
  }

  if (body.action === "device" && (body.device === "garmin" || body.device === "wahoo")) {
    const r = await admin.from("riders").update({ device: body.device }).eq("user_id", userId);
    return r.error ? no("Couldn't save that. Try again.") : json({ ok: true });
  }

  // A guest's own Claude key: checked, stored encrypted, billed to them, and never sent back.
  if (body.action === "claude" || body.action === "claude-key" || body.action === "claude-cap" || body.action === "claude-remove") {
    if (me.isOwner) return no("Your Claude key is already set on the server.");
    const failed = () => no("Couldn't save that. Try again.");
    if (body.action === "claude-remove") return (await admin.rpc("set_claude_key", { p_user: userId, p_key: null })).error ? failed() : json({ ok: true });
    if (body.action === "claude") {
      open.store.ownKey = true;
      return json({ ok: true, ownClaude: me.ownClaude, capGbp: me.claudeCapGbp, spentGbp: Math.round((await spentThisMonth(open.store, today)) * 100) / 100 });
    }
    const cap = Math.round(Number(body.capGbp));
    if (!(cap >= 1 && cap <= 15)) return no("Choose a monthly limit from £1 to £15.");
    const key = String(body.key ?? "").trim();
    if (body.action === "claude-key") {
      if (!/^sk-ant-[\w-]{20,300}$/.test(key)) return no("That doesn't look like a Claude API key. It starts with sk-ant-.");
      const state = await checkClaudeKey(key);
      if (state !== "ok") return no(state === "rejected" ? "Claude didn't accept that key. Copy it again, or make a new one." : "Couldn't reach Claude to check the key. Try again in a minute.");
    }
    // The limit first, so a key is never live without it.
    if ((await admin.from("riders").update({ claude_cap_gbp: cap }).eq("user_id", userId)).error) return failed();
    if (body.action === "claude-key" && (await admin.rpc("set_claude_key", { p_user: userId, p_key: key })).error) return failed();
    return json({ ok: true });
  }

  // Setup finished: read six weeks of rides, work out fitness, then build the first plan.
  if (body.action === "ready") {
    if (!open.apiKey) return no("Connect Intervals.icu first.");
    await open.store.enqueue("poll-activities", { days: 42, welcome: true }, { dedupeKey: `welcome:${Math.floor(Date.now() / 60_000)}`, runAfter: Date.now() - 1000 });
    kickWorker(env, userId);
    return json({ ok: true });
  }

  // Deleting the login deletes every row that belongs to it, and its key.
  if (body.action === "delete") {
    if (me.isOwner) return no("The owner's account can't be deleted from the app.");
    const r = await admin.auth.admin.deleteUser(userId);
    return r.error ? no("Couldn't delete the account. Try again.") : json({ ok: true });
  }

  // The owner's side: invites, the list of riders, and each one's AI allowance. Never their training.
  if (!me.isOwner) return json({ error: "Only the owner can do that." }, 403);
  if (body.action === "invite") {
    const name = String(body.name ?? "").trim().slice(0, 40);
    if (!name) return no("Who is it for?");
    const code = newCode();
    const expires = new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString();
    // One open link at a time: a new one cancels any not yet used.
    await admin.from("invites").delete().is("used_at", null);
    const r = await admin.from("invites").insert({ code_hash: await hash(code), name, expires_at: expires });
    return r.error ? no("Couldn't make the invite. Try again.") : json({ ok: true, code, expires });
  }
  const guests = async () => ((await admin.from("riders").select("*").eq("is_owner", false).order("created_at")).data ?? []).map(accountOf);
  if (body.action === "riders") return json({ ok: true, riders: (await guests()).map((g) => ({ userId: g.userId, name: g.name, connected: g.connected, aiCapGbp: g.aiCapGbp, ownClaude: g.ownClaude })) });
  const guest = (await guests()).find((g) => g.userId === body.userId);
  if (body.action === "ai" && guest) {
    const cap = Math.max(0, Math.min(10, Number(body.capGbp) || 0));
    const r = await admin.from("riders").update({ ai_cap_gbp: cap }).eq("user_id", guest.userId);
    return r.error ? no("Couldn't save that. Try again.") : json({ ok: true });
  }
  if (body.action === "password-link" && guest) {
    const email = (await admin.auth.admin.getUserById(guest.userId)).data.user?.email;
    const origin = req.headers.get("Origin") ?? "";
    const r = email ? await admin.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: `${origin}/?setup=1` } }) : null;
    const link = r?.data.properties?.action_link;
    return link ? json({ ok: true, link }) : no("Couldn't make the link. Try again.");
  }
  return json({ error: "bad request" }, 400);
}
