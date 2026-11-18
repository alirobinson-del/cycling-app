# Personal AI cycling coach: design spec

Status: draft for review, 18 November 2026
Owner: Ali (the only user)
Related: `docs/decisions.md`, `docs/motion-sound-touch.md`, `reports/Cycling training app evidence review.md`, mockups at https://claude.ai/artifact/Cd1qy4tdG6KVRc9uem9N7M

## 1. What we are building

A phone-first web app (installable PWA) that plans and adapts 12-week cycling training blocks for one rider, sends every session to a Wahoo ELEMNT Bolt 2, debriefs every ride, and lets the rider talk to a blunt, evidence-led coach that can change the plan.

**Primary job:** on any day, tell the rider the one session that moves them towards their goal, put it on the Bolt, and explain why.

**Success looks like:**
- Every planned session reaches the Bolt by 06:00 on the day, without manual steps.
- Every completed ride gets a debrief within 10 minutes of upload.
- No planned week ever breaks a coded safety limit (section 7).
- The app shows its own track record: projected versus actual threshold change at the end of each block.
- Running cost under £20 a month, all in.

**Not in v1:** HRV or sleep data, morning readiness check-in, calendar sync, route or wind-aware sessions, TT-bike logic, nutrition and body composition, multiple users, native iOS app, gym programming (only gym days are recorded).

## 2. Rider profile (seed data)

- Male, under 35, 191 cm, about 93 kg, FTP about 390 W (about 4.2 W/kg).
- Rides 10–15 h a week including commuting. Commutes are excluded from plan hours, but their load counts in fatigue.
- All sessions ridden outdoors in Sussex on standard road bars. TTs are on the road bike, so there is one threshold for everything.
- Does his own gym programme, and records gym days only.
- Goals vary by season: W/kg and FTP over winter, TTs (10, 25, 50) in summer.

## 3. Architecture

```
            ┌──────────────── iPhone (installed PWA) ────────────────┐
            │ React + Vite + TypeScript. Today, Plan, Coach,         │
            │ Progress, Debrief. Service worker for offline Today.   │
            └───────────────┬────────────────────────────────────────┘
                            │ Supabase JS (auth, Postgres via RLS, realtime)
                            ▼
┌──────────────────────── Supabase (EU region) ───────────────────────────┐
│ Postgres: plan, sessions, activities, debriefs, chat, audit, predictions│
│ Edge Functions (Deno, TypeScript):                                      │
│   intervals-webhook  sync-nightly  plan-block  plan-week  adapt         │
│   debrief  coach-chat  push-workouts                                    │
│ pg_cron: nightly sync 02:30, workout push 04:30, Sunday review 18:00     │
│ Secrets: INTERVALS_API_KEY, ANTHROPIC_API_KEY (never sent to browser)   │
└──────┬──────────────────────────────┬───────────────────────────────────┘
       │ REST (basic auth API_KEY)    │ Messages API (@anthropic-ai/sdk)
       ▼                              ▼
┌───────────────┐              ┌──────────────┐
│ Intervals.icu │              │  Claude API  │
│ activities,   │              └──────────────┘
│ wellness,     │
│ planned events│──── "Upload planned workouts" ───► Wahoo Cloud ───► Bolt 2
└──────▲────────┘
       │ direct device sync (rides arrive in full)
   Bolt 2 ──────────────────────────────────────────► Strava (social only)
```

**Key choices and why:**
- **Intervals.icu is the single source of ride data and fitness maths** (CTL, ATL, form, eFTP, power curve). We read its numbers rather than recomputing them, which avoids the timezone and drift bugs other AI coaches shipped.
- **Strava is never read by the app.** Its API policy (in force since 1 June 2026) bans Strava data in AI applications, and rides that Intervals.icu imports from Strava come back as empty stubs. The Bolt 2 syncs directly to Intervals.icu. History is backfilled once by uploading Strava's bulk export archive to Intervals.icu.
- **All third-party calls run in Edge Functions.** The browser only talks to Supabase. Keys live in Supabase secrets.
- **Static PWA on Vercel.** No server rendering is needed. Vite keeps the build simple, and the PWA installs to the iPhone home screen.
- **Single user, still authenticated.** Supabase magic-link auth for one email, with row-level security on every table, so a leaked URL exposes nothing.

## 4. Components

Each unit has one job and a typed interface, and can be tested on its own.

