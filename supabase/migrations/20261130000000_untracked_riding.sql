-- Riding that never reached Intervals.icu (e.g. Wahoo sync gaps): hours a week, until a date.
alter table profile add column if not exists untracked_hours numeric check (untracked_hours between 0 and 30);
alter table profile add column if not exists untracked_until date;
