// Two made-up riders on a real Postgres and PostgREST: nothing one does is seen by, or changes,
// the other. Needs COACH_TEST_REST (PostgREST, all migrations applied, empty) and COACH_TEST_PG
// (a superuser connection string); skipped without them. See docs/DEPLOY.md.
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { addDays, weekStart } from "@coach/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleAccount } from "../src/account-handler";
import { handleCoach } from "../src/coach-handler";
import type { IntervalsEvent } from "../src/intervals";
import { londonNow } from "../src/time";
import { handleWorker } from "../src/worker";

const REST = process.env.COACH_TEST_REST;
const PG = process.env.COACH_TEST_PG;
const SECRET = process.env.COACH_TEST_JWT_SECRET ?? "local-test-secret-local-test-secret-32";

const sql = (q: string) => execFileSync("psql", [PG!, "-qAt", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).trim();
const jwt = (claims: object) => {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const h = `${b({ alg: "HS256", typ: "JWT" })}.${b(claims)}`;
  return `${h}.${createHmac("sha256", SECRET).update(h).digest("base64url")}`;
};
const userJwt = (id: string) => jwt({ sub: id, role: "authenticated" });

interface FakeAthlete { athlete: Record<string, unknown>; activities: Record<string, unknown>[]; events: Map<string, IntervalsEvent>; writes: number; down?: boolean }

describe.skipIf(!REST || !PG)("two riders", () => {
  const today = londonNow(Date.now()).date;
  const A = randomUUID();
  let B = "";
  const real = globalThis.fetch;
  const ride = (id: string, ago: number, tss: number) => ({ id, type: "Ride", start_date_local: `${addDays(today, -ago)}T09:00:00`, moving_time: 5400, icu_training_load: tss, icu_weighted_avg_watts: 180 });
  const icu: Record<string, FakeAthlete> = {
    "owner-key-000": { athlete: { id: "i1", icu_weight: 90, sportSettings: [{ id: 1, types: ["Ride"], ftp: 370, max_hr: 175 }], wahoo_upload_workouts: true, wahoo_sync_activities: true }, activities: [ride("a1", 2, 60), ride("a2", 5, 70)], events: new Map(), writes: 0 },
    "guest-key-000": { athlete: { id: "i2", icu_weight: 72, sportSettings: [{ id: 2, types: ["Ride"], ftp: 250, max_hr: 190 }], icu_garmin_upload_workouts: true, icu_garmin_sync_activities: true }, activities: [ride("b1", 1, 50), ride("b2", 30, 80), { id: "b3", start_date_local: `${addDays(today, -3)}T09:00:00` }], events: new Map(), writes: 0 },
  };
  const OWN = "sk-ant-guest-0123456789abcdefghij";
  const BAD = "sk-ant-wrong-0123456789abcdefghij";
  /** Every call to Claude: whose key, and what for. */
  const claude: string[] = [];
  let broke = false;
  let lastAsked = "";
  const env = { ANTHROPIC_API_KEY: "sk-ant-owner-0123456789abcdefghij", SUPABASE_URL: "http://sb.test", SUPABASE_SERVICE_ROLE_KEY: jwt({ role: "service_role" }), INTERVALS_API_KEY: "owner-key-000", CRON_SECRET: "s" };

  const route = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const m = init.method ?? "GET";
    const headers = new Headers(init.headers);
    if (url.hostname === "sb.test") {
      if (url.pathname.startsWith("/rest/v1")) return real(REST + url.pathname.slice(8) + url.search, init);
      if (url.pathname === "/auth/v1/user") {
        const sub = JSON.parse(Buffer.from(headers.get("Authorization")!.split(".")[1]!, "base64url").toString()).sub;
        return Response.json({ id: sub });
      }
      const admin = url.pathname.match(/^\/auth\/v1\/admin\/users\/?(.*)$/);
      if (admin && m === "POST") {
        const { email } = JSON.parse(String(init.body));
        if (sql(`select count(*) from auth.users where email='${email}'`) !== "0") return Response.json({ msg: "User already registered" }, { status: 422 });
        return Response.json({ id: sql(`insert into auth.users(email) values('${email}') returning id`) });
      }
      if (admin && m === "GET") return Response.json({ id: admin[1], email: sql(`select email from auth.users where id='${admin[1]}'`) });
      if (admin && m === "DELETE") return sql(`delete from auth.users where id='${admin[1]}'`), Response.json({});
      if (url.pathname === "/functions/v1/job-worker") return Response.json({}); // the kick; the test runs workers itself
    }
    if (url.hostname === "api.anthropic.com") {
      const key = headers.get("Authorization")!.replace("Bearer ", "");
      claude.push(`${key.slice(7, 12)} ${url.pathname}`);
      if (init.body) lastAsked = String(init.body);
      if (key === BAD) return Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 });
      if (url.pathname === "/v1/models") return Response.json({ data: [], has_more: false, first_id: null, last_id: null });
      if (broke) return Response.json({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }, { status: 400 });
      return Response.json({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "end_turn", content: [{ type: "text", text: "Hello." }], usage: { input_tokens: 400_000, output_tokens: 0 } });
    }
    if (url.hostname === "intervals.icu") {
      const key = Buffer.from(headers.get("Authorization")!.slice(6), "base64").toString().slice(8);
      const me = icu[key];
      if (!me) return new Response("no", { status: 401 });
      if (me.down) return new Response("no", { status: 403 });
      const p = url.pathname.replace("/api/v1", "");
      const within = (d: string) => d.slice(0, 10) >= url.searchParams.get("oldest")! && d.slice(0, 10) <= url.searchParams.get("newest")!;
      if (m !== "GET") me.writes++;
      if (p === "/athlete/0") return Response.json(me.athlete);
      if (p === "/athlete/0/activities") return Response.json(me.activities.filter((x) => within(String(x.start_date_local))));
      if (p === "/athlete/0/wellness") return Response.json([]);
      if (p === "/athlete/0/events") return Response.json([...me.events.values()].filter((e) => within(e.start_date_local)));
      if (p === "/athlete/0/events/bulk") return Response.json((JSON.parse(String(init.body)) as IntervalsEvent[]).map((e) => { const v = { ...e, id: me.events.get(e.external_id!)?.id ?? me.events.size + 1 }; me.events.set(e.external_id!, v); return v; }));
      if (p.includes("power-curves")) return Response.json({ list: [] });
      if (p.includes("streams")) return Response.json([{ type: "watts", data: Array(5400).fill(170) }, { type: "heartrate", data: [] }]);
      return Response.json({});
    }
    throw new Error(`unexpected request: ${m} ${url.href}`);
  }) as typeof fetch;

  const account = async (body: object, as?: string) => (await handleAccount(new Request("http://x", { method: "POST", headers: as ? { Authorization: `Bearer ${userJwt(as)}` } : {}, body: JSON.stringify(body) }), env)).json();
  const coach = async (body: object, as: string) => (await handleCoach(new Request("http://x", { method: "POST", headers: { Authorization: `Bearer ${userJwt(as)}` }, body: JSON.stringify(body) }), env)).json();
  const work = async (rider: string) => (await handleWorker(new Request("http://x", { method: "POST", headers: { "x-cron-secret": "s" }, body: JSON.stringify({ rider }) }), env)).json();
  const asUser = (id: string, path: string, init: RequestInit = {}) => real(`${REST}/${path}`, { ...init, headers: { Authorization: `Bearer ${userJwt(id)}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } });
  const setUp = async (id: string, ftp: number, kg: number) => {
    const post = async (t: string, v: object) => { const r = await asUser(id, t, { method: "POST", body: JSON.stringify(v) }); expect(r.status, t).toBe(201); return r.json(); };
    await post("profile", { user_id: id, ftp_w: ftp, weight_kg: kg, max_hr: 180 });
    await post("availability_template", [60, 75, 60, 75, 45, 180, 150].map((m, weekday) => ({ user_id: id, weekday, max_minutes: m })));
    const g = await post("goals", { user_id: id, kind: "ftp" });
    await post("blocks", { user_id: id, goal_id: g[0].id, start_date: weekStart(today), weeks: 12, hours: 8 });
  };
  let tables: string[] = [];
  /** Everything the database holds for a rider, as text. */
  const everything = (id: string) => tables.map((t) => `${t}:${sql(`select coalesce(json_agg(x order by x::text),'[]') from (select * from ${t} where user_id='${id}') x`)}`).join("\n");

  beforeAll(async () => {
    if (!/@?(127\.0\.0\.1|localhost)[:/]/.test(PG!)) throw new Error("This test deletes every user: local databases only.");
    globalThis.fetch = route;
    tables = sql("select table_name from information_schema.columns where table_schema='public' and column_name='user_id' order by 1").split("\n");
    sql(`insert into auth.users(id,email) values('${A}','a@example.com')`);
    sql(`insert into riders(user_id,is_owner) values('${A}',true)`);
    await setUp(A, 370, 90);
    await account({ action: "ready" }, A);
    await work(A);
  }, 60_000);
  afterAll(() => {
    globalThis.fetch = real;
    sql("delete from auth.users; delete from invites");
  });

  it("lets one person in per invite, and nobody without one", async () => {
    expect(await account({ action: "join", code: "x".repeat(22), email: "b@example.com", password: "longenough" })).toMatchObject({ ok: false });
    expect(await account({ action: "invite", name: "Sam" })).toEqual({ error: "not signed in" });
    const first = await account({ action: "invite", name: "Sam" }, A);
    const { code } = await account({ action: "invite", name: "Sam" }, A);
    expect(await account({ action: "check", code: first.code })).toMatchObject({ ok: false }); // replaced
    expect(await account({ action: "check", code })).toEqual({ ok: true, name: "Sam" });
    // A failed attempt doesn't use the link up.
    expect(await account({ action: "join", code, email: "a@example.com", password: "longenough" })).toMatchObject({ ok: false });
    expect(await account({ action: "join", code, email: "b@example.com", password: "short" })).toMatchObject({ ok: false });
    const both = await Promise.all([1, 2].map((n) => account({ action: "join", code, email: `b${n}@example.com`, password: "longenough" })));
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await account({ action: "check", code })).toMatchObject({ ok: false });
    expect(sql("select count(*) from invites where code_hash like '%" + code + "%'")).toBe("0");
    B = sql("select user_id from riders where not is_owner");
  });

  it("connects only the rider's own Intervals.icu, and keeps the key out of reach", async () => {
    expect(await coach({ action: "plan-status" }, B)).toMatchObject({ error: expect.stringMatching(/Connect/) });
    expect(await account({ action: "status" }, B)).toEqual({ ok: true, connected: false });
    expect(await account({ action: "connect", key: "not-a-real-key" }, B)).toMatchObject({ ok: false });
    expect(await account({ action: "connect", key: "owner-key-000" }, B)).toMatchObject({ ok: false, message: expect.stringMatching(/another rider/) });
    expect(await work(B)).toMatchObject({ skipped: "not connected" });
    const c = await account({ action: "connect", key: "guest-key-000" }, B);
    expect(c).toMatchObject({ ok: true, device: "garmin", rides: 2, hidden: 1, athlete: { ftp: 250, weightKg: 72, maxHr: 190 } });
    expect(JSON.stringify(c)).not.toContain("guest-key");
    for (const who of [A, B]) {
      const r = await asUser(who, "rpc/get_rider_key", { method: "POST", body: JSON.stringify({ p_user: B }) });
      expect(r.status).toBeGreaterThanOrEqual(400);
    }
  });

  it("builds the guest's plan on their own calendar and leaves the owner's rows untouched", async () => {
    const before = everything(A);
    const writes = icu["owner-key-000"]!.writes;
    await setUp(B, 250, 72);
    expect(await account({ action: "ready" }, B)).toEqual({ ok: true });
    await work(B);
    expect(sql(`select string_agg(kind||':'||last_error, ',') from jobs where user_id='${B}' and last_error is not null`)).toBe("");
    expect(Number(sql(`select count(*) from planned_sessions where user_id='${B}'`))).toBeGreaterThan(3);
    expect(sql(`select string_agg(intervals_id, ',' order by intervals_id) from activities where user_id='${B}'`)).toBe("b1,b2");
    expect(icu["guest-key-000"]!.events.size).toBeGreaterThan(0);
    for (const body of [{ action: "swap", date: addDays(today, 2), libraryId: null }, { action: "checkin", checkin: { sleep: 2, soreness: 2 } }, { action: "resend" }, { action: "replan", dates: [addDays(today, 3)] }, { action: "progress" }, { action: "readiness" }, { action: "report", date: today, kind: "easy", minutes: 60, rpe: 3 }]) {
      const r = await coach(body, B);
      expect(r.error, JSON.stringify(body)).toBeUndefined();
    }
    await work(B);
    expect(everything(A)).toBe(before);
    expect(icu["owner-key-000"]!.writes).toBe(writes);
  }, 60_000);

  it("gives a guest no AI, and lets only the owner change that", async () => {
    const r = await coach({ action: "message", text: "Hello" }, B);
    expect(r.text).toMatch(/isn't switched on/);
    for (const body of [{ action: "riders" }, { action: "invite", name: "X" }, { action: "ai", userId: B, capGbp: 5 }, { action: "password-link", userId: A }]) expect(await account(body, B)).toMatchObject({ error: expect.stringMatching(/owner/) });
    const list = await account({ action: "riders" }, A);
    expect(list.riders).toEqual([{ userId: B, name: "Sam", connected: true, aiCapGbp: 0, ownClaude: false }]);
  });

  it("uses a guest's own Claude key up to their limit, and never the owner's", async () => {
    claude.length = 0;
    expect(await account({ action: "claude-key", key: "hello", capGbp: 1 }, B)).toMatchObject({ ok: false });
    expect(await account({ action: "claude-key", key: BAD, capGbp: 1 }, B)).toMatchObject({ ok: false, message: expect.stringMatching(/didn't accept/) });
    expect(await account({ action: "claude-key", key: OWN, capGbp: 99 }, B)).toMatchObject({ ok: false });
    expect(await account({ action: "claude-key", key: OWN, capGbp: 1 }, A)).toMatchObject({ ok: false });
    expect(await account({ action: "claude" }, B)).toMatchObject({ ownClaude: false });
    // Even with the owner's allowance on, the guest's own key is the one used.
    expect(await account({ action: "ai", userId: B, capGbp: 2 }, A)).toEqual({ ok: true });
    expect(await account({ action: "claude-key", key: OWN, capGbp: 1 }, B)).toEqual({ ok: true });
    for (const who of [A, B]) expect((await asUser(who, "rpc/get_claude_key", { method: "POST", body: JSON.stringify({ p_user: B }) })).status).toBeGreaterThanOrEqual(400);

    broke = true;
    expect((await coach({ action: "message", text: "Hi" }, B)).text).toMatch(/out of credit/);
    broke = false;
    expect((await coach({ action: "message", text: "Hi" }, B)).text).toBe("Hello."); // about 63p
    const s = await account({ action: "claude" }, B);
    expect(s).toMatchObject({ ok: true, ownClaude: true, capGbp: 1 });
    expect(s.spentGbp).toBeCloseTo(0.63, 1);
    expect(JSON.stringify(s)).not.toContain("sk-ant");
    const again = await coach({ action: "message", text: "And Sunday?" }, B);
    expect(again.warning).toBeUndefined();
    expect(lastAsked).toContain("Hello."); // the coach remembers its last reply
    const calls = claude.length;
    expect((await coach({ action: "message", text: "Hi" }, B)).text).toMatch(/limit you set/);
    expect(claude.length).toBe(calls);
    expect(claude.filter((c) => c.startsWith("owner"))).toEqual([]);
    expect(sql(`select count(*) from llm_usage where user_id='${A}' and own_key`)).toBe("0");

    // Without their key, the owner's allowance applies again, and the guest's own spend doesn't use it up.
    expect(await account({ action: "claude-remove" }, B)).toEqual({ ok: true });
    expect(sql("select count(*) from vault.secrets where name like 'claude%'")).toBe("0");
    expect((await coach({ action: "message", text: "Hi" }, B)).text).toBe("Hello.");
    expect(claude.at(-1)).toMatch(/^owner/);
    await account({ action: "ai", userId: B, capGbp: 0 }, A);
    await account({ action: "claude-key", key: OWN, capGbp: 15 }, B); // left on, so deleting the account must remove it
  });

  it("shows each signed-in rider only their own rows, and lets them change only what they edit", async () => {
    for (const [me, other] of [[A, B], [B, A]] as const) {
      for (const t of tables) {
        const r = await asUser(me, `${t}?select=user_id&user_id=eq.${other}`);
        expect(r.ok ? await r.json() : [], t).toEqual([]);
      }
    }
    const goalA = sql(`select id from goals where user_id='${A}' limit 1`);
    const tries: [string, string, object][] = [
      ["POST", "blocks", { user_id: B, goal_id: Number(goalA), start_date: today, weeks: 4, hours: 5 }], // the owner's goal
      ["POST", "rpe", { user_id: B, activity_id: "a1", value: 5 }], // the owner's ride
      ["POST", "activities", { user_id: B, intervals_id: "a9", start_utc: today, duration_s: 1, has_power: false, summary: {} }],
      ["POST", "health_flags", { user_id: A, kind: "ill", started_at: today }],
      ["POST", "invites", { code_hash: "x", name: "x", expires_at: "2099-01-01" }],
    ];
    for (const [method, t, v] of tries) expect((await asUser(B, t, { method, body: JSON.stringify(v) })).status, t).toBeGreaterThanOrEqual(400);
    for (const [t, v] of [["riders", { ai_cap_gbp: 9, is_owner: true }], ["planned_sessions", { reason: "x" }], ["profile", { ftp_w: 111 }]] as const) await asUser(B, `${t}?user_id=eq.${t === "profile" ? A : B}`, { method: "PATCH", body: JSON.stringify(v) });
    expect(sql(`select ai_cap_gbp||','||is_owner from riders where user_id='${B}'`)).toBe("0.00,false");
    expect(sql(`select ftp_w from profile where user_id='${A}'`)).toBe("370");
    expect(Number(sql(`select count(*) from planned_sessions where reason='x'`))).toBe(0);
  });

  it("moves a rider ahead in their own plan, in two steps, and back again", async () => {
    const before = everything(A);
    const start = () => sql(`select start_date from blocks where user_id='${B}'`);
    const from = start();
    const move = { choice: "week:2", hours: 5, weeks: 3 };
    const p = await coach({ action: "move-preview", ...move }, B);
    expect(p, JSON.stringify(p)).toMatchObject({ ok: true });
    expect(start()).toBe(from);
    expect(await coach({ action: "move", ...move, stamp: p.preview.stamp }, B)).toMatchObject({ ok: false });
    expect(await coach({ action: "move", ...move, stamp: p.preview.stamp, declared: true }, B)).toMatchObject({ ok: true });
    expect(start()).toBe(addDays(from, -14));
    expect(sql(`select weeks||','||unrecorded_hours from plan_moves where user_id='${B}'`)).toBe("2,5.0");
    // Seen by its own rider only, and written only by the server.
    expect(await (await asUser(B, "plan_moves?select=label")).json()).toHaveLength(1);
    expect(await (await asUser(A, "plan_moves?select=label")).json()).toEqual([]);
    expect((await asUser(B, "plan_moves", { method: "POST", body: JSON.stringify({ user_id: B, made_on: today, label: "x" }) })).status).toBe(403);
    expect(await coach({ action: "move-undo" }, B)).toMatchObject({ ok: true });
    expect(start()).toBe(from);
    expect(await coach({ action: "move-undo" }, B)).toMatchObject({ ok: false });
    expect(everything(A)).toBe(before);
  }, 30_000);

  it("plans for the rider's type once they choose one, and asks how each week back went", async () => {
    const before = everything(A);
    const hours = () => JSON.parse(sql(`select value from app_state where user_id='${B}' and key='cursor:readiness'`)) as { style?: string; hours?: Record<string, number> };
    expect(hours().style).toBeUndefined();
    expect(await coach({ action: "rider-type" }, B)).toMatchObject({ suggested: "new" }); // two short rides in a month
    expect((await asUser(B, `profile?user_id=eq.${B}`, { method: "PATCH", body: JSON.stringify({ rider_type: "pro" }) })).status).toBe(400);
    expect((await asUser(B, `profile?user_id=eq.${B}`, { method: "PATCH", body: JSON.stringify({ rider_type: "regular", approach: "gentle", rider_type_set_on: today }) })).status).toBe(200);
    await coach({ action: "replan" }, B);
    await work(B);
    expect(sql(`select string_agg(last_error, ',') from jobs where user_id='${B}' and last_error is not null and kind='plan-horizon'`)).toBe("");
    expect(hours().style).toBe("regular/gentle");
    // Far less than the 10.75 hours free, because that's what they ride.
    expect(hours().hours![weekStart(today)]).toBeLessThan(6);
    expect((await coach({ action: "readiness" }, B)).hours).toEqual(hours().hours);

    // Off for twelve days, back eight days ago: week 1 has just ended.
    expect((await coach({ action: "return-check" }, B)).due).toBeNull();
    sql(`insert into health_flags(user_id,kind,started_at,cleared_at) values('${B}','injured','${addDays(today, -20)}','${addDays(today, -8)}')`);
    const { due } = await coach({ action: "return-check" }, B);
    expect(due).toMatchObject({ week: 1, end: addDays(today, -2) });
    expect(await coach({ action: "return-check", answer: "great", end: due.end }, B)).toMatchObject({ ok: false });
    const r = await coach({ action: "return-check", answer: "tough", end: due.end }, B);
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true, changed: true });
    expect(sql(`select ramp_from >= '${today}' from health_flags where user_id='${B}' and ramp_from is not null`)).toBe("t");
    expect((await coach({ action: "return-check" }, B)).due).toBeNull();
    expect(await (await asUser(B, "return_checks?select=answer")).json()).toEqual([{ answer: "tough" }]);
    expect(await (await asUser(A, "return_checks?select=answer")).json()).toEqual([]);
    expect((await asUser(B, "return_checks", { method: "POST", body: JSON.stringify({ user_id: B, week_end: today, answer: "easy", made_on: today }) })).status).toBe(403);
    expect(everything(A)).toBe(before);
  }, 60_000);

  it("keeps the owner's run going when the guest's Intervals.icu fails", async () => {
    icu["guest-key-000"]!.down = true;
    for (const id of [A, B]) sql(`insert into jobs(user_id,kind,dedupe_key) values('${id}','poll-activities','fail-test')`);
    await Promise.all([work(A), work(B)]);
    expect(sql(`select status from jobs where user_id='${A}' and dedupe_key='fail-test'`)).toBe("done");
    expect(sql(`select last_error from jobs where user_id='${B}' and dedupe_key='fail-test'`)).toMatch(/403/);
    icu["guest-key-000"]!.down = false;
  }, 30_000);

  it("deletes a guest's whole account and nothing else", async () => {
    expect(await account({ action: "delete" }, A)).toMatchObject({ ok: false });
    const before = everything(A);
    expect(sql(`select count(*) from vault.secrets`)).toBe("2");
    expect(await account({ action: "delete" }, B)).toEqual({ ok: true });
    for (const t of tables) expect(sql(`select count(*) from ${t} where user_id='${B}'`), t).toBe("0");
    expect(sql(`select count(*) from vault.secrets`)).toBe("0");
    expect(everything(A)).toBe(before);
  });
});
