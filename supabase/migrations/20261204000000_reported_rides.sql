-- "I did something else": what the rider actually rode, when it wasn't the planned session.
alter table ride_marks add column if not exists kind text check (kind in ('easy', 'tempo', 'threshold', 'vo2', 'sprints', 'race'));
alter table ride_marks add column if not exists minutes integer check (minutes between 0 and 600);
