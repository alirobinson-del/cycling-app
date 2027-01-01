import { addDays, blockOf, buildSession, buildSkeleton, reportedSession, decayLevels, DEFAULT_LEVELS, withRollingBlocks, LIBRARY_BY_ID, planHorizon, range, sessionLevel, validate, type ValidationContext } from "@coach/core";
import { describe, expect, it } from "vitest";
import { type AuditEvent, auditBolt, auditDelivery } from "../src/audit";
import { commitPlanChange, externalId, startLocal } from "../src/commit";
import { IntervalsClient, IntervalsError, type IntervalsEvent } from "../src/intervals";
import { type Deps, handlers, RIDER_SWAP_REASON, runOne } from "../src/jobs";
import { MemoryStore, type StoredSession } from "../src/store";
import type { PlannedSessionInput } from "@coach/core";

type P = PlannedSessionInput & { reason: string };

const TODAY = "2026-11-30"; // Monday
const sk = buildSkeleton({ goal: "ftp", start: TODAY, hours: 11 });
const TEMPLATE = [75, 90, 90, 90, 60, 240, 180];
const ctx = (today = TODAY): ValidationContext => ({
  today,
  skeleton: sk,
  availability: Object.fromEntries(range(sk[0]!.start, 90).map((d, i) => [d, TEMPLATE[i % 7]!])),
  gymDays: [],
  events: [],
  healthFlags: [],
  history: [],
  ctl: 60,
  atl: 60,
});

class FakeWriter {
  upserts: IntervalsEvent[][] = [];
  deletes: number[] = [];
  private id = 100;
  async upsertEvents(evs: IntervalsEvent[]) {
    this.upserts.push(evs);
    return evs.map((e) => ({ ...e, id: this.id++ }));
  }
  async deleteEvent(id: number) {
    this.deletes.push(id);
  }
}

const plan = (): P[] => [
  { date: addDays(TODAY, 1), slot: "morning" as const, libraryId: "threshold-3x12", params: { reps: 2 }, reason: "Key session" },
  { date: addDays(TODAY, 2), slot: "morning" as const, libraryId: "z2-endurance", params: { minutes: 90 }, reason: "Endurance" },
  { date: addDays(TODAY, 5), slot: "morning" as const, libraryId: "long-ride", params: { minutes: 210 }, reason: "Long ride" },
  { date: addDays(TODAY, 9), slot: "morning" as const, libraryId: "z2-endurance", params: { minutes: 60 }, reason: "Draft day" },
];

describe("commitPlanChange", () => {
  it("an automatic re-plan keeps a rest day today as rest; the rider can still add one", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "first", approvedBy: "planner" });
    const withToday: P[] = [{ date: TODAY, slot: "morning", libraryId: "z2-endurance", params: { minutes: 60 }, reason: "Added" }, ...plan()];
    await commitPlanChange(store, w, { plan: withToday, from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "auto", approvedBy: "auto_rule" });
    expect((await store.sessionsBetween(TODAY, TODAY)).filter((s) => s.status === "planned")).toHaveLength(0);
    await commitPlanChange(store, w, { plan: withToday, from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "mine", approvedBy: "rider" });
    expect((await store.sessionsBetween(TODAY, TODAY)).filter((s) => s.status === "planned")).toHaveLength(1);
  });
  it("an indoor day goes to Intervals.icu as a virtual ride, and back as a road ride when moved outdoors", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    const day = plan()[0]!.date;
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: { ...ctx(), indoorDays: [day] }, reason: "indoors", approvedBy: "planner" });
    const sent = w.upserts[0]!.find((e) => e.external_id === externalId(plan()[0]!))!;
    expect(sent.type).toBe("VirtualRide");
    expect(sent.description).toContain("Indoors on the trainer");
    expect(w.upserts[0]!.filter((e) => e.type === "Ride")).toHaveLength(2);
    // Same workout, back outdoors: re-sent as a road ride, even on an automatic re-plan.
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "outdoors", approvedBy: "planner" });
    expect(w.upserts[1]!.map((e) => [e.external_id, e.type])).toEqual([[externalId(plan()[0]!), "Ride"]]);
  });

  it("writes only committed days (today to today+6), with compiled workout text", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    const r = await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "test", approvedBy: "planner" });
    expect(r.ok).toBe(true);
    expect(w.upserts).toHaveLength(1);
    expect(w.upserts[0]!.map((e) => e.external_id)).toEqual([externalId(plan()[0]!), externalId(plan()[1]!), externalId(plan()[2]!)]);
    expect(w.upserts[0]![0]!.description).toContain("2x\n- Press lap 12m");
    const stored = await store.sessionsBetween(TODAY, addDays(TODAY, 13));
    expect(stored.find((s) => s.date === addDays(TODAY, 9))!.horizonState).toBe("draft");
    expect((await store.changes())).toHaveLength(1);
  });

  it("writes nothing when the plan fails validation", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    const bad: P[] = [...plan(), { date: addDays(TODAY, 2), slot: "evening" as const, libraryId: "vo2-5x4", params: {}, reason: "x" }];
    const r = await commitPlanChange(store, w, { plan: bad, from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "test", approvedBy: "rider" });
    expect(r.ok).toBe(false);
    expect(w.upserts).toHaveLength(0);
    expect(await store.changes()).toHaveLength(0);
  });

  it("never deletes a committed workout: a dropped day becomes an optional easy spin", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "first", approvedBy: "planner" });
    const without = plan().filter((s) => s.date !== addDays(TODAY, 2));
    const r = await commitPlanChange(store, w, { plan: without, from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "drop Wed", approvedBy: "rider" });
    expect(r.ok).toBe(true);
    expect(w.deletes).toEqual([]);
    const overwrite = w.upserts[1]!;
    expect(overwrite).toHaveLength(1);
    expect(overwrite[0]!.external_id).toBe(externalId(plan()[1]!));
    expect(overwrite[0]!.name).toBe("Rest day (optional easy spin)");
  });

  it("only re-writes days that changed", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "first", approvedBy: "planner" });
    const r = await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "same", approvedBy: "planner" });
    expect(r.ok && r.written).toBe(0);
  });

  it("refuses an accepted proposal if the plan moved on since it was made", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "first", approvedBy: "planner" });
    const r = await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "chat", approvedBy: "rider", expectedBefore: [] });
    expect(r).toMatchObject({ ok: false, reason: "stale" });
  });
});

