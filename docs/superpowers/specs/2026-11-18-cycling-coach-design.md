# Personal AI cycling coach: design spec

Status: approved by Ali, 18 November 2026
Owner: Ali (the only user)
Related: `docs/decisions.md`, `docs/motion-sound-touch.md`, `reports/Cycling training app evidence review.md`, mockups at https://claude.ai/artifact/Cd1qy4tdG6KVRc9uem9N7M

## 1. What we are building

A phone-first web app (installable PWA) that plans and adapts 12-week cycling training blocks for one rider, sends every session to a Wahoo ELEMNT Bolt 2, debriefs every ride, and lets the rider talk to a blunt, evidence-led coach that can change the plan.

**Primary job:** on any day, tell the rider the one session that moves them towards their goal, put it on the Bolt, and explain why.

**Success looks like:**
- Every planned session is committed to Intervals.icu by 04:30 local the day before, without manual steps. If the M0 spike finds a delivery status in the API, the measure becomes "on the Bolt by 06:00".
- Every completed ride gets a debrief within 10 minutes of reaching Intervals.icu.
- No planned week ever breaks a coded safety limit (section 7).
- The app shows its own track record: projected versus actual threshold change at the end of each block.
- Running cost under £20 a month, all in. Hosting stays on the free tiers (Supabase Free, Vercel Hobby), so the spend is Claude (about £5–10) plus an optional Intervals.icu Supporter plan (about £3). Supabase Pro ($25) would break the budget, so it's out unless the free limits bite.

**Not in v1:** HRV or sleep data, morning readiness check-in, calendar sync, route or wind-aware sessions, TT-bike logic, nutrition and body composition, multiple users, native iOS app, gym programming (only gym days are recorded).

## 2. Rider profile (seed data)

- Male, under 35, 191 cm, about 93 kg, FTP about 390 W (about 4.2 W/kg).
- Rides 10–15 h a week including commuting. Commutes are about 30 minutes each way at RPE 2, and not every day (some work-from-home days). They are too light to affect training, so the planner ignores ordinary commutes. Sometimes a session is ridden as an extended commute (section 4.5).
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
│   intervals-webhook  poll-activities  sync-nightly  job-worker          │
│   coach-chat  plan-api (UI actions)                                     │
│ jobs table + pg_cron: job-worker every minute, hourly scheduler that    │
│   fires local-time jobs (Europe/London), activity poll every 10 min     │
│ Secrets: INTERVALS_API_KEY, ANTHROPIC_API_KEY, WEBHOOK_SECRET, VAPID    │
│   (set once with the Supabase CLI; never sent to the browser)           │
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
- **Long work runs as jobs.** Supabase Edge Functions have a wall-clock limit of about 150 s on the free tier, so every Claude call and every multi-step pipeline (plan, adapt, debrief) is a row in `jobs`. `job-worker` runs one step per call, then hands over to the next step or a retry. Webhooks return 200 at once and only enqueue a job. Chat is the exception, because it streams within one call; tool loops are capped at 6 steps.
- **One write path.** Only `commitPlanChange` can write to the Intervals.icu calendar (section 4.6). Nothing else has write access.
- **Time zones.** pg_cron runs in UTC, so one hourly scheduler job checks Europe/London local time and enqueues daily and weekly jobs. That keeps the 03:00 horizon run and other daily jobs correct through BST changes.

## 4. Components

Each unit has one job and a typed interface, and can be tested on its own.

### 4.1 Intervals client (`supabase/functions/_shared/intervals.ts`)
- Typed wrapper: `getActivities`, `getActivity(id, {streams})`, `getWellness(range)`, `getPowerCurve(range)`, `getEvents(range)`, `upsertEvents(events[])`, `deleteEvent(id)`.
- Base `https://intervals.icu/api/v1`, athlete id `0`, basic auth with username `API_KEY`.
- Client-side rate limit of 5 requests a second (half the published limit), with retry and backoff on 429 and 5xx.
- All timestamps are UTC internally. Converted to Europe/London only in the UI.

### 4.2 Sync
- **`poll-activities` (every 10 minutes, 05:00–23:00 local) is the guaranteed path.** It lists new activities since the last cursor and enqueues `analyse` then `debrief` jobs. That meets the 10-minute debrief target without depending on webhooks.
- **`intervals-webhook` is a faster path, if the M0 spike proves it works with a personal API key.**
  - It needs `verify_jwt = false`, plus a shared-secret check.
  - It only enqueues jobs, and is idempotent on activity id.
