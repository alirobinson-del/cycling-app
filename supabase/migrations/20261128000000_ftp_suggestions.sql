-- FTP suggestions from tests or strong efforts (spec 4.9): the rider accepts before anything changes.
create table if not exists ftp_suggestions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  ftp_w integer not null check (ftp_w between 100 and 600),
  previous_w integer not null,
  source text not null check (source in ('test', 'effort')),
  activity_id text,
  evidence jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'accepted', 'dismissed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
alter table ftp_suggestions enable row level security;
create policy owner_read on ftp_suggestions for select to authenticated using (user_id = auth.uid());
