# Design decisions log

Decisions agreed so far, in order. Evidence lives in `reports/Cycling training app evidence review.md`.

## Product
- Built for one rider, now open to invited riders (see "Separate riders"). Installable phone web app (PWA).
- Hosting: Supabase (data, scheduled jobs) + Vercel (web app).
- Claude API budget: £5–20/month. Top model for block planning and weekly review, cheaper model for chat and debriefs, prompt caching.

## Data and integrations
- Intervals.icu is the data hub (personal API key).
- Bolt 2 syncs rides directly to Intervals.icu. Strava is social only: its API policy (from 1 June 2026) bans Strava data in AI applications.
- History backfill from Strava bulk export, not the API.
- Planned workouts go to the Bolt via Intervals.icu "upload planned workouts" to Wahoo. Power as % FTP, no ramps, single target type.

## Goals and plans
- Catalogue of ~12-week plans: FTP/threshold, TT (10/25/50), short climbs (<8 min), long climbs (>8 min), sprint/crit/road race. Seasons can chain (winter W/kg, summer TTs).
- The app recommends weekly hours per goal. Commutes (about 30 min, RPE 2, not daily) are too light to matter and aren't auto-detected; the rider can tag them in one tap. Some sessions are planned as an extended commute on days the rider marks "commute ride available".
- The plan is a rolling 14-day horizon: days 1–7 are committed to Intervals.icu and the Bolt, and days 8–14 are a visible draft. It extends nightly and re-plans on triggers.
- Races and fast group rides are added whenever they come up. Group rides can be marked "key" (arrive fresh, counts as a key session) or "train-through".
- Intervals.icu: free plan for now.
- Intensity distribution: evidence decides (pyramidal in base, moving towards polarised before racing).
- Plan engine: code sets block structure, load limits, recovery weeks and taper. Claude designs the weeks and picks and tailors sessions from a research-backed library, and explains each choice. No invented formats.
- Adapts to: missed or failed sessions, fitness/fatigue/form.
- Availability: a weekly template, with changes made through chat. Off-bike training (gym, runs, swims, hikes) is recorded as a routine by weekday or date, each with a leg load (heavy, moderate, light) and an optional season (from/until), and synced non-bike sessions from Intervals.icu count too; hard riding is spaced from them by leg load. The gym programme itself is out of scope. (Updated 10 Dec 2026.)

## Rider
- Under 35: standard recovery rules (3:1 by default).
- No TT bike and no clip-ons: TTs are ridden on standard road bars, so one threshold with no aero adjustment.
- FTP: auto-detected from outdoor efforts, short tests only when data is thin, and manual override always available.
- Sessions are ridden outdoors by default. Any day can be switched indoors in Edit day: it then goes to Intervals.icu as a virtual ride for the trainer in ERG, with no long-ride or rolling formats, and 90 min as the default indoor time. (Updated 10 Dec 2026.)
- Feedback: post-ride RPE, RPE and leg load for synced gym sessions and runs, and a pre-filled morning check-in (sleep, legs, energy, stress, motivation on the Intervals.icu 1-4 scales) that feeds readiness. One evening reminder when today's training has no RPE. (Updated 10 Dec 2026.)

## Coach and experience
- Coach persona: a direct sports scientist.
- Home screen leads with today's session.
- Engagement: goal projection, post-ride debrief, streaks and badges, a modern fun UI (frontend-design skill).
- Out of v1: route- and wind-aware sessions, calendar sync, multiple users, a native app.

## UI direction (mockups: https://claude.ai/artifact/Cd1qy4tdG6KVRc9uem9N7M)
- Look: dark and data-rich, with power-zone colours and monospaced numbers.
- Plan picking: a catalogue of plan cards, fine-tuned through chat. The setup screen shows recommended hours against chosen hours.
- Rewards: key-session streak (counted weekly, so rest days never break it), power PBs, block milestone badges, and a 0–100 execution score per session.
- Chat changes appear as a before/after card with the effect on load, and need Accept before anything moves.

## Motion, sound and touch
- See `docs/motion-sound-touch.md`. One orchestrated moment per screen, tick, confirm and win sound cues, haptics on Android only, reduced motion respected.