- `sync-nightly` (02:30 local): reconciles the last 14 days of activities, wellness and events.
- **Edits made directly in Intervals.icu:** if a planned event's content differs from the last committed version, the nightly sync adopts the external version as the new "before". It logs it in `plan_changes` with `approved_by: rider_external` and never overwrites it silently. Events with no `external_id` (added by hand) are treated as fixed, and the planner works around them.
- **Commutes:** no automatic detection. The rider can tag a ride as a commute in one tap, and the tag is written to Intervals.icu's commute field. Tagged commutes count in Intervals.icu's fatigue as normal, but they're excluded from execution scoring and plan-hours totals. The validator doesn't forecast commutes, because at about 30 minutes and RPE 2 they don't change the weekly picture.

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
- `is_key`: true for threshold, VO2, anaerobic, sprint, race-pace and test sessions, and for races. "Key session" in every rule means a session with `is_key`.

v1 entries are only those with a source in the evidence review:
- endurance (Z2, long ride, long ride with late efforts)
- tempo 3 × 10 to 3 × 20
- threshold 2 × 20, 3 × 12 and 1 × 40 race pace
- 4 × 8, 30/15s and 5 × 4 min
- 1–3 min anaerobic reps, 8–15 s sprints and 30 s sprints
- openers, recovery spin, and an FTP check test (20-min)

Sweet spot and over-unders are included but tagged weak. Surge sets, race simulation, 40/20s and 5 × 6 at 105% are left out of v1, because their only support is practitioner practice. They can be added later, tagged weak, once the rider asks for them.

### 4.5 Plan engine
Two stages: code builds the structure, then Claude fills it within limits.

1. **Block skeleton (code, `plan-block` job).** Input: goal type, event date or target date, weekly hours, availability template, gym days.
   - Output: N weeks, each with a `week_type` (base, build, specialty, recovery, taper, race), target hours, target weekly load (TSS), a key-session budget and an intensity split.
   - Default pattern for 12 weeks: 3 loading weeks then 1 recovery week (weeks 4 and 8 at 60–70% of volume), with the last 10–14 days as an A-race taper.
   - Hours come from the goal table in the evidence review.
   - **Short runway:** if the event is under 12 weeks away, base is cut first, then build. The minimum is 6 weeks (3 loading, 1 recovery, 2 taper and race). Under 6 weeks the app offers a "sharpen" mini-block of loading weeks and a taper only.
   - **B-race:** a 3–5 day mini-taper with volume down about 30%. The race counts as that week's key session.
   - **Events added at any time:** races and fast group rides are added whenever they come up, not only at block setup (section 4.11). Adding one re-plans the 14-day horizon around it. A-race taper rules apply only to A-races.
   - **Overload week:** there's no separate type in v1. A HIT block week is out of scope, so rule 3 is simply "3 key sessions at most".
2. **Rolling 14-day horizon (Claude, `plan-horizon`).** The plan always covers the next 14 days, so the rider can see the week after next at any time, not just from Sunday.
   - **Days 1–7 are "committed":** written to Intervals.icu and pushed to the Bolt (Wahoo receives 7 days ahead).
   - **Days 8–14 are "draft":** stored in the app, shown on the Plan screen with a draft style, and written to Intervals.icu only as they move into days 1–7.
   - **When it runs:**
     - every night at 03:00 local, to fill the new day 14 and move day 8 into "committed";
     - after an adapt trigger, an event being added, or an availability change;
     - when the rider taps "Re-plan".
   - **Scope of each run:**
     - The nightly run designs only the new day 14 and checks the whole 14 days. It's a small call.
     - A trigger, an event or a manual re-plan re-designs all draft days and any committed days the trigger affects.
     - Committed days never change silently. Anything already on the Bolt is changed only by an adapt rule or an accepted change, through `commitPlanChange`.
   - **Input:** the skeleton weeks covering the horizon, availability (template plus overrides), events, the last 28 days of riding, current fitness/fatigue/form, FTP, recent debriefs and coach memory.
   - **Output:** Claude returns structured days (JSON schema). Each day has a library session id, parameters, a slot (morning, evening or commute) and a reason.
   - **Commute sessions:** on days where the rider marks "commute ride available" (minutes each way, and the most extra time the route can stretch to), the planner may place a session there. Example: tempo reps on the way in, made longer by a detour. The planner keeps reps on the outbound leg if the commute can only be extended one way.
