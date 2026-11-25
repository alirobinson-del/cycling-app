// Dry run of the server jobs against real Intervals.icu data. Reads only; writes nothing.
// Run in the build container with: NODE_USE_ENV_PROXY=1 npx tsx scripts/dry-run.ts
import { addDays, buildSkeleton, describeWorkout, buildSession, range, weekStart } from "../packages/core/src/index";
import { handlers, IntervalsClient, MemoryStore, runOne, type Deps } from "../server/src/index";

const today = new Date().toISOString().slice(0, 10);
const intervals = new IntervalsClient();
const store = new MemoryStore();
const writes: string[] = [];
const writer = {
  upsertEvents: async (evs: { external_id?: string; name: string; start_date_local: string }[]) => {
    for (const e of evs) writes.push(`${e.start_date_local.slice(0, 10)}  ${e.name}`);
    return evs.map((e, i) => ({ ...e, id: -1 - i }));
  },
  deleteEvent: async () => undefined,
} as unknown as Deps["writer"];

const athlete = (await intervals.athlete()) as { sportSettings?: { types?: string[]; ftp?: number; max_hr?: number }[] };
const ride = athlete.sportSettings?.find((s) => s.types?.includes("Ride"));
const ftp = ride?.ftp ?? 390;
const wellness = await intervals.wellness(addDays(today, -1), today);
const w = wellness.at(-1);
const skeleton = buildSkeleton({ goal: "ftp", start: weekStart(today), hours: 11 });
const template = [75, 90, 90, 90, 60, 240, 180];
const d: Deps = {
  store,
  intervals,
  writer,
  today: () => today,
  rider: async () => ({
    ftp,
    maxHr: ride?.max_hr ?? 179,
    goal: "ftp",
    skeleton,
    ctx: (t: string) => ({
      today: t,
      skeleton,
      availability: Object.fromEntries(range(skeleton[0]!.start, 100).map((x, i) => [x, template[i % 7]!])),
      gymDays: [],
      events: [],
      healthFlags: [],
      history: [],
      ctl: w?.ctl ?? 0,
      atl: w?.atl ?? 0,
    }),
  }),
};

await store.setCursor("activities", addDays(today, -120));
await store.enqueue("poll-activities");
await store.enqueue("plan-horizon");
let n = 0;
while ((await runOne(d, handlers)) && n++ < 200);
const jobs = await store.jobs();
console.log(`FTP ${ftp}, CTL ${w?.ctl?.toFixed(1)}, ATL ${w?.atl?.toFixed(1)}`);
console.log(`jobs: ${jobs.length}, done ${jobs.filter((j) => j.status === "done").length}, failed ${jobs.filter((j) => j.status === "failed").map((j) => `${j.kind}: ${j.lastError}`).join(" | ") || 0}, queued debriefs ${jobs.filter((j) => j.kind === "debrief").length}`);
const analysed = [...store.analyses.entries()].slice(0, 3);
for (const [id, a] of analysed) console.log(`ride ${id}: avg ${a.facts.avgW} W, 20m best ${a.facts.bests[1200] ?? "-"} W, flags ${a.facts.flags.join(",") || "none"}`);
console.log("\nWould write to Intervals.icu (days 1-7 only):");
for (const x of writes) console.log("  " + x);
const s = (await store.sessionsBetween(today, addDays(today, 13))).find((x) => x.isKey);
if (s) console.log(`\nFirst key session: ${describeWorkout(buildSession(s.libraryId, s.params), ftp).headline}`);