describe("IntervalsClient", () => {
  it("retries 429 and 5xx, then succeeds", async () => {
    let calls = 0;
    const f = (async () => {
      calls++;
      return calls < 3 ? new Response("busy", { status: calls === 1 ? 429 : 503 }) : new Response("[]", { status: 200 });
    }) as typeof fetch;
    const c = new IntervalsClient({ fetch: f, minGapMs: 0, sleep: async () => undefined });
    expect(await c.events("2026-11-30", "2026-12-01")).toEqual([]);
    expect(calls).toBe(3);
  });

  it("does not retry a 401", async () => {
    const f = (async () => new Response("no", { status: 401 })) as typeof fetch;
    const c = new IntervalsClient({ fetch: f, minGapMs: 0, sleep: async () => undefined });
    await expect(c.athlete()).rejects.toBeInstanceOf(IntervalsError);
  });

  it("sends basic auth with username API_KEY when given a key", async () => {
    let auth = "";
    const f = (async (_u: string, init: RequestInit) => {
      auth = (init.headers as Record<string, string>).Authorization ?? "";
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await new IntervalsClient({ fetch: f, apiKey: "abc", minGapMs: 0 }).athlete();
    expect(atob(auth.replace("Basic ", ""))).toBe("API_KEY:abc");
  });
});

describe("jobs", () => {
  function deps(store: MemoryStore, acts: { id: string; start_date_local: string; type: string; moving_time?: number; elapsed_time?: number; icu_rpe?: number }[], watts: number[]): Deps {
    const intervals = {
      activities: async () => acts,
      streams: async () => ({ watts, heartrate: [] }),
    } as unknown as IntervalsClient;
    return {
      store,
      intervals,
      writer: new FakeWriter(),
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }),
      today: () => TODAY,
      now: () => 0,
    };
  }

  it("poll queues one analysis per new ride and ignores repeats", async () => {
    const store = new MemoryStore();
    const d = deps(store, [{ id: "i1", start_date_local: "2026-11-29T09:00:00", type: "Ride" }, { id: "w1", start_date_local: "2026-11-29T18:00:00", type: "WeightTraining" }], []);
    await handlers["poll-activities"]!({ id: 0, kind: "poll-activities", payload: {}, status: "running", attempts: 1, runAfter: 0 }, d);
    await handlers["poll-activities"]!({ id: 0, kind: "poll-activities", payload: {}, status: "running", attempts: 1, runAfter: 0 }, d);
    expect((await store.jobs()).filter((j) => j.kind === "analyse")).toHaveLength(1);
  });

  it("poll keeps gym sessions and runs (not analysed), with the RPE from Intervals.icu", async () => {
    const store = new MemoryStore();
    const acts = [
      { id: "w1", start_date_local: "2026-11-29T18:00:00", type: "WeightTraining", elapsed_time: 3600, icu_rpe: 7 },
      { id: "r1", start_date_local: "2026-11-29T07:00:00", type: "Run", moving_time: 2400 },
    ];
    const d = deps(store, acts, []);
    const job = (kind: string) => ({ id: 0, kind, payload: {}, status: "running" as const, attempts: 1, runAfter: 0 });
    await handlers["poll-activities"]!(job("poll-activities"), d);
    const cross = await store.crossTraining("2026-11-01");
    expect(cross.map((c) => [c.intervalsId, c.sport, c.minutes, c.rpe])).toEqual([["w1", "WeightTraining", 60, 7], ["r1", "Run", 40, null]]);
    expect((await store.jobs()).filter((j) => j.kind === "analyse")).toHaveLength(0);
  });

  it("one evening reminder to rate today's ride or gym session", async () => {
    const store = new MemoryStore();
    const sent: string[] = [];
    const evening = Date.parse(`${TODAY}T20:30:00Z`);
    const job = (kind: string) => ({ id: 0, kind, payload: {}, status: "running" as const, attempts: 1, runAfter: 0 });
    const d = { ...deps(store, [{ id: "w2", start_date_local: `${TODAY}T07:00:00`, type: "WeightTraining", moving_time: 3000 }], []), now: () => evening, notify: { send: async (n: { title: string }) => { sent.push(n.title); } } } as unknown as Deps;
    await handlers["poll-activities"]!(job("poll-activities"), d);
    await handlers["poll-activities"]!(job("poll-activities"), d);
    expect(sent).toEqual(["How hard did it feel?"]);
  });

  it("analyse stores facts against the planned session and queues a debrief", async () => {
    const store = new MemoryStore();
    const d = deps(store, [], new Array(3600).fill(240));
    await commitPlanChange(store, d.writer, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "x", approvedBy: "planner" });
    const date = addDays(TODAY, 2);
    await store.enqueue("analyse", { activityId: "i9", date });
    await runOne(d);
    const a = await store.analysis("i9");
    expect(a?.plannedExternalId).toBe(externalId({ date, slot: "morning" }));
    expect(a?.facts.avgW).toBe(240);
    expect((await store.jobs()).some((j) => j.kind === "debrief")).toBe(true);
  });

  it("failed jobs retry with backoff, then fail", async () => {
    const store = new MemoryStore();
    const d = deps(store, [], []);
    await store.enqueue("boom");
    const hs = { boom: async () => { throw new Error("nope"); } };
    let now = 0;
    d.now = () => now;
    for (let i = 0; i < 3; i++) {
      await runOne(d, hs);
      now += 60 * 60_000;
    }
    const j = (await store.jobs())[0]!;
    expect(j.status).toBe("failed");
    expect(j.lastError).toBe("nope");
  });

  it("nightly plan-horizon commits a valid 14-day plan", async () => {
    const store = new MemoryStore();
    const d = deps(store, [], []);
    await store.enqueue("plan-horizon");
    await runOne(d);
    expect((await store.jobs())[0]!.status).toBe("done");
    expect((await store.sessionsBetween(TODAY, addDays(TODAY, 13))).length).toBeGreaterThan(6);
  });
});

describe("FTP suggestions", () => {
  function depsWith(store: MemoryStore, watts: number[]): Deps {
    return {
      store,
      intervals: { activities: async () => [], streams: async () => ({ watts, heartrate: [] }) } as unknown as IntervalsClient,
      writer: new FakeWriter(),
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }),
      today: () => TODAY,
      now: () => 0,
    };
  }
  const testRide = (w20: number) => [...new Array(1200).fill(180), ...new Array(1200).fill(w20), ...new Array(600).fill(150)];

  it("a planned FTP test proposes 95% of the 20-minute best, even when it's lower", async () => {
    const store = new MemoryStore();
    const date = addDays(TODAY, 1);
    await store.replaceSessions(date, date, [{ date, slot: "morning", libraryId: "ftp-test-20", params: {}, reason: "", externalId: `coach-${date}-morning`, horizonState: "committed", isKey: true, status: "planned" }]);
    await store.enqueue("analyse", { activityId: "t1", date });
    await runOne(depsWith(store, testRide(390)));
    expect(store.ftpSuggestions).toEqual([expect.objectContaining({ ftp: 371, previous: 390, source: "test" })]);
  });

  it("an ordinary ride only proposes an increase of 2% or more", async () => {
    const store = new MemoryStore();
    await store.enqueue("analyse", { activityId: "r1", date: TODAY });
    await runOne(depsWith(store, testRide(400)));
    expect(store.ftpSuggestions).toEqual([]);
    await store.enqueue("analyse", { activityId: "r2", date: TODAY });
    const d2 = depsWith(store, testRide(430));
    while (await runOne(d2));
    expect(store.ftpSuggestions).toEqual([expect.objectContaining({ ftp: 409, source: "effort" })]);
  });
});