3. **Validator (code).** A pure function, `validate(week, context) -> {ok, failures[]}`, checking every rule in section 7.
   - Context includes gym days with time of day, events, health flags, the skeleton and the last 6 weeks of actual load. Rules are checked on calendar weeks (for skeleton targets) and on every rolling 7-day window inside the horizon (for spacing, key-session counts and load rise).
   - On failure, a new job sends the week back to Claude with the failed rules listed, up to 2 retries.
   - If the week still fails, the engine uses the deterministic default week for that `week_type`. Default weeks are stored templates, and they too must pass the validator in CI.
   - If the default week also fails at run time (for example, unusual availability or a health flag), the current plan is kept unchanged. The rider sees a card in Coach naming the failed rules and offering the closest valid option: drop the lowest-priority key session, or shorten sessions to fit.
4. **Workout compiler.** Turns each session into Intervals.icu workout text, using %FTP power steps, repeats and text cues only. No ramps and no mixed target types.
   - It parses the text back and recalculates load; a gap of more than 5% blocks the write.
   - Stable `external_id` of the form `block-week-day-slot`.
5. **Commit.** Every write goes through `commitPlanChange` (4.6), which upserts with `events/bulk?upsert=true`.
6. **Bolt delivery (confirmed in the M0b spike, see `docs/spike-results.md`).** Intervals.icu's Wahoo upload sends the next 7 days. The API has no "delivered" signal, only `push_errors`. Cards say "Planned, syncs to your Bolt overnight". They change to "Not on your Bolt" with the error text when `push_errors` is non-null, and never claim delivery.

### 4.6 The single write path and the adaptation engine

**`commitPlanChange(before, after, rule, approver)`** is the only code that can write planned events to Intervals.icu.
- It runs four steps in order: validate the whole affected week (`after` plus the rest of that week), compile and round-trip, upsert, then log to `plan_changes`.
- It is called by every route:
  - plan-horizon and plan-block
  - adapt
  - default weeks
  - the one-tap easier, harder, shorter and longer swaps
  - accepted chat proposals
  - manual edits from the Plan screen
- Accepting a chat change **re-validates against the current plan**. If the plan has moved on since the proposal, the card says the change is out of date and asks the coach to re-propose.
- The Intervals.icu write helper is not exported from any other module, and a lint rule enforces this.
- **No deletes on committed days (M0b finding).** Deleting a pushed workout in Intervals.icu doesn't reliably remove it from the Bolt. `commitPlanChange` therefore never deletes a committed (days 1–7) event. It overwrites the event in place with the replacement session, or with "Optional recovery spin, 30 min" when a day is dropped. Deletes are allowed only for draft days that were never pushed.

**Adaptation (`adapt` job).** Triggers and what each one does:

| Trigger | Response | Needs approval? |
|---|---|---|
| Key session missed | Move it within the week if gym and recovery spacing still hold, otherwise drop it. Never put two key sessions on back-to-back days. | No. Auto-apply and log, with a card in Coach. |
| Key session failed (execution under 60, or abort rule fired) | Repeat it in the next suitable slot in the horizon, at the same level. Step it down one level after two fails. | No, logged |
| Form below −25 | Warn on Today, and offer a swap to easier | Rider taps |
| Form below −30 | Block added load and swap the next key session for endurance | No, logged |
| Rider reports illness, injury or pain (chat or the "I'm unwell" button) | Create a `health_flags` row and freeze load increases and FTP rises. The freeze lifts only when the rider taps "I'm cleared" on Today, which the coach also offers after 3 days. After 3 or more days off, the first session back is easy and the next key session runs at about 80%. | No |
| Chat request from the rider | Claude proposes a change, the validator checks it, and it's shown as a before/after card | Yes, always |
| Block-level changes (goal, date, hours, phase) | Rebuild the skeleton from today | Yes, always |
| Small deviations (an extra easy ride, a session within ±10% of planned load) | Nothing | n/a |

Scope: re-plan only within the 14-day horizon. Every change is written to `plan_changes`, with the before and after, the reason, the rule that triggered it and who approved it.

"Form" means Intervals.icu's absolute TSB (fitness minus fatigue), not the percentage view.