### 4.1 Intervals client (`supabase/functions/_shared/intervals.ts`)
- Typed wrapper: `getActivities`, `getActivity(id, {streams})`, `getWellness(range)`, `getPowerCurve(range)`, `getEvents(range)`, `upsertEvents(events[])`, `deleteEvent(id)`.
- Base `https://intervals.icu/api/v1`, athlete id `0`, basic auth with username `API_KEY`.
- Client-side rate limit of 5 requests a second (half the published limit), with retry and backoff on 429 and 5xx.
- All timestamps are UTC internally. Converted to Europe/London only in the UI.

### 4.2 Sync
- `intervals-webhook`: receives ACTIVITY_ANALYZED. Idempotent on activity id, because Intervals.icu can deliver the same webhook more than once. Stores the activity, then queues analysis and a debrief.
- `sync-nightly` (02:30): reconciles the last 14 days of activities, wellness and events, in case webhooks were missed.
- **Commute tagging:** a ride is tagged as a commute when it starts and ends within 300 m of the saved home and work points, on a weekday, and is under 75 minutes. The rider can flip the tag in one tap, and the choice is stored. Commute load stays in fatigue but doesn't count towards plan hours or execution.

### 4.3 Metrics engine (deterministic, `_shared/metrics.ts`)
- Zones as % of FTP. A 3-zone model by time in zone is used for intensity-split checks: below 76% FTP, 76–95%, above 95%.
- Interval detection: matches planned steps to laps first, then to auto-detected efforts if laps are missing.
- Rep analysis: average power per rep against the target range, pacing rules by rep length (lap average for reps of 4 minutes or more, 10-second power for 30 s to 5 min, 3-second power for sprints and 30/15s).
- HR decoupling (power:HR drift) for steady sessions.
- Personal bests at 5 s, 1 min, 5 min, 8 min, 20 min and 60 min over the last 90 days, all time, and season.
- **Execution score (0–100):** 60% from reps within target (±3% of lap average for long reps), 20% from pacing evenness (coefficient of variation across reps), 20% from completing the planned structure. No score for unstructured rides; they are credited for what they achieved (time in zone, bests).
- **Plausibility guards:** RPE outside 1–10, power more than 5% above the all-time best for that duration, HR above max + 5, or a ride with no power. Flagged values are excluded and the flag is passed to Claude as a fact.

### 4.4 Session library (`_shared/library/sessions.json`)
The fixed catalogue Claude chooses from. Each entry has:
- `id`, `name`, `energy_system` (endurance, tempo, threshold, VO2, anaerobic, sprint, race-pace), `evidence_grade` (strong, moderate, weak), `source`.
- `structure` template with parameter ranges, e.g. 30/15: sets 2–3, reps 10–13, on 115–125% FTP, off 45–55%.
- `progression` rules (how to step up across weeks).
- `terrain` (flat loop, steady climb, quiet sprint road), `outdoor_notes`, `abort_rules`.
- `easier`, `harder`, `shorter` and `longer` variant ids, used for the one-tap swap buttons.

v1 entries come from the evidence review: endurance (Z2, long ride, long ride with late efforts), tempo 3 × 10–3 × 20, threshold 2 × 20, 3 × 12, 1 × 40 race pace, 4 × 8, 5 × 6 at 105%, 30/15s, 40/20s, 5 × 4 min, 1–3 min anaerobic reps, 8–15 s sprints, 30 s sprints, surge sets, race simulation, openers, recovery spin, and an FTP check test (20-min). Sweet spot and over-unders are included but tagged weak.

### 4.5 Plan engine
Two stages: code builds the structure, then Claude fills it within limits.

1. **Block skeleton (code, `plan-block`).** Input: goal type, event date or target date, weekly hours, availability template, gym days.
   - Output: 12 weeks, each with a phase, target hours, target weekly load (TSS), a key-session budget and an intensity split.
   - Default pattern: 3 build weeks then 1 easier week (weeks 4 and 8 at 60–70% of volume), then a taper of 10–14 days for an A-race.
   - Hours come from the goal table in the evidence review, capped at a 10% weekly rise.
2. **Week design (Claude, `plan-week`).** Runs at block start and every Sunday at 18:00 for the next week.
   - Input: skeleton week, availability, last 28 days of riding, current fitness/fatigue/form, FTP, recent debriefs, coach memory.
   - Claude returns a structured week (JSON schema): one entry per day, each with a library session id, parameters and a reason.
3. **Validator (code).** Checks the week against every rule in section 7.
   - On failure, the week goes back to Claude with the failed rules listed, up to 2 retries.
   - If the week still fails, the engine falls back to the deterministic default week for that phase and logs it.
