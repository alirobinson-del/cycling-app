-- Moving ahead in the plan: the rider says they're further on than it thinks (riding that was never
-- recorded) and picks the week to be in. Each move is kept so it can be undone.
alter table health_flags add column ramp_from date; -- the graded return counts from here, if moved ahead

create table plan_moves (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  made_on date not null,
  label text not null,
  ramp_moved boolean not null default false,
  ramp_from_before date,
  weeks int not null default 0 check (weeks between 0 and 30),
  block_id bigint references blocks on delete cascade,
  -- Riding the app never saw, as the rider put it. Counts towards fitness while the move stands.
  unrecorded_from date,
  unrecorded_to date,
  unrecorded_hours numeric(4,1) check (unrecorded_hours between 0 and 25),
  undone_at timestamptz,
  created_at timestamptz not null default now()
);
create index on plan_moves (user_id, id desc);
alter table plan_moves enable row level security;
create policy owner_read on plan_moves for select to authenticated using (user_id = auth.uid());
