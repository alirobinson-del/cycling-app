-- "Done it" marks from the app, so the server can tell "rode but didn't sync" from "didn't ride".
create table ride_marks (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  rpe smallint check (rpe between 1 and 10),
  marked_at timestamptz not null default now(),
  alerted boolean not null default false,
  primary key (user_id, date)
);
alter table ride_marks enable row level security;
create policy owner_all on ride_marks for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
alter table profile add column if not exists weight_confirmed_at timestamptz;