describe("edge cases from the code review", () => {
  const job = (kind: string, payload: Record<string, unknown> = {}) => ({ id: 0, kind, payload, status: "running" as const, attempts: 1, runAfter: 0 });

  it("a session moved to another slot on the same day overwrites its Bolt event instead of adding one", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "x", approvedBy: "planner" });
    const moved = plan().map((p, i) => (i === 1 ? { ...p, slot: "evening" as const } : p));
    await commitPlanChange(store, w, { plan: moved, from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "y", approvedBy: "planner" });
    const day = await store.sessionsBetween(addDays(TODAY, 2), addDays(TODAY, 2));
    expect(day).toHaveLength(1); // no leftover "optional spin" next to the moved ride
    expect(day[0]!.slot).toBe("evening");
    expect(day[0]!.externalId).toBe(externalId({ date: addDays(TODAY, 2), slot: "morning" }));
  });

  it("the poll always looks back 14 days, so a ride that syncs late is still picked up", async () => {
    const store = new MemoryStore();
    const asked: [string, string][] = [];
    const late = [{ id: "late", start_date_local: `${addDays(TODAY, -5)}T09:00:00`, type: "Ride" }];
    const d: Deps = {
      store,
      intervals: { activities: async (a: string, b: string) => (asked.push([a, b]), late) } as unknown as IntervalsClient,
      writer: new FakeWriter(),
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }),
      today: () => TODAY,
      now: () => 0,
    };
    await handlers["poll-activities"]!(job("poll-activities"), d);
    expect(asked[0]).toEqual([addDays(TODAY, -14), TODAY]);
    expect((await store.jobs()).filter((j) => j.kind === "analyse")).toHaveLength(1);
  });

  it("old backfilled rides don't raise FTP cards or notifications", async () => {
    const store = new MemoryStore();
    const sent: string[] = [];
    const d: Deps = {
      store,
      intervals: { streams: async () => ({ watts: [...new Array(1200).fill(180), ...new Array(1200).fill(460)], heartrate: [] }) } as unknown as IntervalsClient,
      writer: new FakeWriter(),
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }),
      today: () => TODAY,
      now: () => 0,
      notify: { send: async (n) => void sent.push(n.title) },
    };
    await handlers.analyse!(job("analyse", { activityId: "old", date: addDays(TODAY, -10) }), d);
    expect(store.ftpSuggestions).toEqual([]);
    await handlers.debrief!(job("debrief", { activityId: "old", date: addDays(TODAY, -10) }), d);
    expect(sent).toEqual([]);
    await handlers.analyse!(job("analyse", { activityId: "new", date: TODAY }), d);
    expect(store.ftpSuggestions).toHaveLength(1);
    expect(sent).toEqual(["Your FTP looks higher"]);
  });

  it("the nightly fill doesn't re-plan rest days at the end of the horizon", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    const d: Deps = { store, intervals: {} as IntervalsClient, writer: w, rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }), today: () => TODAY, now: () => 0 };
    await handlers["plan-horizon"]!(job("plan-horizon"), d);
    const changes = (await store.changes()).length;
    await handlers["plan-horizon"]!(job("plan-horizon"), d); // same day again: nothing new to design
    expect((await store.changes()).length).toBe(changes);
    expect(await store.getCursor("horizon_end")).toBe(addDays(TODAY, 13));
  });
});

describe("workout notes on the Bolt", () => {
  it("lead with what the session is, how hard, and how to ride it, then the steps", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "Key session", approvedBy: "planner", ftp: 390 });
    const d = w.upserts[0]![0]!.description!;
    expect(d).toMatch(/^What: 2 × 12 min at 382–398 W \(Z4 threshold\), 5 min easy between\. 64 min, TSS 62\.\n/);
    expect(d).toContain("How hard: Hard but controlled, RPE 7");
    expect(d).toContain("How to ride it:");
    expect(d.indexOf("How to ride it")).toBeLessThan(d.indexOf("2x\n- Press lap 12m"));
  });

  it("refresh re-sends unchanged committed days", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    const input = { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "x", approvedBy: "planner" as const, ftp: 390 };
    await commitPlanChange(store, w, input);
    await commitPlanChange(store, w, input);
    expect(w.upserts).toHaveLength(1);
    await commitPlanChange(store, w, { ...input, forceWrite: true });
    expect(w.upserts[1]).toHaveLength(3);
  });
});

describe("regression: 28 Nov, today's ride replaced by a 30-minute spin", () => {
  it("an automatic re-plan never changes today's workout", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    const today: P = { date: TODAY, slot: "morning", libraryId: "z2-endurance", params: { minutes: 60 }, reason: RIDER_SWAP_REASON };
    await commitPlanChange(store, w, { plan: [today, ...plan()], from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "swap", approvedBy: "rider" });
    // A planner run that leaves today empty (e.g. a standard-week fallback picking it as rest).
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "nightly", approvedBy: "planner" });
    const t = await store.sessionsBetween(TODAY, TODAY);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ libraryId: "z2-endurance", params: { minutes: 60 }, status: "planned" });
    // The rider can still change it.
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "rest", approvedBy: "rider" });
    expect((await store.sessionsBetween(TODAY, TODAY))[0]!.status).toBe("swapped");
  });

  it("estimated (unsynced) riding doesn't trigger the rest-day rule", () => {
    const sat = addDays(TODAY, 5); // plan from Saturday, Mon-Fri only estimated
    const history = range(TODAY, 5).map((d) => ({ date: d, minutes: 110, tss: 80, hadKey: false, estimated: true }));
    const c = { ...ctx(sat), history };
    const p: P[] = [{ date: sat, slot: "morning", libraryId: "z2-endurance", params: { minutes: 150 }, reason: "" }, { date: addDays(sat, 1), slot: "morning", libraryId: "z2-endurance", params: { minutes: 120 }, reason: "" }];
    expect(validate(p, c).findings.filter((f) => f.rule === 5)).toEqual([]);
    const recorded = { ...c, history: history.map((h) => ({ ...h, estimated: false })) };
    expect(validate(p, recorded).findings.filter((f) => f.rule === 5 && f.severity === "fail")).toHaveLength(1);
  });
});

