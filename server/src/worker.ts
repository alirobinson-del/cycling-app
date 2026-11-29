// job-worker entry logic, called every minute by pg_cron (spec 3). Enqueues scheduled jobs in
// Europe/London time, then starts queued jobs for up to 45 s (the function limit is ~150 s).
import { createClient } from "@supabase/supabase-js";
import { AnthropicPlannerLlm, DEBRIEF_MODEL } from "./anthropic";
import { IntervalsClient } from "./intervals";
import { IntervalsWriter } from "./intervals-write";
import { type Deps, runOne } from "./jobs";
import { webPushNotifier } from "./notify";
import { loadRider } from "./rider";
import { SupabaseStore } from "./supabase-store";

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  INTERVALS_API_KEY?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  CRON_SECRET?: string;
}

/** Local date and time in Europe/London. */
export function londonNow(ms: number): { date: string; hour: number; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute) };
}

/** Scheduled jobs, deduplicated by key so a minute-by-minute cron only enqueues each once. */
export async function enqueueScheduled(store: Pick<SupabaseStore, "enqueue">, ms: number) {
  const t = londonNow(ms);
  // Poll every 10 minutes, all day, so late-evening rides are in before the morning plan.
  const slot = Math.floor(t.minute / 10) * 10;
  await store.enqueue("poll-activities", {}, { dedupeKey: `poll:${t.date}T${t.hour}:${slot}` });
  // Plan once a day from 04:00, a few minutes after that slot's poll, so the adapt check sees
  // every ride from yesterday.
  if (t.hour >= 4) await store.enqueue("plan-horizon", {}, { dedupeKey: `plan:${t.date}`, runAfter: ms + 5 * 60_000 });
  // Bolt check every hour through the riding day (Intervals.icu and its Wahoo upload).
  if (t.hour >= 5 && t.hour <= 22) await store.enqueue("audit", {}, { dedupeKey: `audit:${t.date}:${t.hour}` });
}

export async function handleWorker(req: Request, env: Env, now = () => Date.now()): Promise<Response> {
  if (!env.CRON_SECRET || req.headers.get("x-cron-secret") !== env.CRON_SECRET) return new Response("forbidden", { status: 403 });
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.INTERVALS_API_KEY) return new Response("missing configuration", { status: 500 });

  const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const store = await SupabaseStore.forSingleRider(db);
  const intervals = new IntervalsClient({ apiKey: env.INTERVALS_API_KEY });
  const writer = new IntervalsWriter({ apiKey: env.INTERVALS_API_KEY });
  const today = () => londonNow(now()).date;
  let rider: Awaited<ReturnType<typeof loadRider>> | null = null;
  const deps: Deps = {
    store,
    intervals,
    writer,
    today,
    now,
    llm: env.ANTHROPIC_API_KEY ? new AnthropicPlannerLlm({ apiKey: env.ANTHROPIC_API_KEY }) : null,
    debriefLlm: env.ANTHROPIC_API_KEY ? new AnthropicPlannerLlm({ apiKey: env.ANTHROPIC_API_KEY }, DEBRIEF_MODEL) : null,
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
