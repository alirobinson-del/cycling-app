-- Coming back after illness or injury: a coach proposal can be a return to training (accepting it
-- clears the health flag, moves the block on by the time lost and commits the graded return).
alter table proposals add column if not exists kind text not null default 'change' check (kind in ('change', 'return'));