describe("several rides in a day", () => {
  const job = (kind: string, payload: Record<string, unknown> = {}) => ({ id: 0, kind, payload, status: "running" as const, attempts: 1, runAfter: 0 });
  const easy = (min: number) => new Array(min * 60).fill(220);
  function deps(store: MemoryStore, streams: Record<string, number[]>, sent: string[] = []): Deps {
    return {
      store,
      intervals: { streams: async (id: string) => ({ watts: streams[id]!, heartrate: [] }) } as unknown as IntervalsClient,
      writer: new FakeWriter(),
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }),
      today: () => TODAY,
      now: () => 0,
      notify: { send: async (n) => void sent.push(n.title) },
    };
  }
  const save = (store: MemoryStore, id: string, minutes: number, start: string, isCommute = false) =>
    store.saveActivity({ intervalsId: id, date: TODAY, minutes, tss: null, isCommute, hasPower: true, startLocal: `${TODAY}T${start}` });

  it("a split upload is scored as one session, linked to the ride with the work", async () => {
    const store = new MemoryStore();
    await store.replaceSessions(TODAY, TODAY, [{ date: TODAY, slot: "morning", libraryId: "threshold-4x8", params: { reps: 4 }, reason: "", externalId: `coach-${TODAY}-morning`, horizonState: "committed", isKey: true, status: "planned" }]);
    // Head unit stopped after two reps; the rider restarted and did the other two.
    const reps = (n: number) => Array.from({ length: n }, () => [...new Array(480).fill(392), ...new Array(240).fill(200)]).flat();
    const a = [...easy(20), ...reps(2)];
    const b = [...reps(2), ...easy(15)];
    await save(store, "a", 44, "08:00:00");
    await save(store, "b", 39, "08:50:00");
    const d = deps(store, { a, b });
    await handlers.analyse!(job("analyse", { activityId: "a", date: TODAY }), d);
    await handlers.analyse!(job("analyse", { activityId: "b", date: TODAY }), d);
    const fa = (await store.analysis("a"))!;
    const fb = (await store.analysis("b"))!;
    const primary = fa.plannedExternalId ? fa : fb;
    expect(primary.facts.reps).toHaveLength(4); // all four reps found across the two files
    expect(primary.facts.executionScore).toBeGreaterThanOrEqual(80);
    expect(primary.facts.combinedFrom).toEqual(["a", "b"]);
    expect([fa.plannedExternalId, fb.plannedExternalId].filter(Boolean)).toHaveLength(1);
    // The nightly check sees one good score, not two failed halves.
    const scores = (await store.ridesOn(TODAY)).map((r) => r.executionScore).filter((x) => x !== undefined);
    expect(Math.max(...(scores as number[]))).toBeGreaterThanOrEqual(80);
  });

  it("a morning commute plus the evening intervals: the commute is an extra ride", async () => {
    const store = new MemoryStore();
    await store.replaceSessions(TODAY, TODAY, [{ date: TODAY, slot: "evening", libraryId: "threshold-4x8", params: { reps: 4 }, reason: "", externalId: `coach-${TODAY}-evening`, horizonState: "committed", isKey: true, status: "planned" }]);
    const reps = Array.from({ length: 4 }, () => [...new Array(480).fill(392), ...new Array(240).fill(200)]).flat();
    await save(store, "commute", 30, "07:30:00");
    await save(store, "pm", 80, "17:45:00");
    const sent: string[] = [];
    const d = deps(store, { commute: easy(30), pm: [...easy(20), ...reps, ...easy(12)] }, sent);
    await handlers.analyse!(job("analyse", { activityId: "commute", date: TODAY }), d);
    await handlers.analyse!(job("analyse", { activityId: "pm", date: TODAY }), d);
    expect((await store.analysis("pm"))!.plannedExternalId).toBe(`coach-${TODAY}-evening`);
    const c = (await store.analysis("commute"))!;
    expect(c.plannedExternalId).toBeNull();
    expect(c.facts.extraTo).toBe("pm");
    expect(c.facts.executionScore).toBeUndefined(); // never scored against the intervals
    // Debriefs: the extra ride's is quiet; one notification for the day.
    while (await runOne(d));
    expect(sent.filter((t) => t === "Debrief ready")).toHaveLength(1);
  });

  it("rides marked as commutes in Intervals.icu are always extras", async () => {
    const store = new MemoryStore();
    await store.replaceSessions(TODAY, TODAY, [{ date: TODAY, slot: "morning", libraryId: "z2-endurance", params: { minutes: 90 }, reason: "", externalId: `coach-${TODAY}-morning`, horizonState: "committed", isKey: false, status: "planned" }]);
    await save(store, "c1", 30, "07:30:00", true);
    const d = deps(store, { c1: easy(30) });
    await handlers.analyse!(job("analyse", { activityId: "c1", date: TODAY }), d);
    expect((await store.analysis("c1"))!.plannedExternalId).toBeNull();
  });
});

describe("rides marked done in the app", () => {
  const job = (kind: string, payload: Record<string, unknown> = {}) => ({ id: 0, kind, payload, status: "running" as const, attempts: 1, runAfter: 0 });
  it("alerts once when a marked ride hasn't synced after 24 hours", async () => {
    const store = new MemoryStore();
    const sent: string[] = [];
    const y = addDays(TODAY, -1);
    store.marks.push({ date: y, rpe: 4, markedAt: `${y}T10:00:00Z`, alerted: false });
    const d: Deps = { store, intervals: { activities: async () => [] } as unknown as IntervalsClient, writer: new FakeWriter(), rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }), today: () => TODAY, now: () => Date.parse(`${TODAY}T12:00:00Z`), notify: { send: async (n) => void sent.push(n.title) } };
    await handlers["poll-activities"]!(job("poll-activities"), d);
    await handlers["poll-activities"]!(job("poll-activities"), d);
    expect(sent).toEqual(["Ride hasn't synced"]);
    // Not yet 24 hours: no alert.
    store.marks.push({ date: TODAY, rpe: 4, markedAt: `${TODAY}T10:00:00Z`, alerted: false });
    await handlers["poll-activities"]!(job("poll-activities"), d);
    expect(sent).toHaveLength(1);
  });

  it("a key session marked done but not yet synced isn't treated as missed", async () => {
    const store = new MemoryStore();
    const y = addDays(TODAY, -1);
    await store.replaceSessions(y, y, [{ date: y, slot: "morning", libraryId: "threshold-3x12", params: { reps: 2 }, reason: "", externalId: `coach-${y}-morning`, horizonState: "committed", isKey: true, status: "planned" }]);
    store.marks.push({ date: y, rpe: 7, markedAt: `${y}T10:00:00Z`, alerted: false });
    const d: Deps = { store, intervals: {} as IntervalsClient, writer: new FakeWriter(), rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }), today: () => TODAY, now: () => 0 };
    await handlers["plan-horizon"]!(job("plan-horizon"), d);
    expect((await store.changes()).at(-1)!.rule).toBeUndefined(); // no "missed key session" re-plan
  });
});

