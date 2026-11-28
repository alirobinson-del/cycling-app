-- Progression levels per energy system, and how each session moved them.
create table progression (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  levels jsonb not null,
  updated_at timestamptz not null default now()
);
create table progression_log (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  system text not null,
  activity_id text,
  session text,
  session_level numeric not null,
  before numeric not null,
  after numeric not null,
  score smallint,
  rpe smallint,
  created_at timestamptz not null default now(),
  primary key (user_id, date, system)
);
alter table progression enable row level security;
alter table progression_log enable row level security;
create policy owner_read on progression for select to authenticated using (user_id = auth.uid());
create policy owner_read on progression_log for select to authenticated using (user_id = auth.uid());