### 4.7 Coach chat (`coach-chat`)
- Claude has read tools: `get_today`, `get_week(offset)`, `get_activity(id)`, `get_fitness(range)`, `get_power_bests(range)`, `get_block`, `get_memory`.
- It has one write tool: `propose_change`. It never writes to the plan directly. The validator checks each proposal, which comes back as a change card with Accept and Keep original.
- **Number rule (all routes: chat, debrief, plan reasons):** every number the model states must come from data it was given. Anything else is labelled "estimate, not measured". This is enforced in two layers.
  - **Structured routes (debrief, plan reasons):** the model returns text with placeholders such as `{rep4_avg_w}` that name fields in the facts JSON. The debrief's facts are the activity analysis. Plan reasons use a week-context facts object (skeleton week, fitness/fatigue/form, last 28 days of load, recent debrief scores) built by plan-horizon. The app fills them in, so it can't show a number that isn't in the data.
  - **Chat (streamed):** after the stream ends, a checker pulls out every number and matches it against the turn's tool results.
    - Rounding is allowed (to the stated precision), and units are normalised (W, W/kg, %, min:s, km).
    - Derived values are recomputed from listed inputs: W/kg, % change and differences.
    - Numbers are matched against the tool results plus the profile, block and 14-day summary sent with that turn.
    - An unmatched number gets a small "not from your data" marker added beside the message. This only flags the number; it doesn't block the message.
    - Unmatched rates are logged and tracked in the evals.
- **Persona:** blunt sports scientist. Bluntness is for measured facts and evidence grades, and it holds firm on safety limits. When evidence is weak, it says so.
- **Memory (v1):** `coach_memory` holds durable facts (injuries, preferences, race dates, life load). The rider adds or edits items on a Memory screen. Claude can suggest one with a "Remember this?" chip, but nothing is saved without a tap.
- **Context:** each chat sends the profile, the current block, a 14-day summary and active memory items. The history is never edited in place. After 20 turns, the app starts a new thread seeded with a summary, so cached prefixes and thinking blocks stay valid.

### 4.8 Debrief (`debrief`)
1. The metrics engine produces a facts JSON: reps against targets, execution score, decoupling, bests, plausibility flags and commute flag.
2. Claude writes a verdict from that JSON only: a two-sentence summary, one insight and one next-time action. It returns structured output.
3. Facts are stored next to the verdict, so the UI can show which number backs each claim.
4. RPE entered after the ride is stored and fed into the next horizon run.

### 4.9 Progress, projection and rewards
- **Projection:** start FTP × (1.02 to 1.05) at block end.
   - Each missed key session takes 0.25 percentage points off both ends.
   - The app never shows more than +8%.
   - Every projection is stored in `predictions`, and at block end the app shows predicted against actual.
- **FTP:** taken from Intervals.icu's eFTP when it moves by 2% or more, and the rider accepts the change. It can go down as well as up, with the evidence shown. Manual override is always available. An FTP check test is scheduled only if eFTP hasn't been refreshed by a hard effort for 6 weeks.
- **Streak:** consecutive weeks with all key sessions done and the rest day kept. Rest days never break it.
- **Badges:** phase complete, perfect recovery week, taper kept, streak milestones (4, 8, 12 weeks), PB at a tracked duration, block complete. Never for raw volume.
- **Cues:** reward events (`pb`, `badge`, `plan_built`) are emitted to the client, which plays the cues in `docs/motion-sound-touch.md`.

### 4.10 Notifications
- Opt-in web push. iOS supports it for installed PWAs.
- Two types only: "Debrief ready" after a ride, and "Plan changed" when a trigger moves a committed day. No reminders and no nagging.
- VAPID keys are stored as secrets, and subscriptions live in `push_subscriptions`.

### 4.11 Events: races and fast group rides
- The rider adds an event at any time from the Plan screen, or by telling the coach ("Saturday's chaingang is a priority this week").
- **Races:** A, B or C priority.
  - A-races get the full taper (rule 10).
  - B-races get a 3–5 day mini-taper.
  - C-races are ridden as training and count as a key session.
- **Fast group rides:** each one is either `key` or `train-through`.
  - **`key`:** counts as one of the week's key sessions. The day before is kept easy so the rider arrives fresh, and no VO2, anaerobic or sprint session is placed within 24 h before it.
  - **`train-through`:** counts in load and intensity but doesn't change the days around it. If it pushes the week over a limit, a lower-priority session is removed rather than the group ride.