describe("nightly Bolt audit", () => {
  const job = (kind: string, payload: Record<string, unknown> = {}) => ({ id: 0, kind, payload, status: "running" as const, attempts: 1, runAfter: 0 });
  async function setup() {
    const store = new MemoryStore();
    const w = new FakeWriter();
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "x", approvedBy: "planner", ftp: 390 });
    return { store, events: w.upserts.flat() as AuditEvent[] };
  }
  it("passes when Intervals.icu holds exactly the plan", async () => {
    const { store, events } = await setup();
    expect(auditBolt(await store.sessionsBetween(TODAY, addDays(TODAY, 6)), events, TODAY, addDays(TODAY, 6))).toEqual([]);
  });
  it("catches the 28 Nov failure: a 30-minute spin where the plan says 2 h 30", async () => {
    const { store, events } = await setup();
    const bad = events.map((e, i) => (i === 0 ? { ...e, name: "Recovery spin", moving_time: 1800, description: "- 30m 45-55%" } : e));
    const issues = auditBolt(await store.sessionsBetween(TODAY, addDays(TODAY, 6)), bad, TODAY, addDays(TODAY, 6));
    expect(issues.length).toBeGreaterThanOrEqual(3);
    expect(issues.join(" ")).toMatch(/named "Recovery spin"/);
  });
  it("expects the name a resting day is sent with, so time off never looks like a fault", async () => {
    const { store, events } = await setup();
    const w = new FakeWriter();
    await commitPlanChange(store, w, { plan: [], from: TODAY, to: addDays(TODAY, 13), ctx: { ...ctx(), healthFlags: [{ kind: "ill", startedAt: TODAY }] }, reason: "x", approvedBy: "planner", ftp: 390 });
    const sent = new Map(events.map((e) => [e.external_id, e]));
    for (const e of w.upserts.flat() as AuditEvent[]) sent.set(e.external_id, e);
    expect([...sent.values()].some((e) => e.name === "Rest: nothing to ride")).toBe(true);
    expect(auditBolt(await store.sessionsBetween(TODAY, addDays(TODAY, 6)), [...sent.values()], TODAY, addDays(TODAY, 6))).toEqual([]);
  });
  it("catches leftover and duplicate workouts", async () => {
    const { store, events } = await setup();
    const extra = [...events, { ...events[0]!, id: 999, external_id: `coach-${addDays(TODAY, 1)}-evening` }];
    const issues = auditBolt(await store.sessionsBetween(TODAY, addDays(TODAY, 6)), extra, TODAY, addDays(TODAY, 6));
    expect(issues.join(" ")).toMatch(/unexpected workout/);
    expect(issues.join(" ")).toMatch(/two coach workouts/);
  });
  it("re-sends once on a mismatch, then alerts if it's still wrong", async () => {
    const { store, events } = await setup();
    const sent: string[] = [];
    const bad = events.map((e, i) => (i === 0 ? { ...e, moving_time: 1800 } : e));
    const d: Deps = { store, intervals: { events: async () => bad } as unknown as IntervalsClient, writer: new FakeWriter(), rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }), today: () => TODAY, now: () => 0, notify: { send: async (n) => void sent.push(n.title) } };
    await handlers.audit!(job("audit"), d);
    expect((await store.jobs()).map((j) => j.kind)).toEqual(expect.arrayContaining(["refresh-bolt", "audit"]));
    expect(sent).toEqual([]);
    await expect(handlers.audit!(job("audit", { second: true }), d)).rejects.toThrow(/Bolt audit/);
    expect(sent).toEqual(["Bolt check failed"]);
  });
  it("a planning job that fails for good sends an alert", async () => {
    const store = new MemoryStore();
    const sent: string[] = [];
    const d: Deps = { store, intervals: {} as IntervalsClient, writer: new FakeWriter(), rider: async () => { throw new Error("database down"); }, today: () => TODAY, now: () => 0, notify: { send: async (n) => void sent.push(n.title) } };
    await store.enqueue("plan-horizon");
    let now = 0;
    d.now = () => now;
    for (let i = 0; i < 3; i++) {
      await runOne(d);
      now += 60 * 60_000;
    }
    expect(sent).toEqual(["Planning didn't run"]);
  });
});

describe("progression levels in the jobs", () => {
  const job = (kind: string, payload: Record<string, unknown> = {}) => ({ id: 0, kind, payload, status: "running" as const, attempts: 1, runAfter: 0 });
  const reps = (n: number, w: number) => Array.from({ length: n }, () => [...new Array(480).fill(w), ...new Array(240).fill(200)]).flat();
  function deps(store: MemoryStore, streams: Record<string, number[]>): Deps {
    return { store, intervals: { streams: async (id: string) => ({ watts: streams[id]!, heartrate: [] }) } as unknown as IntervalsClient, writer: new FakeWriter(), rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }), today: () => TODAY, now: () => 0 };
  }
  async function keyDay(store: MemoryStore) {
    await store.replaceSessions(TODAY, TODAY, [{ date: TODAY, slot: "morning", libraryId: "threshold-4x8", params: { reps: 4 }, reason: "", externalId: `coach-${TODAY}-morning`, horizonState: "committed", isKey: true, status: "planned" }]);
  }

  it("a clean key session moves the level up; re-analysing the day doesn't count it twice", async () => {
    const store = new MemoryStore();
    await keyDay(store);
    store.levelState.threshold = 6;
    await store.saveActivity({ intervalsId: "r1", date: TODAY, minutes: 70, tss: null, isCommute: false, hasPower: true, startLocal: `${TODAY}T08:00:00` });
    const d = deps(store, { r1: [...new Array(1200).fill(220), ...reps(4, 392), ...new Array(600).fill(200)] });
    await handlers.analyse!(job("analyse", { activityId: "r1", date: TODAY }), d);
    const after1 = (await store.levels()).threshold;
    expect(after1).toBeGreaterThan(6);
    await handlers.analyse!(job("analyse", { activityId: "r1", date: TODAY }), d);
    expect((await store.levels()).threshold).toBe(after1);
    expect(store.levelLog).toHaveLength(1);
    // The difficulty predicted from the level before the session is logged with it.
    expect(store.levelLog[0]!.predicted).toBeDefined();
    expect(store.levelLog[0]!.successPct).toBeGreaterThan(0);
  });

  it("an RPE logged after the ride synced re-scores the level on the next poll, once, keeping later changes", async () => {
    const store = new MemoryStore();
    await keyDay(store);
    store.levelState.threshold = 6;
    await store.saveActivity({ intervalsId: "r1", date: TODAY, minutes: 70, tss: null, isCommute: false, hasPower: true, startLocal: `${TODAY}T08:00:00` });
    const d = { ...deps(store, { r1: [...new Array(1200).fill(220), ...reps(4, 392), ...new Array(600).fill(200)] }), intervals: { activities: async () => [], streams: async () => ({ watts: [...new Array(1200).fill(220), ...reps(4, 392), ...new Array(600).fill(200)], heartrate: [] }) } as unknown as IntervalsClient };
    await handlers.analyse!(job("analyse", { activityId: "r1", date: TODAY }), d);
    const up = (await store.levels()).threshold;
    expect(up).toBeGreaterThan(6);
    store.levelState.vo2 = 7; // another system's later change is untouched
    store.rpes.set("r1", 10); // far too hard: no progress, level drops
    await handlers["poll-activities"]!(job("poll-activities"), d);
    const down = (await store.levels()).threshold;
    expect(down).toBeLessThan(6);
    expect(store.levelLog[0]!.rpe).toBe(10);
    expect((await store.levels()).vo2).toBe(7);
    const jobs = await store.jobs();
    expect(jobs.some((j) => j.kind === "redose" && (j.payload as { systems?: string[] }).systems?.includes("threshold"))).toBe(true);
    expect(jobs.some((j) => j.kind === "debrief" && (j.payload as { quiet?: boolean }).quiet)).toBe(true);
    await handlers["poll-activities"]!(job("poll-activities"), d); // nothing new: unchanged
    expect((await store.levels()).threshold).toBe(down);
  });

  it("a failed key session moves it down", async () => {
    const store = new MemoryStore();
    await keyDay(store);
    store.levelState.threshold = 6;
    await store.saveActivity({ intervalsId: "r2", date: TODAY, minutes: 70, tss: null, isCommute: false, hasPower: true, startLocal: `${TODAY}T08:00:00` });
    await handlers.analyse!(job("analyse", { activityId: "r2", date: TODAY }), deps(store, { r2: [...new Array(1200).fill(220), ...reps(4, 300), ...new Array(600).fill(200)] }));
    expect((await store.levels()).threshold).toBeLessThan(6);
  });

  it("the plan's key-session doses follow the rider's level", () => {
    const low = planHorizon({ today: TODAY, goal: "ftp", skeleton: sk, ctx: ctx(), levels: { ...DEFAULT_LEVELS, threshold: 3, vo2: 3 } });
    const high = planHorizon({ today: TODAY, goal: "ftp", skeleton: sk, ctx: ctx(), levels: { ...DEFAULT_LEVELS, threshold: 8, vo2: 8 } });
    const keyLevel = (p: typeof low) => p.days.flatMap((x) => x.sessions).filter((x) => LIBRARY_BY_ID[x.libraryId]!.isKey).map((x) => sessionLevel(x.libraryId, x.params)!.level);
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(avg(keyLevel(high))).toBeGreaterThan(avg(keyLevel(low)) + 1.5);
    expect(low.result.ok).toBe(true);
    expect(high.result.ok).toBe(true);
  });
});

