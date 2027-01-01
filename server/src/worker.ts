// job-worker entry logic, called every minute by pg_cron (spec 3). Enqueues scheduled jobs in
// Europe/London time, then starts queued jobs for up to 45 s (the function limit is ~150 s).
import { createClient } from "@supabase/supabase-js";
import { AnthropicPlannerLlm, DEBRIEF_MODEL } from "./anthropic";
import { IntervalsClient } from "./intervals";
import { IntervalsWriter } from "./intervals-write";
import { type Deps, runOne } from "./jobs";
import { webPushNotifier } from "./notify";
import { loadRider } from "./rider";
import { aiAllowed, openRider } from "./riders";
import type { SupabaseStore } from "./supabase-store";
import { londonNow } from "./time";

export { londonNow };

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  INTERVALS_API_KEY?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  CRON_SECRET?: string;
}

/** Scheduled jobs, deduplicated by key so a minute-by-minute cron only enqueues each once. */
export async function enqueueScheduled(store: Pick<SupabaseStore, "enqueue">, ms: number) {
  const t = londonNow(ms);
  // Poll every 10 minutes, all day, so rides are in before the evening plan.
  const slot = Math.floor(t.minute / 10) * 10;
  await store.enqueue("poll-activities", {}, { dedupeKey: `poll:${t.date}T${t.hour}:${slot}` });
  // Plan once a day at 20:00, a few minutes after that slot's poll, so tomorrow's session is
  // settled the evening before (reviewing today's ride) rather than changing overnight.
  if (t.hour >= 20) await store.enqueue("plan-horizon", { review: t.date }, { dedupeKey: `plan-eve:${t.date}`, runAfter: ms + 5 * 60_000 });
  // The week in review, on Sunday evening after the plan has settled.
  if (t.hour >= 20 && new Date(`${t.date}T12:00:00Z`).getUTCDay() === 0) await store.enqueue("weekly-review", {}, { dedupeKey: `review:${t.date}`, runAfter: ms + 10 * 60_000 });
  // Fitness model at 19:00, before the evening plan reads it.
  if (t.hour >= 19) await store.enqueue("fitness", {}, { dedupeKey: `fitness:${t.date}` });
  // Bolt check every hour through the riding day (Intervals.icu and its Wahoo upload).
  if (t.hour >= 5 && t.hour <= 22) await store.enqueue("audit", {}, { dedupeKey: `audit:${t.date}:${t.hour}` });
}

export async function handleWorker(req: Request, env: Env, now = () => Date.now()): Promise<Response> {
  if (!env.CRON_SECRET || req.headers.get("x-cron-secret") !== env.CRON_SECRET) return new Response("forbidden", { status: 403 });
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return new Response("missing configuration", { status: 500 });

  // One rider per run (the schedule starts one for each), so nobody's run can touch another's.
  const body = (await req.json().catch(() => null)) as { rider?: string } | null;
  const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const open = await openRider(admin, env.INTERVALS_API_KEY, body?.rider);
  if (!open?.apiKey) return Response.json({ ran: [], skipped: "not connected" });
  const { account, db, store, apiKey } = open;
  const intervals = new IntervalsClient({ apiKey });
  const writer = new IntervalsWriter({ apiKey });
  const today = () => londonNow(now()).date;
  let rider: Awaited<ReturnType<typeof loadRider>> | null = null;
  const ai = Boolean(env.ANTHROPIC_API_KEY) && (await aiAllowed(account, store, today()));
  const deps: Deps = {
    device: account.device,
    store,
    intervals,
    writer,
    today,
    now,
    llm: ai ? new AnthropicPlannerLlm({ apiKey: env.ANTHROPIC_API_KEY }) : null,
    debriefLlm: ai ? new AnthropicPlannerLlm({ apiKey: env.ANTHROPIC_API_KEY }, DEBRIEF_MODEL) : null,
    rider: async () => (rider ??= await loadRider(db, intervals, today())),
    notify: webPushNotifier(db, { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY }),
  };

  await enqueueScheduled(store, now());
  const started = now();
  const ran: string[] = [];
  // Start jobs only in the first 45 s: a full re-plan can take a minute, and the function is
  // stopped at about 150 s, which would leave the job hanging for 5 minutes before a retry.
  while (now() - started < 45_000) {
    const job = await runOne(deps);
    if (!job) break;
    ran.push(`${job.kind}#${job.id}`);
  }
  return Response.json({ ran });
}
