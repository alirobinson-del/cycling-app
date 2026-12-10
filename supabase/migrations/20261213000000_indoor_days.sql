-- Days the rider will ride indoors on the trainer (weather, light, time): the plan avoids road-only
-- formats there and the workout goes to Intervals.icu as a virtual ride, so it reaches the trainer in ERG.
create table indoor_days (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  primary key (user_id, date)
);
alter table indoor_days enable row level security;
create policy owner_all on indoor_days for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Whether each planned session was sent as an indoor (virtual) ride, so a day moved indoors or back
-- out is sent again to the right device.
alter table planned_sessions add column indoor boolean not null default false;
