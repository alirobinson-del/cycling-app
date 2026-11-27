-- Time available on one specific date, overriding the weekly template (set from Today or Plan).
create table availability_overrides (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  max_minutes integer not null check (max_minutes between 0 and 600),
  primary key (user_id, date)
);
alter table availability_overrides enable row level security;
create policy owner_all on availability_overrides for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
