-- Non-bike training and readiness inputs (platform comparison, gap 1).
--
-- gym_days becomes the rider's non-bike sessions in general: strength, runs, swims, hikes. Each
-- says how hard it is on the legs (heavy, moderate, light), which decides how close hard riding
-- can sit to it, and can apply only for part of the season (valid_from / valid_until), so a
-- winter heavy-legs block can give way to maintenance strength in spring without re-entering it.
alter table gym_days drop constraint if exists gym_days_type_check;
alter table gym_days add constraint gym_days_type_check check (type in ('heavy_legs', 'upper_body', 'other'));
alter table gym_days
  add column if not exists kind text not null default 'strength' check (kind in ('strength', 'run', 'swim', 'hike', 'other')),
  add column if not exists leg_load text check (leg_load in ('heavy', 'moderate', 'light')),
  add column if not exists minutes smallint check (minutes between 5 and 600),
  add column if not exists label text,
  add column if not exists valid_from date,
  add column if not exists valid_until date;
update gym_days set leg_load = case when type = 'heavy_legs' then 'heavy' else 'light' end where leg_load is null;

-- Non-bike sessions Intervals.icu synced (WeightTraining, Run, Swim...). Their effort and how
-- they hit the legs feed the plan: an unplanned heavy gym session keeps the next day easy.
create table if not exists cross_training (
  intervals_id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  start_local timestamp,
  sport text not null,
  minutes integer not null,
  load numeric,
  rpe smallint check (rpe between 1 and 10),
  leg_load text check (leg_load in ('heavy', 'moderate', 'light'))
);
create index if not exists cross_training_user_date on cross_training (user_id, date desc);

-- The morning check-in in the app (1-4, as Intervals.icu: 3-4 poor). It fills in when no
-- wellness reaches Intervals.icu, and wins over it on the same day.
create table if not exists wellness_checkins (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  sleep smallint check (sleep between 1 and 4),
  soreness smallint check (soreness between 1 and 4),
  fatigue smallint check (fatigue between 1 and 4),
  stress smallint check (stress between 1 and 4),
  motivation smallint check (motivation between 1 and 4),
  created_at timestamptz not null default now(),
  primary key (user_id, date)
);

do $$
declare t text;
begin
  foreach t in array array['cross_training', 'wellness_checkins'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists owner_all on %I', t);
    execute format('create policy owner_all on %I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;
