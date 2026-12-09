import { it } from "vitest";
import { readFileSync } from "fs";
import { addDays, range } from "../src/dates";
import { buildSkeleton, fitToAvailability, withRollingBlocks } from "../src/skeleton";
import { validate } from "../src/validator";
import { strengthenWeeks } from "../src/planner";
it("dbg", () => {
  const today = "2026-12-09";
  const AV = [75, 90, 75, 90, 90, 180, 180];
  const sk0 = withRollingBlocks(buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 11 }), "ftp", 11, addDays(today, 28));
  const av = Object.fromEntries(range("2026-11-16", 140).map((d) => [d, AV[(new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7]!]));
  const sk = fitToAvailability(sk0, av);
  const acts = JSON.parse(readFileSync("/tmp/claude-0/-home-user/5ac1e05b-a876-539a-9f51-3274a9e04624/scratchpad/acts.json", "utf8")) as { d: string; m: string; t: string }[];
  const by = new Map(acts.map((a) => [a.d, a]));
  const history = range(addDays(today, -42), 42).map((d) => {
    const a = by.get(d);
    if (a) return { date: d, minutes: Number(a.m), tss: Number(a.t), hadKey: false };
    if (d < "2026-11-27" && d >= addDays(today, -28) && (new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7 !== 0) return { date: d, minutes: 140, tss: 105, hadKey: false, estimated: true };
    return { date: d, minutes: 0, tss: 0, hadKey: false };
  });
  const c = { today, skeleton: sk, availability: av, gymDays: range(today, 14).filter((d) => new Date(d + "T00:00:00Z").getUTCDay() === 1).map((d) => ({ date: d, type: "heavy_legs" as const, time: "evening" as const })), events: [], healthFlags: [], history, ctl: 90, atl: 90 };
  const s = (date: string, libraryId: string, params: Record<string, number>) => ({ date, slot: "morning" as const, libraryId, params });
  const base = [s("2026-12-09", "vo2-30-15", { reps: 13, sets: 2, on_pct: 120, set_rest_min: 3 }), s("2026-12-10", "z2-cadence-drills", { reps: 5, minutes: 75 }), s("2026-12-11", "threshold-2x15", { reps: 2, rep_min: 14, extend_min: 20 }), s("2026-12-12", "z2-rolling", { reps: 4, minutes: 120 }), s("2026-12-13", "long-ride-tempo-finish", { minutes: 180, finish_min: 30 }), s("2026-12-14", "recovery-spin", { minutes: 45 })];
  console.log("FIND", JSON.stringify(validate(base, c as never).findings.filter((f) => f.severity === "fail")));
  const t = base.map((x) => (x.date === "2026-12-12" ? s("2026-12-12", "z2-rolling", { reps: 4, minutes: 135 }) : x));
  console.log("FIND135", JSON.stringify(validate(t, c as never).findings.filter((f) => f.severity === "fail")));
  const out = strengthenWeeks(base, c as never, { goal: "ftp", only: range("2026-12-12", 11) });
  console.log("OUT", JSON.stringify(out.map((x) => [x.date, x.libraryId, x.params])));
});
