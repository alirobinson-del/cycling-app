-- Readiness and cadence (goal-plans report, P1): the rider's birth year sets the default recovery
-- cadence (4+1 under 40, 3+1 for 40-49, 2+1 from 50). Readiness itself comes from Intervals.icu
-- wellness (HRV, sleep, soreness, mood...) and key-session outcomes, stored as cursor:readiness.
alter table profile add column if not exists birth_year int check (birth_year between 1920 and 2015);
