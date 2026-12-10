-- Forward view (platform comparison, gap 3). Every key session carries the difficulty the app
-- predicted from the levels before it was ridden, so the predictions can be scored; the block's
-- FTP projection is logged weekly and resolved against the FTP on its target date.
alter table progression_log
  add column if not exists predicted text check (predicted in ('easy', 'steady', 'hard', 'stretch')),
  add column if not exists success_pct smallint check (success_pct between 0 and 100);

alter table predictions
  add column if not exists made_on date,
  add column if not exists target_date date,
  add column if not exists start_value numeric,
  add column if not exists basis jsonb not null default '[]';
create unique index if not exists predictions_block_metric_day on predictions (block_id, metric, made_on);
