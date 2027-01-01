-- Separate riders: each has their own account, data, Intervals.icu key and worker run.

-- One row per rider. Server-written; a rider can read their own.
create table riders (
  user_id uuid primary key references auth.users on delete cascade,
  is_owner boolean not null default false,
  name text not null default '',
  athlete_id text unique,                        -- one rider per Intervals.icu account
  device text not null default 'wahoo' check (device in ('wahoo', 'garmin')),
  ai_cap_gbp numeric(6,2) not null default 0,    -- a month; 0 = no AI. The owner has the app's own caps.
  key_secret uuid,                               -- Vault id of their Intervals.icu key
  created_at timestamptz not null default now()
);
create unique index riders_one_owner on riders (is_owner) where is_owner;
alter table riders enable row level security;
create policy owner_read on riders for select to authenticated using (user_id = auth.uid());
insert into riders (user_id, is_owner) select user_id, true from profile order by updated_at limit 1;

-- One-time invites: only a hash of the code is kept.
create table invites (
  id bigint generated always as identity primary key,
  code_hash text not null unique,
  name text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table invites enable row level security;

-- Intervals.icu keys live encrypted in Vault; only the server role can set or read one.
create function set_rider_key(p_user uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  select key_secret into sid from public.riders where user_id = p_user for update;
  if not found then raise exception 'no such rider'; end if;
  if sid is null then
    sid := vault.create_secret(p_key, 'rider_key_' || p_user::text);
    update public.riders set key_secret = sid where user_id = p_user;
  else
    perform vault.update_secret(sid, p_key);
  end if;
end $$;
create function get_rider_key(p_user uuid) returns text
language sql security definer set search_path = '' as $$
  select s.decrypted_secret from public.riders r join vault.decrypted_secrets s on s.id = r.key_secret where r.user_id = p_user
$$;
create function drop_rider_key() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where id = old.key_secret;
  return old;
end $$;
create trigger drop_rider_key after delete on riders for each row when (old.key_secret is not null) execute function drop_rider_key();
revoke all on function set_rider_key(uuid, text), get_rider_key(uuid), drop_rider_key() from public, anon, authenticated;
grant execute on function set_rider_key(uuid, text), get_rider_key(uuid) to service_role;

-- Server state and jobs belong to a rider. The default covers the gap until the new functions are
-- live; 20270101000001 drops it.
alter table app_state add column user_id uuid references auth.users on delete cascade;
alter table jobs add column user_id uuid references auth.users on delete cascade;
update app_state set user_id = (select user_id from riders where is_owner);
update jobs set user_id = (select user_id from riders where is_owner);
delete from app_state where user_id is null;
delete from jobs where user_id is null;
alter table app_state alter column user_id set not null, drop constraint app_state_pkey, add primary key (user_id, key);
alter table jobs alter column user_id set not null, drop constraint jobs_dedupe_key_key, add unique (user_id, dedupe_key);
create index on jobs (user_id, status, run_after);
do $$
declare o uuid := (select user_id from riders where is_owner);
begin
  if o is not null then
    execute format('alter table app_state alter column user_id set default %L', o);
    execute format('alter table jobs alter column user_id set default %L', o);
  end if;
end $$;

-- The app only writes what the rider edits; everything the server works out is read-only to it.
do $$
declare t text;
begin
  foreach t in array array['activities', 'activity_analysis', 'debriefs', 'chat_threads', 'chat_messages', 'coach_memory',
    'block_weeks', 'predictions', 'rewards', 'wellness_checkins', 'ftp_history', 'availability_override', 'cross_training'] loop
    execute format('drop policy owner_all on %I', t);
    execute format('create policy owner_read on %I for select to authenticated using (user_id = auth.uid())', t);
  end loop;
end $$;
create policy owner_update on cross_training for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
-- A row may only point at the rider's own rows.
drop policy owner_all on blocks;
create policy owner_all on blocks for all to authenticated using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from goals g where g.id = goal_id and g.user_id = auth.uid()));
drop policy owner_all on rpe;
create policy owner_all on rpe for all to authenticated using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from activities a where a.intervals_id = activity_id and a.user_id = auth.uid()));

-- Every minute, one worker run per rider, so one rider's failure or slow night never touches another's.
select cron.unschedule('job-worker') where exists (select 1 from cron.job where jobname = 'job-worker');
select cron.schedule('job-worker', '* * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/job-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := jsonb_build_object('rider', r.user_id),
    timeout_milliseconds := 5000
  ) from riders r join profile p using (user_id) where r.is_owner or r.key_secret is not null;
$$);
