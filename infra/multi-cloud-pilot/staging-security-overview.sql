-- Isolated staging only: ukkqhhwsshbathamszbi. No live login or public RPC.
begin;
create role zertainity_auth_settings nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema zertainity_auth_pilot to zertainity_auth_settings;
create function zertainity_auth_pilot.security_overview(p_user uuid,p_session uuid)
returns table(provider text,state text)
language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$begin
  if not zertainity_auth_pilot.lock_fresh_link_session(p_user,p_session) then return; end if;
  return query select 'supabase'::text,'linked'::text;
  return query select p.name,case
    when exists(select 1 from zertainity_auth_pilot.links l where l.canonical_id=p_user and l.provider=p.name) then 'linked'
    when exists(select 1 from zertainity_auth_pilot.reconnect_blocks b where b.canonical_id=p_user and b.provider=p.name and b.blocked_until>clock_timestamp()) then 'reconnect-blocked'
    when exists(select 1 from zertainity_auth_pilot.approvals a where a.canonical_id=p_user and a.provider=p.name) then 'approved'
    else 'not-linked' end
  from (values('firebase'::text),('workos'::text)) p(name);
exception when lock_not_available then return;
end$$;
revoke all on function zertainity_auth_pilot.security_overview(uuid,uuid) from public,anon,authenticated,service_role,zertainity_auth_gateway;
grant execute on function zertainity_auth_pilot.security_overview(uuid,uuid) to zertainity_auth_settings;
commit;
