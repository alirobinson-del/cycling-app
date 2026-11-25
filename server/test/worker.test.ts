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

  it("does not poll overnight, and plans only after 03:00", async () => {
    const s = new MemoryStore();
    await enqueueScheduled(s, Date.UTC(2026, 11, 1, 2, 0)); // 02:00 GMT
    expect(await s.jobs()).toHaveLength(0);
  });

  it("refuses calls without the cron secret", async () => {
    const res = await handleWorker(new Request("https://x/functions/v1/job-worker", { method: "POST" }), { CRON_SECRET: "s" });
    expect(res.status).toBe(403);
  });
});