describe("automatic progressive overload", () => {
  const job = (kind: string, payload: Record<string, unknown> = {}) => ({ id: 0, kind, payload, status: "running" as const, attempts: 1, runAfter: 0 });
  const sess = (date: string, libraryId: string, params: Record<string, number>, reason = ""): StoredSession => ({ date, slot: "morning", libraryId, params, reason, externalId: `coach-${date}-morning`, horizonState: "committed", isKey: Boolean(LIBRARY_BY_ID[libraryId]!.isKey), status: "planned" });
  it("re-sizes coming key sessions to the level, but not today or days the rider set", async () => {
    const store = new MemoryStore();
    const sent: string[] = [];
    store.levelState.vo2 = 6;
    const thu = addDays(TODAY, 3);
    const sat = addDays(TODAY, 5);
    await store.replaceSessions(TODAY, addDays(TODAY, 13), [
      sess(TODAY, "vo2-30-30", { sets: 2, reps: 8, on_pct: 120 }),
      sess(thu, "vo2-30-30", { sets: 2, reps: 8, on_pct: 120 }),
      sess(sat, "vo2-6x3", { reps: 5, work_pct: 110 }, RIDER_SWAP_REASON),
    ]);
    const d: Deps = { store, intervals: {} as IntervalsClient, writer: new FakeWriter(), rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }), today: () => TODAY, now: () => 0, notify: { send: async (n) => void sent.push(n.body) } };
    await handlers.redose!(job("redose"), d);
    const at = async (date: string) => (await store.sessionsBetween(date, date))[0]!;
    expect((await at(TODAY)).params).toEqual({ sets: 2, reps: 8, on_pct: 120 }); // today untouched
    expect((await at(sat)).params).toEqual({ reps: 5, work_pct: 110 }); // rider's choice untouched
    const thuLevel = sessionLevel("vo2-30-30", (await at(thu)).params)!.level;
    expect(thuLevel).toBeGreaterThan(sessionLevel("vo2-30-30", { sets: 2, reps: 8, on_pct: 120 })!.level + 1);
    expect((await store.changes()).at(-1)!.rule).toBe("progression");
    expect(sent).toHaveLength(1);
  });

  it("after 20:00 tomorrow is settled: a late level change leaves it, the evening plan's own re-check doesn't", async () => {
    const tomorrow = addDays(TODAY, 1);
    const run = async (payload: Record<string, unknown>) => {
      const store = new MemoryStore();
      store.levelState.vo2 = 6;
      await store.replaceSessions(TODAY, addDays(TODAY, 13), [sess(tomorrow, "vo2-30-30", { sets: 2, reps: 8, on_pct: 120 })]);
      const at2030 = Date.parse(`${TODAY}T20:30:00Z`); // GMT in winter
      const d: Deps = { store, intervals: {} as IntervalsClient, writer: new FakeWriter(), rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }), today: () => TODAY, now: () => at2030 };
      await handlers.redose!(job("redose", payload), d);
      return (await store.sessionsBetween(tomorrow, tomorrow))[0]!.params;
    };
    expect(await run({ systems: ["vo2"] })).toEqual({ sets: 2, reps: 8, on_pct: 120 });
    expect(await run({ evening: true })).not.toEqual({ sets: 2, reps: 8, on_pct: 120 });
  });
});

describe("long-term use", () => {
  const job = (kind: string, payload: Record<string, unknown> = {}) => ({ id: 0, kind, payload, status: "running" as const, attempts: 1, runAfter: 0 });
  it("the plan never runs dry when the block ends: the next block rolls on", () => {
    const base = buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 11 });
    const end = base.at(-1)!.start;
    const today = addDays(end, 10);
    const sk = withRollingBlocks(base, "ftp", 11, addDays(today, 28));
    expect(sk.length).toBeGreaterThan(base.length);
    expect(blockOf(sk, today)).toHaveLength(15);
    expect(blockOf(sk, today)[0]!.blockNo).toBe(2);
    const T = [75, 90, 90, 90, 60, 240, 180];
    const c = { today, skeleton: sk, availability: Object.fromEntries(range("2026-11-16", 260).map((d, i) => [d, T[i % 7]!])), gymDays: [], events: [], healthFlags: [], history: [], ctl: 60, atl: 60 };
    const r = planHorizon({ today, goal: "ftp", skeleton: sk, ctx: c });
    expect(r.days.flatMap((d) => d.sessions).length).toBeGreaterThan(8);
    expect(r.result.ok).toBe(true);
  });

  it("levels ease off after a break, never on recent ones, and aren't decayed twice", async () => {
    const lv = { ...DEFAULT_LEVELS, threshold: 7, vo2: 6 };
    const after = decayLevels(lv, { threshold: "2026-11-01", vo2: "2026-11-25" }, "2026-11-29");
    expect(after.threshold).toBeLessThan(7);
    expect(after.threshold).toBeGreaterThan(6);
    expect(after.vo2).toBe(6);
    expect(decayLevels(lv, { threshold: "2025-01-01" }, "2026-11-29").threshold).toBe(4); // at most 3 levels
    const store = new MemoryStore();
    store.levelState = { ...lv };
    store.levelLog = [{ date: "2026-11-01", system: "threshold", activityId: "x", session: "threshold-4x8", sessionLevel: 7, before: 7, after: 7 }, { date: "2026-11-01", system: "vo2", activityId: "y", session: "vo2-5x4", sessionLevel: 6, before: 6, after: 6 }];
    expect((await store.levels("2026-11-29")).threshold).toBeLessThan(7);
    expect((await store.levels()).threshold).toBe(7); // stored value stays raw
  });

  it("a ride marked as a commute in Intervals.icu after syncing is re-analysed", async () => {
    const store = new MemoryStore();
    const acts = [{ id: "c9", start_date_local: `${TODAY}T07:30:00`, type: "Ride", moving_time: 1800, commute: false }];
    const d: Deps = { store, intervals: { activities: async () => acts } as unknown as IntervalsClient, writer: new FakeWriter(), rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }), today: () => TODAY, now: () => 0 };
    await handlers["poll-activities"]!(job("poll-activities"), d);
    acts[0]!.commute = true;
    await handlers["poll-activities"]!(job("poll-activities"), d);
    expect((await store.jobs()).filter((j) => j.kind === "analyse")).toHaveLength(2);
    expect(store.activities.get("c9")!.isCommute).toBe(true);
  });
});

