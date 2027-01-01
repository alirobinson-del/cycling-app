-- Run once the functions that stamp user_id themselves are live: nothing falls back to the owner.
alter table app_state alter column user_id drop default;
alter table jobs alter column user_id drop default;
