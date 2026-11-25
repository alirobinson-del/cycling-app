-- Coach chat proposals (spec 4.7): every plan change from chat is a proposal the rider accepts.
create table if not exists proposals (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  thread_id bigint references chat_threads on delete cascade,
  summary text not null,
  plan jsonb not null,            -- the full proposed horizon (validated when made)
  changed_dates text[] not null,
  expected_before jsonb not null, -- the stored plan it was made against (stale check on accept)
  status text not null default 'pending' check (status in ('pending', 'accepted', 'kept', 'stale', 'failed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
alter table proposals enable row level security;
create policy owner_read on proposals for select to authenticated using (user_id = auth.uid());