describe("regression 28 Nov: rode the old plan, app had swapped in a ladder", () => {
  const job = (kind: string, payload: Record<string, unknown> = {}) => ({ id: 0, kind, payload, status: "running" as const, attempts: 1, runAfter: 0 });
  it("a reported ride isn't scored against the plan and its level change is undone", async () => {
    const store = new MemoryStore();
    await store.replaceSessions(TODAY, TODAY, [{ date: TODAY, slot: "morning", libraryId: "threshold-ladder", params: {}, reason: "", externalId: `coach-${TODAY}-morning`, horizonState: "committed", isKey: true, status: "planned" }]);
    store.levelState.threshold = 5.5;
    await store.saveActivity({ intervalsId: "e1", date: TODAY, minutes: 150, tss: null, isCommute: false, hasPower: true, startLocal: `${TODAY}T09:00:00` });
    const d: Deps = { store, intervals: { streams: async () => ({ watts: new Array(150 * 60).fill(240), heartrate: [] }) } as unknown as IntervalsClient, writer: new FakeWriter(), rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }), today: () => TODAY, now: () => 0 };
    // Before: the endurance ride is scored against the ladder and the level drops.
    await handlers.analyse!(job("analyse", { activityId: "e1", date: TODAY }), d);
    expect((await store.levels()).threshold).toBeLessThan(5.5);
    // The rider reports what they did: the level is restored and re-analysis doesn't touch it.
    store.marks.push({ date: TODAY, rpe: 4, markedAt: `${TODAY}T18:00:00Z`, alerted: false, kind: "easy", minutes: 150 });
    await store.undoLevels(TODAY);
    await handlers.analyse!(job("analyse", { activityId: "e1", date: TODAY }), d);
    expect((await store.levels()).threshold).toBe(5.5);
    expect((await store.analysis("e1"))!.plannedExternalId).toBeNull();
  });

  it("reported kinds map to sessions that stand for them", () => {
    expect(reportedSession("easy", 150)).toEqual({ libraryId: "z2-endurance", params: { minutes: 150 } });
    expect(reportedSession("easy", 240).libraryId).toBe("long-ride");
    expect(LIBRARY_BY_ID[reportedSession("vo2", 60).libraryId]!.isKey).toBe(true);
    for (const k of ["easy", "tempo", "threshold", "vo2", "sprints", "race"] as const) expect(() => buildSession(reportedSession(k, 90).libraryId, reportedSession(k, 90).params)).not.toThrow();
  });

  it("the Bolt check catches Wahoo upload switched off and failed uploads", () => {
    const ev = { start_date_local: `${TODAY}T00:00:00`, name: "Endurance", category: "WORKOUT" as const, external_id: `coach-${TODAY}-morning` };
    expect(auditDelivery({ wahoo_upload_workouts: true }, [ev], TODAY, TODAY)).toEqual([]);
    expect(auditDelivery({ wahoo_upload_workouts: false }, [ev], TODAY, TODAY)[0]).toMatch(/isn't set to send/);
    expect(auditDelivery({ wahoo_upload_workouts: true }, [{ ...ev, push_errors: [{ msg: "token expired" }] }], TODAY, TODAY)[0]).toMatch(/Wahoo upload failed/);
  });
});

describe("regression 29 Nov: today's workout didn't reach the Bolt", () => {
  it("today's workout starts a few minutes from now; other days at 06:00", () => {
    const now = Date.parse("2026-11-29T08:30:00Z"); // 08:30 in London (GMT)
    expect(startLocal("2026-11-29", now)).toBe("2026-11-29T08:40:00");
    expect(startLocal("2026-11-30", now)).toBe("2026-11-30T06:00:00");
    // Summer time: London is UTC+1.
    expect(startLocal("2027-07-01", Date.parse("2027-07-01T08:30:00Z"))).toBe("2027-07-01T09:40:00");
    // Late evening: "a few minutes from now" can be tomorrow; today's workout then gets 06:00 of its own date.
    expect(startLocal("2026-11-29", Date.parse("2026-11-29T23:55:00Z"))).toBe("2026-11-29T06:00:00");
  });
});

describe("background rebalance after an inline timeout", () => {
  it("skips when the inline rebalance committed after it was queued, runs otherwise", async () => {
    const store = new MemoryStore();
    const queuedAt = "2026-11-30T10:00:00.000Z";
    let ran = 0;
    const d = { store, rider: async () => { ran++; throw new Error("ran"); }, today: () => TODAY } as unknown as Deps;
    store.changeLog.push({ before: [], after: [], reason: "x", rule: "rebalance after swap", approvedBy: "auto_rule", at: "2026-11-30T10:00:30.000Z" });
    await handlers.rebalance!({ id: 1, kind: "rebalance", payload: { date: TODAY, from: null, to: null, queuedAt }, status: "running", attempts: 1, runAfter: 0 } as never, d);
    expect(ran).toBe(0);
    store.changeLog = [{ before: [], after: [], reason: "x", rule: "rebalance after swap", approvedBy: "auto_rule", at: "2026-11-30T09:59:00.000Z" }];
    await expect(handlers.rebalance!({ id: 2, kind: "rebalance", payload: { date: TODAY, from: null, to: null, queuedAt }, status: "running", attempts: 1, runAfter: 0 } as never, d)).rejects.toThrow("ran");
  });
});

describe("plan-horizon dry run", () => {
  it("plans and logs the run, but saves nothing and writes nothing to Intervals.icu", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "first", approvedBy: "planner" });
    const before = JSON.stringify(store.sessions);
    const writes = w.upserts.length;
    const d = { store, writer: w, today: () => TODAY, rider: async () => ({ ftp: 300, goal: "ftp", skeleton: sk, ctx: () => ctx() }), llm: null } as unknown as Deps;
    await handlers["plan-horizon"]!({ id: 7, kind: "plan-horizon", payload: { full: true, dry: true }, status: "running", attempts: 1, runAfter: 0 } as never, d);
    expect(JSON.stringify(store.sessions)).toBe(before);
    expect(w.upserts.length).toBe(writes);
    const log = JSON.parse((await store.getCursor("planner_log"))!);
    expect(log.at(-1)).toMatchObject({ route: "plan-horizon (dry run)", source: "rules" });
  });
});

describe("nightly fill when the days already planned have stopped passing the rules", () => {
  it("re-plans the whole horizon instead of failing", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    // A stored week with no easy day left (as if the easy day was ridden hard): every day 60 min.
    const allDays = range(TODAY, 14).map((d) => ({ date: d, slot: "morning" as const, libraryId: "z2-endurance", params: { minutes: 60 }, reason: "Endurance" }));
    await commitPlanChange(store, w, { plan: allDays, from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "seed", approvedBy: "rider", forceWrite: true });
    await store.setCursor("horizon_end", addDays(TODAY, 12));
    const d = { store, writer: w, today: () => TODAY, now: () => Date.parse(`${TODAY}T04:00:00Z`), rider: async () => ({ ftp: 300, goal: "ftp", skeleton: sk, ctx: () => ctx() }), llm: null } as unknown as Deps;
    await handlers["plan-horizon"]!({ id: 9, kind: "plan-horizon", payload: {}, status: "running", attempts: 1, runAfter: 0 } as never, d);
    const last = store.changeLog.at(-1)!;
    expect(last.rule).toBe("this week's rides changed its balance");
    expect(validate(last.after.filter((x) => x.status === "planned"), ctx()).ok).toBe(true);
  });
});

