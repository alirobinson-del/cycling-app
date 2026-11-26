import { describe, expect, it } from "vitest";
import { enqueueScheduled, handleWorker, londonNow } from "../src/worker";
import { MemoryStore } from "../src/store";

describe("worker scheduling (Europe/London)", () => {
  it("converts UTC to London time across BST", () => {
    expect(londonNow(Date.UTC(2026, 6, 1, 2, 30))).toEqual({ date: "2026-07-01", hour: 3, minute: 30 }); // BST
    expect(londonNow(Date.UTC(2026, 11, 1, 2, 30))).toEqual({ date: "2026-12-01", hour: 2, minute: 30 }); // GMT
  });

  it("enqueues the 10-minute poll once per slot and the planner once per day after 03:00", async () => {
    const s = new MemoryStore();
    for (let m = 0; m < 20; m++) await enqueueScheduled(s, Date.UTC(2026, 11, 1, 7, m)); // 07:00-07:19 GMT
    const jobs = await s.jobs();
    expect(jobs.filter((j) => j.kind === "poll-activities")).toHaveLength(2);
    expect(jobs.filter((j) => j.kind === "plan-horizon")).toHaveLength(1);
  });

  it("polls overnight too, but plans only from 04:00, after that slot's poll", async () => {
    const s = new MemoryStore();
    await enqueueScheduled(s, Date.UTC(2026, 11, 1, 2, 0)); // 02:00 GMT
    expect((await s.jobs()).map((j) => j.kind)).toEqual(["poll-activities"]);
    const at4 = Date.UTC(2026, 11, 1, 4, 0);
    await enqueueScheduled(s, at4);
    const plan = (await s.jobs()).find((j) => j.kind === "plan-horizon")!;
    expect(plan.runAfter).toBeGreaterThan(at4); // waits for the 04:00 poll to land
  });

  it("requeues a job left running by a killed worker, and fails it after three tries", async () => {
    const s = new MemoryStore();
    await s.enqueue("poll-activities", {});
    const t0 = Date.UTC(2026, 11, 1, 7, 0);
    let now = t0;
    for (let i = 0; i < 3; i++) {
      const j = await s.nextJob(now);
      expect(j?.attempts).toBe(i + 1);
      now += 6 * 60_000; // worker died; never called finishJob
    }
    expect(await s.nextJob(now)).toBeNull();
    expect((await s.jobs())[0]!.status).toBe("failed");
  });

  it("refuses calls without the cron secret", async () => {
    const res = await handleWorker(new Request("https://x/functions/v1/job-worker", { method: "POST" }), { CRON_SECRET: "s" });
    expect(res.status).toBe(403);
  });
});
