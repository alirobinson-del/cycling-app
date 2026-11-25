-- Server state and the job schedule (spec 3). Run after the initial schema.

-- Key/value state for the server (e.g. the activity polling cursor). Server-only.
create table if not exists app_state (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table app_state enable row level security;

create extension if not exists pg_net;

-- Every minute, call the job-worker Edge Function. It runs queued jobs and enqueues the
-- 10-minute ride check and the 03:00 (Europe/London) planning run itself.
-- Needs two Vault secrets, created once in the SQL editor:
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('<a long random string>', 'cron_secret');
-- and the same cron_secret value saved as the Edge Function secret CRON_SECRET.
select cron.unschedule('job-worker') where exists (select 1 from cron.job where jobname = 'job-worker');
select cron.schedule(
  'job-worker',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/job-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
  $$
);
