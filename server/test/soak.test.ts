// Soak test: 20 weeks of daily use, crossing the end of the 12-week block. Each day the nightly
// planner runs (standard weeks: no Claude in tests), the planned session is ridden at target
// power and uploaded, and every follow-up job runs (analysis, debrief, levels, re-sizing, Bolt
// audit). Nothing should fail, the plan should never run dry, and levels should rise steadily.
import { addDays, buildSession, buildSkeleton, LIBRARY_BY_ID, range, type ValidationContext, withRollingBlocks } from "@coach/core";
import { describe, expect, it } from "vitest";
import type { IntervalsClient, IntervalsEvent } from "../src/intervals";
import { type Deps, runOne } from "../src/jobs";
import { MemoryStore } from "../src/store";

const START = "2026-11-30";
const FTP = 390;
const T = [75, 90, 90, 90, 60, 240, 180];

/** Second-by-second power for a planned session, ridden in the middle of each target. */
function ride(libraryId: string, params: Record<string, number>): number[] {
  const out: number[] = [];
  for (const b of buildSession(libraryId, params).blocks) for (let r = 0; r < b.repeat; r++) for (const s of b.steps) for (let i = 0; i < s.durationS; i++) out.push(Math.round((((s.lowPct + s.highPct) / 2) * FTP) / 100));
  return out;
}

describe("soak: 20 weeks of use", () => {
  it("runs every day without failures, gaps, Bolt mismatches or runaway levels", { timeout: 120_000 }, async () => {
    const store = new MemoryStore();
    const events = new Map<string, IntervalsEvent & { workout_doc?: { duration: number } }>();
    const streams = new Map<string, number[]>();
    const acts: { id: string; start_date_local: string; type: string; moving_time: number; commute: boolean }[] = [];
    let today = START;
    const sk = () => withRollingBlocks(buildSkeleton({ goal: "ftp", start: START, hours: 11 }), "ftp", 11, addDays(today, 28));
    const ctx = (t: string): ValidationContext => ({ today: t, skeleton: sk(), availability: Object.fromEntries(range(START, 220).map((d, i) => [d, T[i % 7]!])), gymDays: [], events: [], healthFlags: [], history: [], ctl: 60, atl: 60 });
    let now = Date.parse(`${START}T04:00:00Z`);
    const d: Deps = {
      store,
      intervals: {
        activities: async () => acts,
        streams: async (id: string) => ({ watts: streams.get(id)!, heartrate: [] }),
        events: async () => [...events.values()],
      } as unknown as IntervalsClient,
      writer: {
        upsertEvents: async (evs: IntervalsEvent[]) => evs.map((e) => { const x = { ...e, id: events.get(e.external_id!)?.id ?? events.size + 1, workout_doc: { duration: e.moving_time ?? 0 } }; events.set(e.external_id!, x); return x; }),
        deleteEvent: async (id: number) => { for (const [k, v] of events) if (v.id === id) events.delete(k); },
      } as unknown as Deps["writer"],
      rider: async () => ({ ftp: FTP, maxHr: 179, goal: "ftp", skeleton: sk(), ctx }),
      today: () => today,
      now: () => now,
    };
    const failures: string[] = [];
    const levelsSeen: number[] = [];
    let emptyDays = 0;
    for (let day = 0; day < 140; day++) {
      today = addDays(START, day);
      now = Date.parse(`${today}T04:00:00Z`);
      await store.enqueue("plan-horizon", {}, { dedupeKey: `plan:${today}` });
      await store.enqueue("audit", {}, { dedupeKey: `audit:${today}`, runAfter: now + 10 * 60_000 });
      while (await runOne(d));
      const horizon = await store.sessionsBetween(today, addDays(today, 13));
      if (horizon.filter((s) => s.status === "planned").length === 0) emptyDays++;
      // Ride today's session (if any) and upload it.
      const s = horizon.find((x) => x.date === today && x.status === "planned");
      if (s) {
        const id = `a${day}`;
        streams.set(id, ride(s.libraryId, s.params));
        acts.push({ id, start_date_local: `${today}T17:00:00`, type: "Ride", moving_time: streams.get(id)!.length, commute: false });
        if (acts.length > 20) acts.shift(); // Intervals returns a 14-day window
      }
      now = Date.parse(`${today}T19:00:00Z`);
      await store.enqueue("poll-activities", {}, { dedupeKey: `poll:${today}` });
      await store.enqueue("audit", { second: true }, { dedupeKey: `audit-eve:${today}`, runAfter: now + 10 * 60_000 });
      for (let k = 0; k < 4; k++) {
        now += 5 * 60_000;
        while (await runOne(d));
      }
      levelsSeen.push((await store.levels(today)).threshold);
    }
    for (const j of await store.jobs()) if (j.status === "failed") failures.push(`${j.kind}: ${j.lastError}`);
    expect(failures).toEqual([]);
    expect(emptyDays).toBe(0);
    // Riding every session on target should raise the threshold level, but steadily (no runaway).
    expect(levelsSeen.at(-1)!).toBeGreaterThan(levelsSeen[0]!);
    expect(levelsSeen.at(-1)!).toBeLessThanOrEqual(10);
    for (let i = 7; i < levelsSeen.length; i++) expect(levelsSeen[i]! - levelsSeen[i - 7]!).toBeLessThanOrEqual(1.5);
    // The library ids planned are all real, and no day ever held two sessions.
    const all = await store.sessionsBetween(START, addDays(START, 160));
    expect(all.every((x) => LIBRARY_BY_ID[x.libraryId])).toBe(true);
    const days = all.filter((x) => x.status === "planned").map((x) => x.date);
    expect(new Set(days).size).toBe(days.length);
  });
});
