# Design decisions log

Decisions agreed so far, in order. Evidence lives in `reports/Cycling training app evidence review.md`.

## Product
- Single user (Ali). Installable phone web app (PWA).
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