## Fitness model (10 Dec 2026)

- FTP can now be proposed down as well as up. A nightly model (packages/core/src/fitness.ts) reads the 42- and 90-day outdoor power curves: 95% of the 20-min best, the 60-min best, and 95% of critical power from a 3-20 min work-time fit. CP and W′ are reported only when the fit is near the current FTP (efforts close to all-out). Durability is the best 5 or 20 min after about 1.5 h at FTP worth of work (5.4 kJ per watt of FTP).
- A lower FTP is proposed only when 2 or more of the last 4 threshold/VO2 key sessions failed (score under 70, or RPE 1.5 above expected) and no recent effort shows the current FTP, never on a red-readiness day, and by at most 5% at a time. Low outdoor numbers alone make the estimate "stale" (asks for a test), not lower. The rider always accepts or keeps.
- Gym work is logged in Hevy, which the app doesn't read. The morning check-in (legs, energy) and the off-bike routine stand in for it: readiness is the proxy for gym fatigue.

## Races in the season, tapers and block emphasis (10 Dec 2026)

- Tapers are counted in days back from the A race, not in whole weeks: 9 days for FTP, 10-mile TT and short climbs, 11 for the 25-mile TT, 12 for long climbs, 14 for the 50-mile TT, and 10 for sprint and road racing. Days left over after whole taper weeks start the taper part-way through the last loading week ("taper starts Tue"), riding at the taper's share of the time. Blocks under 6 weeks get no whole taper week, and blocks under 12 weeks get at most one.
- B races get a 3-day mini-taper: easy riding only, at most 70% of the time, and openers the day before (rule 15). A second A race gets 5 days at 60%. A C race changes nothing around it, but it counts as that day's key session.
- Blocks that roll on after the rider's block rotate their emphasis: extensive threshold, then VO2, then intensive threshold. Base weeks keep the goal's own keys. FTP and long-climb goals rotate both keys. TT goals keep race-pace Key B and rotate Key A. Short-climb and sprint goals keep their own block shape.

## Less AI, same plan quality (22 Dec 2026)

- Planning was about 99% of the AI spend, and most of it was a nightly call that chose one draft day. The rules already dosed, spaced and checked every session, so the routine work is now done by code: the nightly fill, missed or failed key sessions, readiness changes, swaps, time and gym changes, illness and the return from it (`packages/core/src/repair.ts`, `planWithRules` in `server/src/planner-ai.ts`).
- Claude is called for judgement only: once a week (Monday evening, retried to Wednesday if it fails) to design the whole of next week, for an empty plan, and when the goal, block or a race changes (at most once a day). Never while off or easing back. If it fails, the rules plan stands.
- The planner prompt is about a sixth of its old length: compact JSON, weekly history, no citations, no dosing detail. It isn't cached, since calls a week apart never read the cache back. One retry instead of two, and small faults are mended by code first.
- Chat replays the words of the last 12 turns, not old tool results. Debriefs call Haiku only for planned sessions, never while off or returning.
- Models stay as they are. Changing one needs evidence that it plans better, and that costs money to gather.

## Off sick or injured, and coming back (22 Dec 2026)

- An active flag means rest: nothing planned, nothing scored, no level lost, no nagging.
- Clearing it starts a graded return (`packages/core/src/returning.ts`, validator rule 17). Length depends on days off: 3-6 days, one week; 7-13, two; 14-27, three; 28 or more, four. Easy riding first, then one controlled threshold session held below the old level, then two. Volume is a share of a normal week in the block, not of free time. The shares are coaching practice (weak evidence), set to be cautious.
- The block moves on by the weeks lost. A race date never moves.
- Only the rider starts the return: through chat (the coach asks about medical clearance after a head injury, fracture, surgery, chest symptoms or fever, then shows a card to accept) or "I'm ready to ride" on Today. The app never says anyone is fit to ride.
- An FTP check is booked in place of one key session when recent riding can't say what FTP is, at least 28 days after the last, never while off or returning.
- Untracked hours set a starting fitness that moves with real riding from the first synced ride, instead of a fixed floor.

## Scoring and the weekly review (22 Dec 2026)

