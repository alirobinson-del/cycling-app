import { describe, expect, it } from "vitest";
import { RiderDb } from "../src/rider-db";

/** Records the calls a statement makes. */
function fake() {
  const calls: unknown[][] = [];
  const t: Record<string, unknown> = {};
  for (const k of ["select", "insert", "upsert", "update", "delete", "eq"]) t[k] = (...a: unknown[]) => (calls.push([k, ...a]), t);
  return { calls, client: { from: (name: string) => (calls.push(["from", name]), t) } as never };
}

describe("RiderDb", () => {
  it("limits every read, change and delete to the rider, and stamps every row written", () => {
    const { calls, client } = fake();
    const db = new RiderDb(client, "me");
    db.from("activities").select("*", { count: "exact" });
    db.from("jobs").update({ status: "done" });
    db.from("jobs").delete();
    db.from("jobs").insert([{ kind: "a", user_id: "someone else" }, { kind: "b" }]);
    db.from("app_state").upsert({ key: "k" }, { onConflict: "user_id,key" });
    expect(calls.filter((c) => c[0] !== "from")).toEqual([
      ["select", "*", { count: "exact" }], ["eq", "user_id", "me"],
      ["update", { status: "done", user_id: "me" }], ["eq", "user_id", "me"],
      ["delete"], ["eq", "user_id", "me"],
      ["insert", [{ kind: "a", user_id: "me" }, { kind: "b", user_id: "me" }]],
      ["upsert", { key: "k", user_id: "me" }, { onConflict: "user_id,key" }],
    ]);
  });
  it("can't be made without a rider", () => {
    expect(() => new RiderDb(fake().client, "")).toThrow();
  });
});
