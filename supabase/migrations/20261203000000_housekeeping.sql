-- Housekeeping: tables that grow with every minute of use.
-- cron.job_run_details gets a row per cron run (about 1,440 a day); jobs about 150 a day.
-- Finished jobs are kept 30 days (longer than any dedupe window the worker relies on: the
-- activity poll looks back 14 days), plan changes a year.
select cron.schedule('housekeeping', '17 3 * * *', $$
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  delete from jobs where status in ('done', 'failed') and created_at < now() - interval '30 days';
  delete from plan_changes where created_at < now() - interval '365 days';
$$);