4. **Workout compiler.** Turns each session into Intervals.icu workout text, using %FTP power steps, repeats and text cues only. No ramps and no mixed target types.
   - Parses the text back and recalculates its load; any mismatch blocks upload.
   - Writes with `events/bulk?upsert=true`, using a stable `external_id` of the form `block-week-day-session`.
5. **Push.** Intervals.icu's Wahoo upload sends the next 7 days. `push-workouts` (04:30) checks each event's sync status and flags the session card if it hasn't reached Wahoo.

### 4.6 Adaptation engine (`adapt`)
Triggers and what each one does:

| Trigger | Response | Needs approval? |
|---|---|---|
| Key session missed | Move it within the week if gym and recovery spacing still hold, otherwise drop it. Never put two key sessions on back-to-back days. | No. Auto-apply and log, with a card in Coach. |
| Key session failed (execution under 60, or abort rule fired) | Repeat it next week at the same level, or step it down one level after two fails | No, logged |
| Form below −25 | Warn on Today, and offer a swap to easier | Rider taps |
| Form below −30 (outside a planned overload week) | Block added load and swap the next key session for endurance | No, logged |
| Rider reports illness, injury or pain (chat or a button) | Freeze load increases and FTP rises. After 3 or more days off, the first session back is easy and the next key session runs at about 80%. | No |
| Chat request from the rider | Claude proposes a change, the validator checks it, and it's shown as a before/after card | Yes, always |
| Block-level changes (goal, date, hours, phase) | Rebuild the skeleton from today | Yes, always |
| Small deviations (an extra easy ride, a session within ±10% of planned load) | Nothing | n/a |

Scope: re-plan only the rest of this week and next week. Every change is written to `plan_changes`, with the before and after, the reason, the rule that triggered it and who approved it.

### 4.7 Coach chat (`coach-chat`)
- Claude has read tools: `get_today`, `get_week(offset)`, `get_activity(id)`, `get_fitness(range)`, `get_power_bests(range)`, `get_block`, `get_memory`.
- It has one write tool: `propose_change`. It never writes to the plan directly. The validator checks each proposal, which comes back as a change card with Accept and Keep original.
- **Number rule:** every number the coach states must come from a tool result. Anything else is labelled "estimate, not measured". The system prompt forbids inventing measurements, and the app checks numbers in replies against the tool results and flags any that don't match.
- **Persona:** blunt sports scientist. Bluntness is for measured facts and evidence grades, and it holds firm on safety limits. When evidence is weak, it says so.
- **Memory:** `coach_memory` holds durable facts (injuries, preferences, race dates, what the rider said about life load). Claude can propose a memory item through a tool, and the rider can see and delete every item. Each chat sends the profile, the current block, a 14-day summary and the memory items. Threads older than 20 turns are summarised.

### 4.8 Debrief (`debrief`)
1. The metrics engine produces a facts JSON: reps against targets, execution score, decoupling, bests, plausibility flags and commute flag.
2. Claude writes a verdict from that JSON only: a two-sentence summary, one insight and one next-time action. It returns structured output.
3. Facts are stored next to the verdict, so the UI can show which number backs each claim.
4. RPE entered after the ride is stored and fed into the next week's design.

### 4.9 Progress, projection and rewards
- **Projection:** central range of +2–5% threshold over 12 weeks, adjusted by adherence so far. The app refuses to show a projection above +8%.
   - Every projection is stored in `predictions`. At block end, the app shows predicted against actual.
- **FTP:** taken from Intervals.icu's eFTP, after the rider accepts it. It can go down as well as up, with the evidence shown. Manual override is always available.
- **Streak:** consecutive weeks with all key sessions done and the rest day kept. Rest days never break it.
- **Badges:** phase complete, perfect recovery week, taper kept, streak milestones (4, 8, 12 weeks), PB at a tracked duration, block complete. Never for raw volume.
- **Cues:** reward events (`pb`, `badge`, `plan_built`) are emitted to the client, which plays the cues in `docs/motion-sound-touch.md`.

### 4.10 Notifications
- Opt-in web push. iOS supports it for installed PWAs.
- Two types only: "Debrief ready" after a ride, and "Week 2 is on your Bolt" on Sunday evening. No reminders and no nagging.

## 5. Data model (Postgres)

