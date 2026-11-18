# Build plan: personal AI cycling coach

Spec: `docs/superpowers/specs/2026-11-18-cycling-coach-design.md` (approved 18 November 2026)
Each milestone ends with something Ali can use or check, and nothing moves on until its acceptance checks pass.

## Repository layout

```
apps/web/                 React + Vite + TypeScript PWA (Vercel)
packages/core/            Pure TypeScript, no I/O: types, session library, metrics,
                          skeleton, validator, workout compiler, projection, rewards.
                          Runs in Node (tests), the browser and Deno (Edge Functions).
supabase/migrations/      SQL schema, RLS policies, pg_cron schedules
supabase/functions/       Edge Functions (Deno), importing packages/core
  _shared/                intervals client, claude client, commitPlanChange, jobs
evals/                    Claude eval scenarios and runner
docs/                     spec, decisions, plan, research
```

**Rule from the spec:** only `supabase/functions/_shared/commit.ts` imports the Intervals.icu write helper, and a lint rule enforces it.

## Who does what

- **Ali:** creates the accounts and secrets (Supabase project in an EU region, Vercel, Anthropic API key, Intervals.icu API key), pairs the Bolt to Intervals.icu, turns on Wahoo "Upload planned workouts", and uploads the Strava bulk export to Intervals.icu. Keys go into Supabase secrets through the CLI and never into chat or the repo.
- **Claude Code:** everything else, on branch `claude/cycling-training-app-design-9ekyj2`, one PR per milestone.

## M0a: offline foundations (no accounts needed)

1. Monorepo with npm workspaces, TypeScript strict mode, ESLint, Prettier and Vitest.
2. GitHub Actions CI running typecheck, lint and tests on every push.
3. `packages/core` domain types: Session, LibraryEntry, PlannedDay, Horizon, SkeletonWeek, Event, GymDay, HealthFlag, ActivityFacts.
4. **Workout compiler:** session to Intervals.icu workout text (%FTP steps, repeats, cues), a parser, and a load estimate. Tests run the round trip.
5. Session library v1 as JSON, with schema validation in tests.

**Acceptance:** CI is green, and compiler round trips pass for every library entry.

## M0b: spike (needs Ali's keys)

1. Supabase project, the schema migration for spec section 5, row-level security, and magic-link auth for one email.
2. Intervals.icu client with rate limiting and retries, plus a CLI script `scripts/spike.ts` that:
   - lists the last 30 activities and confirms Bolt rides arrive in full (not Strava stubs);
   - writes one test workout with `external_id`, edits it, and checks whether it updates or duplicates on the Bolt (Ali checks the Bolt);
   - looks for any Wahoo delivery status on the event;
   - tests webhook delivery with a personal API key;
   - writes the commute field on one activity.
3. Times one Opus 5.5 call with a full re-plan prompt and one 6-step chat turn inside an Edge Function.
4. Updates the spec with the results: delivery wording, webhook or poll, and any timing fallback.

**Acceptance:** the spike report is in `docs/spike-results.md`, and the spec is updated to match.

## M1: read-only coach

1. `poll-activities`, `sync-nightly`, the `jobs` table, `job-worker`, and an hourly scheduler that runs jobs in Europe/London time.
2. **Metrics engine:** zones, rep matching (laps first, auto-detected efforts as fallback), execution score, decoupling, bests, plausibility guards.
3. Facts-only debrief card. No Claude yet.
4. PWA shell with the Today and Debrief screens from the mockups, auth, offline Today, and the motion, sound and touch spec.

**Acceptance:** a real ride appears on Debrief within 10 minutes of reaching Intervals.icu, with correct reps and score, checked against Intervals.icu by Ali.

## M2: plan engine (first real block starts)

1. Skeleton generator: goal types, short-runway rules, recovery and taper weeks, the hours table.
2. **Validator:** all 14 rules, checked on calendar weeks and rolling 7-day windows. Tests include a pass and a fail case for every rule, plus the recovery-to-loading and taper edge cases.
3. Default week templates, validated in CI.
4. `commitPlanChange`: validate, compile, round trip, upsert, then log.
5. `plan-horizon`: the nightly one-day fill and the full re-plan, using Opus 5.5 structured output with a validator retry loop.
6. Plan catalogue, plan setup and a 14-day Plan screen with committed and draft styling. Easier, harder, shorter and longer swaps through `commitPlanChange`.
7. Events: races A/B/C and group rides (key or train-through), including recurring ones.
8. `llm_usage` logging and the spend cap.

**Acceptance:**
- An FTP block is built and days 1–7 appear on the Bolt.
- A key group ride added mid-week re-plans around it.
- No commit happens without validation (a test proves it).
- Measured Claude cost is recorded.

## M3: adaptation and chat

1. `adapt` triggers from the spec's table: missed and failed sessions, form thresholds, the health freeze, and "I'm cleared".
2. `coach-chat` on Sonnet 5.5 with read tools and `propose_change`. Change cards with Accept, which re-validates against the current plan.
3. The number checker for chat, and number placeholders for debrief and plan reasons.
4. Claude-written debrief verdict on Haiku 5.5, plus the RPE input.
5. Memory screen and the "Remember this?" chip.

**Acceptance:**
- 25 eval scenarios pass.
- In a week of real use there are no unmatched numbers, or each one is explained.
- Every chat change went through Accept.

## M4: progress and rewards

Projection and the predictions log, FTP acceptance flow, streaks, badges, PB events and cues, and the Progress screen.

**Acceptance:** Progress matches Intervals.icu figures, and the badges and streak behave as the spec says (a rest day never breaks the streak).

## M5: hardening

1. The failure paths in spec section 9, each with a test.
2. Web push notifications.
3. Playwright smoke tests at 390 × 844, plus reduced-motion and touch-target checks.
4. DST tests.

**Acceptance:** all section 9 rows are tested, and the app runs for two weeks without Ali having to fix anything by hand.
