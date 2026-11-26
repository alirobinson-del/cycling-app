import { describe, expect, it } from "vitest";
import { badges, streakWeeks, weekRecords } from "../src/progress";

describe("streak and badges", () => {
  const planned = [
    { date: "2026-11-03", isKey: true, status: "planned" }, { date: "2026-11-06", isKey: true, status: "planned" },
    { date: "2026-11-10", isKey: true, status: "planned" }, { date: "2026-11-13", isKey: true, status: "planned" },
    { date: "2026-11-17", isKey: true, status: "planned" },
  ];
  it("counts weeks with every key session done; a missed key breaks it, rest days don't", () => {
    const rides = new Set(["2026-11-03", "2026-11-06", "2026-11-10", "2026-11-13", "2026-11-17"]);
    const weeks = weekRecords(planned, rides, [], "2026-11-02", "2026-11-22");
    expect(streakWeeks(weeks, "2026-11-25")).toBe(3);
    const missed = new Set(["2026-11-03", "2026-11-06", "2026-11-10", "2026-11-17"]);
    expect(streakWeeks(weekRecords(planned, missed, [], "2026-11-02", "2026-11-22"), "2026-11-25")).toBe(1);
  });
  it("shows the next streak badge with progress", () => {
    const b = badges([], 3, []);
    expect(b.find((x) => x.id === "streak-4")).toMatchObject({ earned: false, progress: 0.75 });
    expect(b.some((x) => x.id === "streak-8")).toBe(false);
  });
});