| Table | Key fields |
|---|---|
| `profile` | ftp, ftp_source, weight_kg, max_hr, home_point, work_point, tz, sound_on |
| `availability_template` | weekday, max_minutes, notes |
| `availability_override` | date, max_minutes or unavailable, source (chat or UI) |
| `gym_days` | weekday or date, type (heavy legs, upper body) |
| `goals` | type (ftp, tt10, tt25, tt50, short_climb, long_climb, sprint_crit_road), target value, target date, priority A/B |
| `blocks` | goal_id, start_date, weeks, hours, status |
| `block_weeks` | block_id, week_no, phase, target_hours, target_tss, key_budget, split |
| `planned_sessions` | date, library_id, params, reason, external_id, intervals_event_id, wahoo_status, status (planned, done, missed, swapped) |
| `activities` | intervals_id, start_utc, duration, tss, np, if, is_commute, has_power, raw summary json |
| `activity_analysis` | activity_id, planned_session_id, facts json, execution_score, flags |
| `debriefs` | activity_id, verdict json, model, tokens, created_at |
| `rpe` | activity_id, value |
| `chat_threads`, `chat_messages` | role, content, tool calls, summary |
| `coach_memory` | text, kind, source_message_id, active |
| `plan_changes` | before json, after json, reason, rule, approved_by, created_at |
| `predictions` | block_id, made_at, metric, low, high, actual |
| `rewards` | kind, earned_at, details |
| `llm_usage` | route, model, input/output/cache tokens, cost_gbp |

Row-level security on everything is keyed to the one user id. No Strava data is stored.

## 6. Claude usage

- **Model:** `claude-opus-5-5` on every route, with effort tuned per route. Adaptive thinking is always on with this model; effort is the control.
- **SDK:** `@anthropic-ai/sdk` in Deno Edge Functions. Streaming for chat, with `finalMessage()` on the other routes. Server-side `fallbacks: "default"` handles refusals.

| Route | Effort | Output | Calls a month (est.) |
|---|---|---|---|
| plan-block | high | structured JSON | 1–2 |
| plan-week (Sunday) | high | structured JSON | about 5 (plus retries) |
| adapt (re-plan) | medium | structured JSON | about 8 |
| debrief | low | structured JSON | about 30 |
| coach-chat | medium | text + tools | about 100 turns |

- **Prompt caching:** tools, the system prompt (persona, rules summary, session library) and the profile form a stable prefix, with a cache breakpoint after it. Volatile data (dates, recent rides) goes after the breakpoint. Cache hits are checked via `usage.cache_read_input_tokens`.
- **Cost estimate:** at $4 / $20 per million input/output tokens (cache reads $0.20), with thinking tokens billed as output, the rough working is:
   - plan-week: about 7 calls at about $0.45 each, about $3.
   - plan-block: about $1.
   - adapt: about $2.
   - debrief: about $2.
   - chat: 100 turns, some with several tool calls, about $3–5.
   - Total roughly $10–15 a month (about £8–12). These are estimates to be replaced by measured figures in M2. Every call is logged in `llm_usage`.
   - The Progress screen's settings show month-to-date spend.
   - A hard stop at £18 pauses non-essential calls (chat beyond 10 turns a day), and plan and debrief carry on.
   - Dropping chat to Haiku 5.5 is a fallback switch the rider can choose; it's off by default.
- **No forced tool choice** (not supported on this model). Tools are `strict: true`, and structured output uses `output_config.format`.

## 7. Safety rules (validator)

The validator owns all of these, and Claude cannot override them. The evidence grade is in brackets.

1. Planned weekly CTL rise ≤ 5 by default, never above 8, and no more than 2 consecutive weeks above 6. (weak)
2. Form warning below −25, and extra load blocked below −30 outside a planned overload week. (weak)
3. 2 key sessions a week, 3 at most in build weeks. At most one 5-session HIT week in any 4 weeks. A race counts as a key session. (moderate)
4. Time in the middle zone (76–95% FTP) ≤ 25% of weekly ride time, and phase splits as in the evidence review: base 80–85/10–15/3–7, build 75–80/10–15/8–12, race 75–80/5–10/12–18. (strong to moderate)
5. At least one rest day, or one day of 45 minutes or less of very easy riding, every week. (weak)
6. Planned hours rise no more than 10% week on week. Every session fits its day's available minutes. (weak)
7. No two key sessions on back-to-back days. (practice)
8. Gym spacing: no sprint session within 48 h after heavy legs, and no VO2 or anaerobic session within 24 h. The day after heavy legs defaults to easy. No heavy legs in the last 7–10 days before an A-race. (weak to moderate)
9. Recovery weeks 4 and 8 at 60–70% of volume, with one short key session. (weak)
10. Taper for an A-race: 10–14 days, volume down 40–50%, intensity kept, ride frequency down no more than 20%. (strong)
11. Weekly long ride of 3–5 h when the week totals 12 h or more. From build onwards, one session a week puts key efforts after 16–27 kJ/kg of work. (moderate)
12. Illness or injury freeze, as in 4.6. (consensus)
13. Every workout compiles to valid Intervals.icu text and its recalculated load matches within 5%. (engineering)
14. Session parameters stay within the library ranges for that session. (engineering)

