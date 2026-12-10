-- Fitness model (platform comparison, gap 2): an FTP estimate that can go down as well as up,
-- critical power and W′ from the outdoor power curve, and durability from long rides. One row a
-- day, so the trend (and later, projections against outcomes) can be shown.
create table if not exists fitness_estimates (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  ftp_w integer not null,
  ftp_estimate integer,
  cp_w integer,
  w_prime_j integer,
  durability_pct smallint,
  direction text not null check (direction in ('up', 'down', 'hold', 'stale')),
  evidence jsonb not null default '[]',
  primary key (user_id, date)
);
alter table fitness_estimates enable row level security;
drop policy if exists owner_read on fitness_estimates;
create policy owner_read on fitness_estimates for select to authenticated using (user_id = auth.uid());

-- The model can propose a lower FTP (key sessions failing at today's targets).
alter table ftp_suggestions drop constraint if exists ftp_suggestions_source_check;
alter table ftp_suggestions add constraint ftp_suggestions_source_check check (source in ('test', 'effort', 'model'));