- **Expected load:** the average of the rider's last 3 rides tagged with the same event name. If there are none, a default of 2:30 at IF 0.82 for group rides, or by race type.
- Afterwards, the actual ride replaces the estimate. The debrief treats it as unstructured: what it achieved (time above threshold, bests, surges), with no execution score.
- **Recurring group rides** (e.g. every Saturday) can be saved as a template. The rider then marks which weeks are `key`.

## 5. Data model (Postgres)

| Table | Key fields |
|---|---|
| `profile` | ftp, ftp_source, weight_kg, max_hr, tz, sound_on |
| `availability_template` | weekday, max_minutes, notes |
| `availability_override` | date, max_minutes or unavailable, commute (none, available: minutes each way and maximum extension), source (chat or UI) |
| `gym_days` | weekday or date, type (heavy legs, upper body), time (morning, evening) |
| `health_flags` | kind (ill, injured, pain), note, started_at, cleared_at |
| `default_weeks` | week_type, goal_type, sessions json (validated in CI) |
| `jobs` | kind, payload, status, attempts, run_after, last_error |
| `push_subscriptions` | endpoint, keys, created_at |
| `goals` | type (ftp, tt10, tt25, tt50, short_climb, long_climb, sprint_crit_road), target value, target date |
| `events` | date, kind (race, group_ride), name, priority (A, B, C for races; key or train-through for group rides), expected duration, expected load, notes |
| `blocks` | goal_id, start_date, weeks, hours, status |
| `block_weeks` | block_id, week_no, week_type, target_hours, target_tss, key_budget, split |
| `planned_sessions` | date, horizon_state (committed, draft), slot (morning, evening, commute), library_id, params, reason, is_key, external_id, intervals_event_id, delivery (planned, on_bolt, not_on_bolt, unknown), status (planned, done, missed, swapped) |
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

- **Models (as agreed in decisions.md: top model for planning, cheaper models day to day):**

| Route | Model | Effort | Output | Calls a month (est.) |
|---|---|---|---|---|
| plan-block | `claude-opus-5-5` | high | structured JSON | 1–2 |
| plan-horizon, nightly (one new day) | `claude-opus-5-5` | medium | structured JSON | about 30 |
| plan-horizon, full re-plan (trigger, event, manual) | `claude-opus-5-5` | high | structured JSON | about 8 (plus retries) |
| adapt (re-plan) | `claude-opus-5-5` | medium | structured JSON | about 8 |
| coach-chat | `claude-sonnet-5-5` | medium | text + tools, streamed | about 100 turns |
| debrief | `claude-haiku-5-5` | medium | structured JSON with number placeholders | about 30 |

- The model per route is config, not code. A route moves to a different model only if it passes the eval set (section 10). If Haiku's debriefs read as generic, debriefs move to Sonnet 5.5.
- **SDK:** `@anthropic-ai/sdk` in Deno Edge Functions. Streaming for chat; `finalMessage()` everywhere else. Adaptive thinking (the default on these models) and an explicit effort setting on every call.
- **Refusals:** on the Opus and Sonnet routes, the server-side fallback is on (beta header `server-side-fallback-2026-07-01` with `fallbacks: "default"`). Every route checks `stop_reason` before reading content, and Haiku handles refusals as a failure (section 9).

- **Prompt caching:** tools, the system prompt (persona, rules summary, session library) and the profile form a stable prefix, with a cache breakpoint after it. Volatile data (dates, recent rides) goes after the breakpoint. Cache hits are checked via `usage.cache_read_input_tokens`.
- **Cost estimate (to be replaced by measured figures in M2):** thinking tokens are billed as output.
   - **Opus 5.5 ($4 / $20 per million input/output tokens):** plan-horizon nightly about $3 (30 small calls), full re-plans about $3, plan-block about $1, adapt about $2.
   - **Sonnet 5.5 ($2 / $10):** chat about $2–3.
   - **Haiku 5.5 ($0.10 / $0.50):** debriefs under $0.10.
   - **Total:** about $12–15 a month (about £9–12).
- **Spend cap:**
   - Every call is logged in `llm_usage`.
   - At £15 month-to-date, chat is limited to 10 turns a day.
   - At £18, chat pauses until the month ends.
   - Plan, adapt and debrief always run.
   - A banner explains which limit applies.