- A short or missed endurance or tempo ride costs half a level. A failed key session costs at most one. Extra easy time is penalised less than riding harder. Easy rides carry a power cap in the workout notes.
- Sunday evening's review (`packages/core/src/review.ts`) is worked out by rule: what happened, what it means, and at most one change, which goes through the normal swap when accepted.

## Separate riders (1 Jan 2027)

- Each rider has their own login, plan, rides, Intervals.icu key and worker run. One is the owner; the rest join with a one-time link the owner makes in Settings (14 days, one open at a time, only its hash is stored). Public sign-up stays off.
- Server code can't touch the database except through `RiderDb`, which filters every read and stamps every write with the rider. Row-level security does the same for the app, and the app can only write what a rider edits.
- Intervals.icu keys sit encrypted in Vault, readable by the server role only, and are never sent back to the app. The owner's stays in the function secrets. One Intervals.icu account per rider.
- The worker runs once a minute per rider, so one rider's bad key or slow night doesn't hold up another.
- Guests get no AI by default: no coach chat or written ride comments. Plans, scoring, repair and the weekly review are rules, so they work the same. The owner can allow up to a monthly cap, counted apart from their own.
- A guest can delete their account, which deletes every row and their key. Workouts already on their calendar stay.
- The owner can't see a guest's training in the app, but controls the database, and the app says so.
- Garmin and Wahoo differ only in wording and in which Intervals.icu switches are checked. Intervals.icu does the sending, about a week ahead.
- A guest can use their own Claude key (Settings, 1 Jan 2027). It is checked with a free call, kept encrypted in Vault, and comes before any allowance from the owner. It never falls back to the owner's key: at the guest's limit (£1 to £15 a month) or if it stops working, the plan carries on by rule. Spend on it is logged apart (`llm_usage.own_key`).

## Moving ahead in the plan (1 Jan 2027)

- A rider can say they're further on than the plan thinks ("I'm further on than this" on Plan) and choose a later week of their return, or a later week of the block (`packages/core/src/advance.ts`, `server/src/advance.ts`). It is their override, so the app warns and doesn't forbid, beyond the usual training rules.
- Two steps. Step 1: hours a week ridden but never recorded, and the week to be in. Step 2: the new fortnight against the present one, the first hard session, cautions, and a statement to tick. The server only confirms with the tick and the stamp of the exact preview shown.
- Unrecorded riding fills empty days at 45 TSS an hour and adds to fitness. A day with a real file is never estimated, so a late upload replaces its estimate.
- Today's ride and rides the rider chose stay. A block that counts back from a race keeps its weeks; only the return can be shortened. Nothing moves while ill or injured.
- Each move is kept in `plan_moves` and can be undone for 14 days. Undo restores the week and plans the fortnight afresh. The coach can't move the plan; it points to the button.

## Rider types, hours that build, and a return that's earned (2 Jan 2027)

- Riders choose a type (new to training, regular, committed, racer) and how fast to build (gentle, balanced, push). The app suggests a type from a typical good week of the last 16, so time off doesn't make a trained rider a beginner, and offers to move them up after six weeks if their riding has outgrown it. It asks as the app opens until answered. Until then the plan is as it was.
- The type sets hard sessions a week, the kind (new riders do controlled threshold work only), the starting levels and how fast fitness may climb (`packages/core/src/ridertype.ts`). The numbers are coaching judgement, with TrainingPeaks' ramp-rate bands as a guide.
- Free time is now the ceiling, not the target. Hours start from what the rider has really been riding and build by 5 to 10% a loading week, up to the time they have. Easier weeks are about 65% of the last loading week. The server works the hours out and the app reads them, so both show the same weeks; this week's figure is settled once.
- Riders' own changes keep the old limits: the type guides what's planned, and only the number of hard sessions is refused above it.
- Hard days don't bunch, for every rider: a ride with 20 minutes or more at tempo or harder moves to another day, or becomes easy, when it would sit beside another hard day.
- For three days after each week of a return the app asks how it went. Easy or about right: carry on. Tough: the week repeats. Something hurt: back a week. No answer carries on. A repeated light week also delays the block a week, unless there's a race. By rule, no AI.
