# Going live: manual steps

Project: `cycling-coach`, ref `tqveswsbssbcwyvtqymn` (free organisation, London).
Steps already done:
- Initial schema applied, sign-ups off, your user invited.
- **Done by Claude on 26 Nov through the Management API:**
  - Vault secrets created, both newer migrations applied, `CRON_SECRET` set.
  - Profile, default week and FTP block seeded.
  - `job-worker` and `coach-chat` deployed.
- First live run: Opus planned 14 days on its second attempt (the first failed validation) for £0.145, and days 1–7 were written to Intervals.icu with no push errors.

- 26 Nov: `main` fast-forwarded to the app branch; Vercel serves https://cycling-app-lac.vercel.app from `main`. Supabase auth Site URL and redirect list set to that address through the Management API.

**Only step 6 remains** (sign in on the iPhone). Steps 1–3 below are kept for reference, in case you ever need to redo them.

## 1. Second migration (Supabase SQL Editor, about 2 min)
1. Create two Vault secrets. Run this once, choosing your own long random string for the second (a password manager can generate one):
   ```sql
   select vault.create_secret('https://tqveswsbssbcwyvtqymn.supabase.co', 'project_url');
   select vault.create_secret('PASTE-A-LONG-RANDOM-STRING', 'cron_secret');
   ```
2. Paste and run `supabase/migrations/20261126000000_server_state_and_schedule.sql`. It adds the server's state table and schedules the job worker every minute.
3. Paste and run `supabase/migrations/20261127000000_coach_proposals.sql`. It adds the coach's proposals table.

## 2. Edge Function secrets (Dashboard → Edge Functions → Secrets)
- `INTERVALS_API_KEY`: your Intervals.icu key.
- `CRON_SECRET`: the same random string as the Vault secret above.
- `ANTHROPIC_API_KEY`: optional. Without it the plan uses standard weeks; with it, Claude designs them.

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to functions automatically.

## 3. Deploy the job worker (on your Mac, once)
```bash
brew install supabase/tap/supabase
git clone <your repo> && cd cycling-app && git checkout claude/cycling-training-app-design-9ekyj2
npm ci
supabase login
npm run deploy:functions
```
This builds and deploys three functions:
- `job-worker`, which pg_cron calls with `CRON_SECRET`;
- `coach-chat`, which the app calls. It checks your sign-in itself;
- `account`, for invites, connecting Intervals.icu and the rider list.

All have Supabase's JWT gate off, because each does its own check.

Check it: Dashboard → Edge Functions → job-worker → Logs. Within a minute or two you should see runs, and `planned_sessions` should fill with 14 days after the first planning run (from 03:00 UK time, or straight away if it's later in the day).

## 4. Host the app on Vercel (free)
1. vercel.com → Add New → Project → import the GitHub repo, on branch `claude/cycling-training-app-design-9ekyj2`.
2. Leave the settings as they are; `vercel.json` sets the install, build and output folder. No environment variables are needed, because the public Supabase values are in `apps/web/.env.production`.
3. Deploy, and note the URL (e.g. `https://cycling-app-xyz.vercel.app`).

## 5. Let sign-in links return to the app (Supabase → Authentication → URL Configuration)
- **Site URL:** your Vercel URL.
- **Redirect URLs:** add the same URL.

## 6. On your iPhone
Open the Vercel URL in Safari → sign in with the emailed link → Share → **Add to Home Screen**.

## Separate riders (1 Jan 2027, done)
Order matters when redoing this: `20270101000000_separate_riders.sql`, then deploy `job-worker`, `coach-chat` and `account`, then `20270101000001_drop_rider_defaults.sql`. Own Claude keys: run `20270101000002_own_claude_key.sql` before deploying the functions. A copy of every table from just before is in the database schema `backup_20270101` (not reachable through the app); drop it once it's no longer wanted.

`server/test/two-riders.test.ts` proves riders are kept apart. It needs a throwaway Postgres with the migrations applied and PostgREST in front of it: set `COACH_TEST_PG`, `COACH_TEST_REST` and `COACH_TEST_JWT_SECRET`. Without them it is skipped. Never point it at the live database: it deletes every user.
