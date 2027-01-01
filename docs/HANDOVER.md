# Handover brief (for the next session)

Branch: `claude/cycling-training-app-design-9ekyj2`. Read `docs/decisions.md`, then the spec `docs/superpowers/specs/2026-11-18-cycling-coach-design.md` (approved), then the build plan `docs/superpowers/plans/2026-11-18-cycling-coach-build-plan.md`.

## Done
- Research: `reports/Cycling training app evidence review.md` (notes in `research_notes/`).
- Mockups (dark, data-rich, with motion and sound): https://claude.ai/artifact/Cd1qy4tdG6KVRc9uem9N7M. Motion, sound and touch rules are in `docs/motion-sound-touch.md`.
- `packages/core` (pure TypeScript, 102 tests, run with `npm run check`):
  - `library.ts`: 18 sessions with sources
  - `workout.ts`: Intervals.icu compiler and parser with round-trip check
  - `skeleton.ts`: block builder
  - `validator.ts`: rules 1–14
  - `analysis.ts`: rep matching, execution score, bests, decoupling, plausibility
- `supabase/migrations/20261118000000_initial_schema.sql`: written and checked on 25 November against Postgres 16, with stubs for `auth` and pg_cron removed: 25 tables and 22 policies, and RLS tested. The rider sees only their own rows and can't write `planned_sessions` or `jobs`. **Not yet applied to Supabase.**

- M0b spike done: see `docs/spike-results.md`. The Bolt received a compiled workout. Ali is on the Intervals.icu free plan, so older history won't import.
- `packages/core/src/planner.ts`: deterministic default weeks and the 14-day horizon. Every goal and week type passes the validator (113 tests).
- `apps/web`: React + Vite PWA with Today, Plan (14 days, catalogue, setup, my week, events), sample Debrief, Coach (placeholder until M3) and Progress. State is on the device until Supabase. Preview: https://claude.ai/artifact/3j8oqGjpqJswEz6X8tErWL

- `server/`: runtime-agnostic server logic, all tested (132 tests in total):
  - Intervals.icu client with rate limit and retries
  - `commitPlanChange`: validate, compile and round-trip, upsert committed days only, never delete a committed workout (it is overwritten with an optional spin instead), stale-proposal check
  - Store interface and MemoryStore
  - Job runner with backoff
  - Jobs: `poll-activities`, `analyse`, `debrief` (facts-only for now) and `plan-horizon`

  `scripts/dry-run.ts` runs the jobs against real Intervals.icu data without writing anything: `NODE_USE_ENV_PROXY=1 npx tsx scripts/dry-run.ts`.
  To deploy: add a `SupabaseStore` implementing `Store`, and thin Deno entrypoints in `supabase/functions/*` bundled with esbuild, because core uses extensionless imports.

- AI planner (`server/src/planner-ai.ts`, `server/src/anthropic.ts`):
  - Opus 5.5 with structured JSON output (session id enum, params as name/value pairs).
  - Cached system prompt containing the rules and the session library.
  - Server-side refusal fallback.
  - Validator failures go back to Claude for 2 retries, then the default week is used.
  - Reasons may only contain numbers from placeholders or the chosen session.
  - Usage and cost are logged, and planning falls back to default weeks at £18 month-to-date.
  - The `plan-horizon` job uses it when `deps.llm` is set: full re-plan when the horizon is empty or `payload.full` is set, otherwise it only fills the new day(s).
  - Tested with a fake LLM. **Not yet run against the real API**, because there's no Anthropic key yet.

- Supabase project `tqveswsbssbcwyvtqymn`: initial schema applied by Ali (verified on 26 Nov through REST: tables present, sign-ups off, anonymous writes refused by RLS).
- Deploy package:
  - `SupabaseStore`, `loadRider`, and `handleWorker`, which enqueues work in London time behind a cron secret.
  - The Deno bundle (`npm run build:functions`) has been checked to boot.
  - Second migration: the `app_state` table and the pg_cron schedule.
  - `vercel.json` for hosting.
  - The web app signs in by magic link, saves settings to Supabase, and shows the server's committed plan when there is one.
- **Manual go-live steps for Ali: `docs/DEPLOY.md`.** The connector in this session still can't see the free organisation.

- Coach chat (M3):
  - `server/src/coach.ts`: Sonnet 5.5 with tools (`get_plan`, `get_recent_rides`, `get_fitness`, `propose_change`, `flag_health`).
  - Proposals are validated before the rider sees them, and Accept goes through `commitPlanChange` with the stale-plan check.
  - A number checker flags figures not found in the data.
  - `coach-handler.ts` provides the HTTP side: the JWT check, the £15/£18 spend cap, and verbatim history in `chat_messages`.
  - The web Coach screen calls it.
  - Migration `20261127000000_coach_proposals.sql`.
  - Tested with a scripted model; **not run against the real API yet**.

- **Live since 26 Nov.** Supabase is managed from this environment through a personal access token saved for `api.supabase.com`: SQL through `/v1/projects/{ref}/database/query`, deploys through `/v1/projects/{ref}/functions/deploy?slug=...`. The cron secret is in Vault and in the function secrets. Remaining for Ali: Vercel and Supabase URL config (`docs/DEPLOY.md` steps 4–6).

- 22 Dec 2026: AI calls cut to one a week plus goal changes, graded return from illness or injury (chat card and Today), FTP checks, fairer scoring, weekly review, simpler Today and Plan. See the last three sections of `docs/decisions.md`. Anything above that says Claude plans nightly or gets 2 retries is superseded.

- 1 Jan 2027: separate invited riders, each with their own account, key and data, and Garmin support. See "Separate riders" in `docs/decisions.md` and `docs/DEPLOY.md`.

## Next steps, in order
1. Supabase project `cycling-coach` is in Ali's new **free** organisation (eu-west-2). Find it with `list_organizations` / `list_projects`, and wait for `ACTIVE_HEALTHY`.
   - Do **not** create projects in "alirobinson-del's Org", which is on the Pro plan and billed.
2. Apply the migration and fix any SQL errors.
3. Set up magic-link auth for Ali's email (ask Ali; don't hard-code it).
4. M0b spike (build plan): ask for the Intervals.icu API key with `request_credential` for host `intervals.icu` (basic auth, username `API_KEY`). Write `scripts/spike.ts` and record the results in `docs/spike-results.md`.
5. Then M1: jobs and scheduler, poll, nightly sync, PWA shell.

## Standing rules
- Ali approved (26 Nov) committing finished, tested work straight to `main` for this project as well as the feature branch. Vercel deploys from `main`.
- Never read the Strava API. A Strava MCP connector is attached to the session, but the app must not use it. This is Strava API policy s.5.3/5.16, spec section 3.
- Every write to the Intervals.icu calendar goes through `commitPlanChange`, and every chat change needs Accept.
- Write in British English with no em dashes. Ali likes being challenged and wants decisions offered as labelled options.