## 8. Key flows

**Onboarding (one-off, about 15 minutes):**
1. Sign in by magic link.
2. Paste the Intervals.icu API key; it's stored as a secret by an admin function.
3. In Intervals.icu, connect Wahoo with "Upload planned workouts" turned on. A checklist screen shows each step.
4. Upload the Strava bulk export to Intervals.icu. The app links to the instructions.
5. Confirm FTP, weight, home and work points, the weekly template and gym days.
6. Choose a plan from the catalogue, then set the date and hours.

**Daily:** 04:30 push check → Today shows the session and its Bolt status → ride → webhook → analysis → debrief, with push notification and RPE prompt → the week updates.

**Weekly (Sunday 18:00):** review the week → Claude designs next week → validator → compiler → upsert → push note "Week N is on your Bolt".

**Chat change:** the rider asks → Claude calls tools → `propose_change` → validator → change card → Accept → upsert → confirm cue.

## 9. Failure handling

| Failure | Behaviour |
|---|---|
| Intervals.icu down or 5xx | Retry with backoff. Writes are queued in `pending_writes` and replayed. The UI shows "Last synced 02:30" on a quiet banner. |
| Workout not on the Bolt by 05:30 | Session card says "Not on your Bolt yet", with a one-tap "Retry sync" and a "Download .fit" fallback |
| Webhook missed or sent twice | Nightly reconcile covers missed ones; duplicates are ignored |
| Ride without power (meter dead) | HR-based summary only. No execution score, no FTP or PB update, and the debrief says why. |
| Laps not pressed | Efforts are auto-detected from the file and matched to the plan, flagged "auto-matched" |
| Power spike or bad data | Plausibility guard excludes it, and the debrief mentions it |
| Claude timeout, overload or refusal | Server fallback model first. Plan: keep the current week, or use the deterministic default week. Debrief: show the facts card without a verdict and retry within an hour. Chat: say it plainly and keep the draft. |
| Validator rejects 3 times | Deterministic default week for the phase, logged and shown as "Standard week, coach unavailable" |
| Spend cap reached | Chat is limited, and plan and debrief carry on. A banner explains. |
| Timezone or DST edge cases | UTC everywhere, Europe/London only at display. Tests cover the March and October changes. |
| Offline on phone | Service worker serves the cached Today and the last debrief read-only |

## 10. Testing

- **Unit tests:** the metrics engine (zones, rep matching, score), the validator (one test per rule, plus property tests that generate random weeks) and the workout compiler (round trip: compile, parse, recalculate load).
- **Fixture rides:** synthetic power and HR streams for each session type, including dead power, missed laps, a spike and a commute.
- **Claude evals:** about 25 scenarios across plan-week, adapt, debrief and chat (missed session, illness, a "give me a harder week" push, invented-number bait, a gym clash).
   - Pass means the validator passes, the rubric is met, and every number in the reply traces to a tool result.
   - Run on any prompt or model change.
- **UI:** Playwright smoke tests at 390 × 844 on the main flows, a reduced-motion check and a 44 px touch-target check.
- **CI:** GitHub Actions with mocked Intervals.icu and Claude. No live calls in CI.

## 11. Milestones

1. **M0 Foundations:** repo, Supabase project, auth, Intervals.icu client, nightly sync, history backfill check.
2. **M1 Read-only coach:** Today shows Intervals.icu events, deterministic analysis and facts-only debriefs.
3. **M2 Plan engine:** library, skeleton, Claude week design, validator, compiler, push to the Bolt. First real block starts here.
4. **M3 Adaptation and chat:** adapt triggers, coach chat with tools, change cards, memory.
5. **M4 Progress and rewards:** projection, predictions log, streaks, badges, motion and sound from the spec.
6. **M5 Hardening:** failure paths, evals, spend cap, offline mode, notifications.

## 12. Open questions

1. Commute tagging by home and work geofence: are the routes consistent enough, or should commutes always be tagged by hand?
2. A-race calendar for 2027: which events, and is any of them a B-race?
3. Intervals.icu Supporter plan ($4 a month): not needed for the API today, but may be if rate limits tie to supporter status. Worth paying as insurance?
4. Should chat changes under about 10% of a day's load auto-apply, or must every chat change be accepted? The current design says always accept.
