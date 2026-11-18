-- Initial schema (spec section 5). Single user, but every row is owned and RLS-protected.

create extension if not exists pg_cron;

create type week_type as enum ('base', 'build', 'specialty', 'recovery', 'taper', 'race');
create type slot_kind as enum ('morning', 'evening', 'commute');
create type horizon_state as enum ('committed', 'draft');
create type delivery_state as enum ('planned', 'on_bolt', 'not_on_bolt', 'unknown');
create type session_status as enum ('planned', 'done', 'missed', 'swapped');
create type goal_kind as enum ('ftp', 'tt10', 'tt25', 'tt50', 'short_climb', 'long_climb', 'sprint_crit_road');
create type event_kind as enum ('race', 'group_ride');
create type job_status as enum ('queued', 'running', 'done', 'failed');

create table profile (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  ftp_w integer not null check (ftp_w between 100 and 600),
  ftp_source text not null default 'manual',
  weight_kg numeric(5,1) not null check (weight_kg between 40 and 150),
  max_hr integer check (max_hr between 120 and 230),
  tz text not null default 'Europe/London',
  sound_on boolean not null default true,
  updated_at timestamptz not null default now()
);

create table ftp_history (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  ftp_w integer not null,
  source text not null,          -- manual, eftp_accepted, test
  evidence jsonb,
  effective_from date not null,
  created_at timestamptz not null default now()
);

create table availability_template (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),   -- 0 = Monday
  max_minutes integer not null check (max_minutes between 0 and 600),
  commute_available boolean not null default false,
  commute_minutes_each_way integer,
  commute_max_extension integer,
  notes text,
  primary key (user_id, weekday)
);

create table availability_override (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  max_minutes integer not null check (max_minutes between 0 and 600),
  commute_available boolean,
  commute_minutes_each_way integer,
  commute_max_extension integer,
  source text not null default 'ui',   -- ui, chat
  primary key (user_id, date)
);

create table gym_days (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  weekday smallint check (weekday between 0 and 6),
  date date,
  type text not null check (type in ('heavy_legs', 'upper_body')),
  time text not null check (time in ('morning', 'evening')),
  check ((weekday is null) <> (date is null))
);

create table health_flags (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('ill', 'injured', 'pain')),
  note text,
  started_at date not null,
  cleared_at date
);

create table goals (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind goal_kind not null,
  target_value numeric,
  target_date date,
  created_at timestamptz not null default now()
);

create table events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  kind event_kind not null,
  name text not null,
  priority text not null check (priority in ('A', 'B', 'C', 'key', 'train_through')),
  expected_minutes integer not null,
  expected_tss integer not null,
  recurring_template_id bigint,
  notes text,
  check ((kind = 'race' and priority in ('A','B','C')) or (kind = 'group_ride' and priority in ('key','train_through')))
);

create table blocks (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  goal_id bigint not null references goals on delete cascade,
  start_date date not null,
  weeks smallint not null,
  hours numeric(4,1) not null,
  status text not null default 'active' check (status in ('active', 'complete', 'abandoned'))
);

create table block_weeks (
  block_id bigint not null references blocks on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  week_no smallint not null,
  start_date date not null,
  week_type week_type not null,
  target_hours numeric(4,1) not null,
  key_default smallint not null,
  primary key (block_id, week_no)
);

create table default_weeks (
  id bigint generated always as identity primary key,
  week_type week_type not null,
  goal_kind goal_kind not null,
  sessions jsonb not null,
  unique (week_type, goal_kind)
);

create table planned_sessions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  slot slot_kind not null,
  library_id text not null,
  params jsonb not null default '{}',
  reason text not null,
  is_key boolean not null,
  horizon_state horizon_state not null default 'draft',
  external_id text not null,
  intervals_event_id bigint,
  delivery delivery_state not null default 'planned',
  status session_status not null default 'planned',
  updated_at timestamptz not null default now(),
  unique (user_id, external_id)
);
create index on planned_sessions (user_id, date);

create table activities (
  intervals_id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  start_utc timestamptz not null,
  duration_s integer not null,
  tss numeric,
  np_w integer,
  intensity numeric,
  is_commute boolean not null default false,
  has_power boolean not null,
  summary jsonb not null
);
create index on activities (user_id, start_utc desc);

create table activity_analysis (
  activity_id text primary key references activities on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  planned_session_id bigint references planned_sessions on delete set null,
  facts jsonb not null,
  execution_score smallint check (execution_score between 0 and 100),
  flags text[] not null default '{}'
);

create table debriefs (
  activity_id text primary key references activities on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  verdict jsonb not null,
  model text not null,
  created_at timestamptz not null default now()
);

create table rpe (
  activity_id text primary key references activities on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  value smallint not null check (value between 1 and 10)
);

create table chat_threads (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  seed_summary text,
  created_at timestamptz not null default now()
);

create table chat_messages (
  id bigint generated always as identity primary key,
  thread_id bigint not null references chat_threads on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content jsonb not null,
  unmatched_numbers text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table coach_memory (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  text text not null,
  kind text not null,
  source_message_id bigint references chat_messages on delete set null,
  active boolean not null default true
);

create table plan_changes (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  before jsonb,
  after jsonb not null,
  reason text not null,
  rule text,
  approved_by text not null check (approved_by in ('rider', 'rider_external', 'auto_rule', 'planner')),
  created_at timestamptz not null default now()
);

create table predictions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  block_id bigint not null references blocks on delete cascade,
  made_at timestamptz not null default now(),
  metric text not null,
  low numeric not null,
  high numeric not null,
  actual numeric
);

create table rewards (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null,
  earned_at timestamptz not null default now(),
  details jsonb not null default '{}'
);

create table llm_usage (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users on delete cascade,
  route text not null,
  model text not null,
  input_tokens integer not null,
  output_tokens integer not null,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  cost_gbp numeric(8,4) not null,
  created_at timestamptz not null default now()
);

create table jobs (
  id bigint generated always as identity primary key,
  kind text not null,
  payload jsonb not null default '{}',
  status job_status not null default 'queued',
  attempts smallint not null default 0,
  run_after timestamptz not null default now(),
  last_error text,
  dedupe_key text unique,
  created_at timestamptz not null default now()
);
create index on jobs (status, run_after);

create table push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint text not null unique,
  keys jsonb not null,
  created_at timestamptz not null default now()
);

-- Row-level security: the signed-in rider sees only their rows. Jobs, default_weeks and
-- llm_usage are server-only (no policies, so only the service role can touch them).
do $$
declare t text;
begin
  foreach t in array array[
    'profile','ftp_history','availability_template','availability_override','gym_days','health_flags',
    'goals','events','blocks','block_weeks','planned_sessions','activities','activity_analysis','debriefs',
    'rpe','chat_threads','chat_messages','coach_memory','plan_changes','predictions','rewards','push_subscriptions'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy owner_all on %I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

alter table jobs enable row level security;
alter table default_weeks enable row level security;
alter table llm_usage enable row level security;

-- Planned events reach Intervals.icu only via the commit Edge Function (service role).
-- The browser may read planned_sessions but never write them directly.
drop policy owner_all on planned_sessions;
create policy owner_read on planned_sessions for select to authenticated using (user_id = auth.uid());
drop policy owner_all on plan_changes;
create policy owner_read on plan_changes for select to authenticated using (user_id = auth.uid());