- **No forced tool choice** (not supported on these models). Tools are `strict: true`, and structured output uses `output_config.format`.

## 7. Safety rules (validator)

The validator owns all of these, and Claude cannot override them. The evidence grade is in brackets.

All load comparisons use planned sessions and events (expected load). "Reference week" means the most recent loading week (base, build or specialty), so recovery and taper weeks never set the baseline.

1. Projected CTL at the end of each loading week, compared with CTL at the end of the reference week, rises by no more than 5 × the number of loading weeks between them (ceiling 8 × that number). Week-on-week, the rise between consecutive loading weeks is never above 8 and is above 6 for at most 2 weeks in a row. Recovery and taper weeks are skipped in the count. (weak)
2. Form warning below −25, and extra load blocked below −30. (weak)
3. Key sessions per week: 2 by default and 3 at most in base, build and specialty weeks, 1 in recovery weeks, and 2–3 short race-pace sessions in taper weeks. A race, and a group ride marked "key", counts as a key session. (moderate)
4. Time in the middle zone (76–95% FTP) ≤ 25% of weekly ride time, events included, with phase splits as in the evidence review: base 80–85/10–15/3–7, build 75–80/10–15/8–12, race 75–80/5–10/12–18. The 25% middle-zone cap is a hard limit. The phase bands are a warning when a week is more than ±5 points outside its band, because short or partial weeks swing easily. (strong to moderate)
5. At least one rest day, or one day of 45 minutes or less of very easy riding, every week. (weak)
6. Planned hours rise no more than 10% above the reference week. Recovery and taper weeks are exempt, and the week after a recovery week may return to the reference week's hours. Every session fits its day's available minutes. (weak)
7. No two key sessions on back-to-back days. (practice)
8. Gym spacing, using gym time of day (morning or evening): (weak to moderate)
   - No sprint session within 48 h after heavy legs, and no VO2 or anaerobic session within 24 h.
   - If the gym comes first on a day, that day's ride is easy.
   - The day after heavy legs defaults to easy.
   - The app warns if more than two heavy-legs days are logged in a week, and if any fall in the last 7–10 days before an A-race. It only warns, because the rider owns the gym programme.
   - Upper-body-only days carry no restrictions.
9. Recovery weeks at 60–70% of the reference week's volume, with one short key session. (weak)
10. Taper for an A-race: 10–14 days, volume down 40–50%, intensity kept, ride frequency down no more than 20%. B-race: 3–5 days, volume down about 30%. (strong / weak)
11. Weekly long ride of 3–5 h when the week totals 12 h or more. From build onwards, one session a week puts key efforts after 16–27 kJ/kg of work. (moderate)
12. Illness or injury freeze, as in 4.6. (consensus)
13. Every workout compiles to valid Intervals.icu text and its recalculated load matches within 5%. (engineering)
14. Session parameters stay within the library ranges for that session. (engineering)

## 8. Key flows

**Onboarding (one-off, about 15 minutes):**
1. Sign in by magic link.
2. The Intervals.icu API key is set once as a Supabase secret with the CLI during setup (single user, so no in-app key entry). The app's checklist confirms the key works.
3. In Intervals.icu, connect Wahoo with "Upload planned workouts" turned on. A checklist screen shows each step.
4. Upload the Strava bulk export to Intervals.icu. The app links to the instructions.
5. Confirm FTP, weight, the weekly template and gym days (with time of day).
6. Choose a plan from the catalogue, then set the date and hours.

**Daily:** 05:15 delivery check (if supported) → Today shows the session and its status → ride → poll or webhook → `analyse` job → `debrief` job, with push notification and RPE prompt → the week updates if adapt triggers.

**Nightly (03:00 local):** `plan-horizon` fills the new day 14, checks all 14 days, and commits day 7 through `commitPlanChange`. The Bolt picks it up overnight.

**Adding an event (race or fast group ride):** the rider adds it from Plan or tells the coach → `plan-horizon` full re-plan → change card showing what moved → Accept → `commitPlanChange`.

**Chat change:** the rider asks → Claude calls tools → `propose_change` → dry-run validation → change card → Accept → `commitPlanChange` (re-validates against the current plan) → confirm cue.

## 9. Failure handling

