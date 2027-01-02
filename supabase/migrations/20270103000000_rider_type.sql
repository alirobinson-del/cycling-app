-- Rider types: how much training the plan may ask for, and how fast it builds. Null = not chosen yet,
-- and the plan stays as it was.
alter table profile
  add column rider_type text check (rider_type in ('new', 'regular', 'committed', 'racer')),
  add column approach text check (approach in ('gentle', 'balanced', 'push')),
  add column rider_type_set_on date;

-- How each week of a return to training went, in the rider's own words (one tap).
create table return_checks (
  user_id uuid not null references auth.users on delete cascade,
  week_end date not null,
  answer text not null check (answer in ('easy', 'right', 'tough', 'hurt')),
  made_on date not null,
  changed boolean not null default false, -- the plan was eased because of it
  created_at timestamptz not null default now(),
  primary key (user_id, week_end)
);
alter table return_checks enable row level security;
create policy owner_read on return_checks for select to authenticated using (user_id = auth.uid());