describe("rider inputs", () => {
  it("the app's check-in fills wellness and wins on its day", async () => {
    const { mergeCheckins } = await import("../src/rider");
    const merged = mergeCheckins(
      [{ date: "2026-12-09", hrv: 60, soreness: 1 }, { date: "2026-12-10", hrv: 58, soreness: 1 }],
      [{ date: "2026-12-10", sleep: 3, soreness: 3, fatigue: 2, stress: null, motivation: 2 }, { date: "2026-12-11", sleep: 1, soreness: 1, fatigue: 1, stress: 1, motivation: 1 }],
    );
    expect(merged.map((w) => w.date)).toEqual(["2026-12-09", "2026-12-10", "2026-12-11"]);
    expect(merged[1]).toMatchObject({ hrv: 58, soreness: 3, sleepQuality: 3, fatigue: 2, motivation: 2 });
  });

  it("gym rows from before kinds existed are heavy-legs strength; new rows keep their season", async () => {
    const { patternOfRow } = await import("../src/rider");
    expect(patternOfRow({ weekday: 0, date: null, type: "heavy_legs", time: "evening" })).toEqual({ weekday: 0, kind: "strength", legLoad: "heavy", time: "evening" });
    expect(patternOfRow({ weekday: 2, date: null, type: "other", kind: "run", leg_load: "moderate", time: "morning", minutes: 40, valid_from: "2027-03-01", valid_until: null })).toEqual({ weekday: 2, kind: "run", legLoad: "moderate", time: "morning", minutes: 40, from: "2027-03-01" });
  });
});

describe("fitness job", () => {
  const job = { id: 0, kind: "fitness", payload: {}, status: "running" as const, attempts: 1, runAfter: 0 };
  function fdeps(store: MemoryStore, curve42: Record<number, number | null>) {
    const intervals = { powerCurves: async () => ({ "42d": curve42, "90d": curve42 }) } as unknown as IntervalsClient;
    const sk = buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 11 });
    return { store, intervals, writer: new FakeWriter(), rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp" as const, skeleton: sk, ctx: () => ({}) as unknown as ValidationContext }), today: () => TODAY, now: () => 0 } as unknown as Deps;
  }

  it("proposes a lower FTP once when key sessions keep failing, and records the estimate", async () => {
    const store = new MemoryStore();
    for (const [i, score] of [55, 62, 90, 58].entries()) store.levelLog.push({ date: addDays(TODAY, -20 + i * 5), system: "threshold", activityId: `a${i}`, session: "threshold-4x8", sessionLevel: 5, before: 5, after: 5, score });
    const d = fdeps(store, { 1200: 360, 300: 410 });
    await handlers.fitness!(job, d);
    await handlers.fitness!(job, d);
    expect(store.ftpSuggestions).toHaveLength(1);
    expect(store.ftpSuggestions[0]).toMatchObject({ ftp: 371, previous: 390, source: "model" });
    expect(store.fitness.at(-1)).toMatchObject({ direction: "down", ftpEstimate: 342 });
  });

  it("holds when the numbers are low but sessions are going fine", async () => {
    const store = new MemoryStore();
    await handlers.fitness!(job, fdeps(store, { 1200: 360, 300: 410 }));
    expect(store.ftpSuggestions).toHaveLength(0);
    expect(store.fitness.at(-1)?.direction).toBe("hold");
  });
});

describe("projections", () => {
  const job = { id: 0, kind: "fitness", payload: {}, status: "running" as const, attempts: 1, runAfter: 0 };
  function pdeps(store: MemoryStore, today: string, ftp = 370) {
    const intervals = { powerCurves: async () => ({ "42d": { 1200: 300 }, "90d": {} }) } as unknown as IntervalsClient;
    const sk = buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 11 });
    return { store, intervals, writer: new FakeWriter(), rider: async () => ({ ftp, maxHr: 179, goal: "ftp" as const, skeleton: sk, ctx: () => ({}) as unknown as ValidationContext }), today: () => today, now: () => 0 } as unknown as Deps;
  }

  it("logs the block projection once a week and resolves it after its date", async () => {
    const store = new MemoryStore();
    store.blockId = 7;
    await handlers.fitness!(job, pdeps(store, "2026-12-10"));
    await handlers.fitness!(job, pdeps(store, "2026-12-12"));
    expect(store.projectionLog).toHaveLength(1);
    const p = store.projectionLog[0]!;
    expect(p).toMatchObject({ blockId: 7, madeOn: "2026-12-10", start: 370 });
    expect(p.low).toBeGreaterThan(370);
    await handlers.fitness!(job, pdeps(store, "2026-12-17"));
    expect(store.projectionLog).toHaveLength(2);
    // Scored against the FTP in effect on the target date (370), not one accepted afterwards.
    await handlers.fitness!(job, pdeps(store, addDays(p.targetDate, 1), 381));
    expect(store.projectionLog.filter((x) => x.actual === 370)).toHaveLength(2);
  });

  it("no projection without an active block", async () => {
    const store = new MemoryStore();
    await handlers.fitness!(job, pdeps(store, "2026-12-10"));
    expect(store.projectionLog).toHaveLength(0);
  });
});

describe("untracked riding", () => {
  it("sets a starting fitness that then moves with what was really ridden", async () => {
    const { untrackedFloor } = await import("../src/rider");
    const start = untrackedFloor(14, undefined, TODAY, () => 0);
    expect(start.ctl).toBe(90);
    const off = untrackedFloor(14, addDays(TODAY, -21), TODAY, () => 0);
    expect(off.ctl).toBeLessThan(60);
    expect(off.atl).toBeLessThan(10);
    expect(untrackedFloor(14, addDays(TODAY, -21), TODAY, () => 90).ctl).toBeCloseTo(90, 0);
    expect(untrackedFloor(14, addDays(TODAY, -50), TODAY, () => 0)).toEqual({ ctl: 0, atl: 0 });
  });
});

describe("weekly review job", () => {
  it("saves the review without any AI call", async () => {
    const store = new MemoryStore();
    const d = { store, today: () => addDays(TODAY, 6), rider: async () => ({ ftp: 300, goal: "ftp", skeleton: sk, ctx: () => ctx() }) } as unknown as Deps;
    await handlers["weekly-review"]!({ id: 1, kind: "weekly-review", payload: {}, status: "running", attempts: 1, runAfter: 0 } as never, d);
    expect(JSON.parse((await store.getCursor("weekly_review"))!)).toMatchObject({ weekStart: TODAY, weekEnd: addDays(TODAY, 6) });
    expect(store.usage).toHaveLength(0);
  });
});

describe("off sick or injured", () => {
  it("overwrites the coming days as rest and never suggests a ride", async () => {
    const store = new MemoryStore();
    const w = new FakeWriter();
    await commitPlanChange(store, w, { plan: plan(), from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "first", approvedBy: "planner" });
    const n = w.upserts.length;
    const off = { ...ctx(), healthFlags: [{ kind: "injured" as const, startedAt: TODAY }] };
    const d = { store, writer: w, today: () => TODAY, now: () => 0, rider: async () => ({ ftp: 300, goal: "ftp", skeleton: sk, ctx: () => off }), llm: null } as unknown as Deps;
    await handlers["plan-horizon"]!({ id: 1, kind: "plan-horizon", payload: {}, status: "running", attempts: 1, runAfter: 0 } as never, d);
    expect((await store.sessionsBetween(TODAY, addDays(TODAY, 13))).filter((s) => s.status === "planned")).toEqual([]);
    const sent = w.upserts.slice(n).flat();
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((e) => e.name === "Rest: nothing to ride" && !/optional/i.test(e.description ?? ""))).toBe(true);
  });
});