| Failure | Behaviour |
|---|---|
| Intervals.icu down or 5xx | The job retries with backoff. Failed commits stay as `jobs` rows and re-run `commitPlanChange` in full, re-validated, when Intervals.icu is back. The UI shows "Last synced 02:30" on a quiet banner. |
| Workout not confirmed on the Bolt by 05:15 (if status is available) | The session card says "Not on your Bolt yet. Open the Wahoo app and sync." |
| Webhook missed or sent twice | The 10-minute poll and nightly reconcile cover missed ones; duplicates are ignored by activity id |
| Ride without power (meter dead) | HR-based summary only. No execution score, no FTP or PB update, and the debrief says why. |
| Laps not pressed | Efforts are auto-detected from the file and matched to the plan, flagged "auto-matched" |
| Power spike or bad data | Plausibility guard excludes it, and the debrief mentions it |
| Claude timeout, overload or refusal | Server fallback model first (Opus and Sonnet routes only). Plan: keep the current week, or use the deterministic default week. Debrief: show the facts card without a verdict and retry within an hour. Chat: say it plainly and keep the draft. |
| Validator rejects 3 times | Deterministic default week for the `week_type`, logged and shown as "Standard week, coach unavailable" |
| Spend cap reached | £15: chat limited to 10 turns a day. £18: chat paused. Plan, adapt and debrief carry on. A banner explains. |
| Edge Function time limit | Long work is split into one-step jobs. A job that times out is retried once, then marked failed and surfaced in Coach. |
| Timezone or DST edge cases | UTC everywhere, Europe/London only at display. Tests cover the March and October changes. |
| Offline on phone | Service worker serves the cached Today and the last debrief read-only |

## 10. Testing

- **Unit tests:** the metrics engine (zones, rep matching, score), the validator (pass and fail cases for each rule, including the week after recovery and taper edges), every default week template, `commitPlanChange` (no write without validation) and the workout compiler (round trip: compile, parse, recalculate load).
- **Fixture rides:** synthetic power and HR streams for each session type, including dead power, missed laps, a spike, a commute and a fast group ride.
- **Claude evals:** about 25 scenarios across plan-horizon, adapt, debrief and chat (missed session, illness, a "give me a harder week" push, invented-number bait, a gym clash, a key group ride added mid-week, a commute-only day).
   - Pass means the validator passes, the rubric is met, and every number in the reply traces to a tool result.
   - Run on any prompt or model change.
- **UI:** Playwright smoke tests at 390 × 844 on the main flows, a reduced-motion check and a 44 px touch-target check.
- **CI:** GitHub Actions with mocked Intervals.icu and Claude. No live calls in CI.

## 11. Milestones

1. **M0 Foundations and spike:** repo, Supabase project, auth, Intervals.icu client, jobs and the scheduler, 10-minute poll, nightly sync, history backfill check. The spike must prove or disprove these, and the spec is updated with the results:
   - webhooks with a personal API key
   - an event's Wahoo delivery status in the API
   - whether edited events update on the Bolt or duplicate
   - the commute field write-back
   - whether Wahoo's 7-day window handles events written each night without duplicates
   - real Edge Function run times for one Opus full re-plan and for a 6-step chat turn. If either exceeds the limit, plan-horizon drops to medium effort or Sonnet 5.5 (eval-gated), and chat caps tool steps at 4.
2. **M1 Read-only coach:** Today shows Intervals.icu events, deterministic analysis and facts-only debriefs.
3. **M2 Plan engine:** library, skeleton, Claude week design, validator, compiler, push to the Bolt. First real block starts here.
4. **M3 Adaptation and chat:** adapt triggers, coach chat with tools, change cards, memory.
5. **M4 Progress and rewards:** projection, predictions log, streaks, badges, motion and sound from the spec.
6. **M5 Hardening:** failure paths, evals, spend cap, offline mode, notifications.

## 12. Open questions

Settled with the rider on 18 November (no open questions remain):
- Races are added during 2027 as they come up. There is no fixed calendar.
- Intervals.icu stays on the free plan for now.
- Commutes are short and easy, so the app doesn't try to detect them.

- Every chat change needs Accept. There's no auto-apply from chat.

## 13. Deferred from v1 (on review)
Automatic commute detection (geofence or time windows), a separate queue for failed Intervals.icu writes (jobs plus upsert cover it), property-based tests, a spend dashboard UI (a log query is enough), a model toggle UI, memory written by Claude without a tap, a .fit download fallback, HIT block weeks, and the practitioner-only sessions listed in 4.4.
