-- A guest rider can use their own Claude key. It is billed to them and never mixed with the owner's.
alter table riders add column claude_secret uuid;                     -- Vault id of their Claude key
alter table riders add column claude_cap_gbp numeric(6,2) not null default 5 check (claude_cap_gbp between 1 and 15);
alter table llm_usage add column own_key boolean not null default false;  -- paid for by the rider's own key

-- Set, replace or (with null) remove the key.
create function set_claude_key(p_user uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  select claude_secret into sid from public.riders where user_id = p_user for update;
  if not found then raise exception 'no such rider'; end if;
  if p_key is null then
    update public.riders set claude_secret = null where user_id = p_user;
    delete from vault.secrets where id = sid;
  elsif sid is null then
    sid := vault.create_secret(p_key, 'claude_key_' || p_user::text);
    update public.riders set claude_secret = sid where user_id = p_user;
  else
    perform vault.update_secret(sid, p_key);
  end if;
end $$;
create function get_claude_key(p_user uuid) returns text
language sql security definer set search_path = '' as $$
  select s.decrypted_secret from public.riders r join vault.decrypted_secrets s on s.id = r.claude_secret where r.user_id = p_user
$$;
revoke all on function set_claude_key(uuid, text), get_claude_key(uuid) from public, anon, authenticated;
grant execute on function set_claude_key(uuid, text), get_claude_key(uuid) to service_role;

-- Deleting a rider deletes both keys.
create or replace function drop_rider_key() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where id in (old.key_secret, old.claude_secret);
  return old;
end $$;
drop trigger drop_rider_key on riders;
create trigger drop_rider_key after delete on riders for each row execute function drop_rider_key();
