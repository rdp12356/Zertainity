-- ISOLATED STAGING ONLY (ukkqhhwsshbathamszbi). No deployment or login grant.
-- Diagnostic status is not production authorization or provider-session revocation.
begin;
create table zertainity_auth_pilot.reconnect_blocks (
  canonical_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check(provider in ('firebase','workos')),
  blocked_until timestamptz not null,
  primary key(canonical_id,provider)
);
alter table zertainity_auth_pilot.reconnect_blocks enable row level security;
revoke all on zertainity_auth_pilot.reconnect_blocks from public,anon,authenticated,service_role,zertainity_auth_gateway;
-- Serialize mutations for one canonical user; verify after locking.
create function zertainity_auth_pilot.lock_fresh_link_session(p_user uuid,p_session uuid)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$begin
  perform 1 from auth.users u where u.id=p_user for update;
  if not found then return false; end if;
  perform 1 from auth.sessions s where s.id=p_session and s.user_id=p_user for share;
  if not found then return false; end if;
  perform 1 from zertainity_auth_pilot.native_eligible e where e.canonical_id=p_user and e.enabled for share;
  if not found then return false; end if;
  return exists(select 1 from zertainity_auth_pilot.gateway_session(p_session,p_user) g where g.active and not g.privileged and g.created_at>=clock_timestamp()-interval '5 minutes')
    and exists(select 1 from auth.sessions s where s.id=p_session and (s.not_after is null or s.not_after>clock_timestamp()));
exception when lock_not_available then return false;
end$$;
revoke all on function zertainity_auth_pilot.lock_fresh_link_session(uuid,uuid) from public,anon,authenticated,service_role,zertainity_auth_gateway;
grant zertainity_auth_challenge_bridge to postgres with set true;
alter function zertainity_auth_pilot.gateway_start(text,text,text,uuid,uuid) owner to postgres;
grant zertainity_auth_challenge_bridge to postgres with set false;
create or replace function zertainity_auth_pilot.gateway_start(p_state text,p_binding text,p_provider text,p_user uuid,p_session uuid)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$begin
  if p_provider is null or p_provider not in ('firebase','workos') or not zertainity_auth_pilot.lock_fresh_link_session(p_user,p_session) then return false; end if;
  if exists(select 1 from zertainity_auth_pilot.reconnect_blocks b where b.canonical_id=p_user and b.provider=p_provider and b.blocked_until>clock_timestamp()) then return false; end if;
  if not exists(select 1 from zertainity_auth_pilot.approvals a where a.canonical_id=p_user and a.provider=p_provider) then return false; end if;
  return zertainity_auth_pilot.create_challenge(p_state,p_binding,p_provider,p_user,p_session);
exception when lock_not_available then return false;
end$$;
create or replace function zertainity_auth_pilot.gateway_link(p_provider text,p_issuer text,p_subject text,p_user uuid,p_session uuid)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$begin
  if p_provider is null or p_provider not in ('firebase','workos') or not zertainity_auth_pilot.lock_fresh_link_session(p_user,p_session) then return false; end if;
  if exists(select 1 from zertainity_auth_pilot.reconnect_blocks b where b.canonical_id=p_user and b.provider=p_provider and b.blocked_until>clock_timestamp()) then return false; end if;
  return zertainity_auth_pilot.link_approved_identity(p_provider,p_issuer,p_subject,p_user);
exception when lock_not_available or foreign_key_violation or check_violation then return false;
end$$;
-- No browser-supplied subject. Remove the exact approval, cascading the link
-- and revocation intents. Existing provider sessions are NOT revoked remotely.
create function zertainity_auth_pilot.gateway_disconnect(p_provider text,p_user uuid,p_session uuid)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$begin
  if p_provider is null or p_provider not in ('firebase','workos') or not zertainity_auth_pilot.lock_fresh_link_session(p_user,p_session) then return false; end if;
  delete from zertainity_auth_pilot.approvals a where a.provider=p_provider and a.canonical_id=p_user
    and exists(select 1 from zertainity_auth_pilot.links l where l.provider=a.provider and l.issuer=a.issuer and l.subject=a.subject and l.canonical_id=a.canonical_id);
  if not found then return false; end if;
  delete from zertainity_auth_pilot.challenges c where c.provider=p_provider and c.canonical_id=p_user;
  insert into zertainity_auth_pilot.reconnect_blocks(canonical_id,provider,blocked_until)
    values(p_user,p_provider,clock_timestamp()+interval '5 minutes')
    on conflict(canonical_id,provider) do update set blocked_until=excluded.blocked_until;
  return true;
exception when lock_not_available or foreign_key_violation or check_violation then return false;
end$$;
revoke all on function zertainity_auth_pilot.gateway_disconnect(text,uuid,uuid),zertainity_auth_pilot.gateway_start(text,text,text,uuid,uuid),zertainity_auth_pilot.gateway_link(text,text,text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function zertainity_auth_pilot.gateway_disconnect(text,uuid,uuid),zertainity_auth_pilot.gateway_start(text,text,text,uuid,uuid),zertainity_auth_pilot.gateway_link(text,text,text,uuid,uuid) to zertainity_auth_gateway;
-- Exact current canonical account state, plus current native Supabase session.
create function zertainity_auth_pilot.native_status_checked()
returns jsonb language plpgsql stable security definer set search_path=''
as $$declare r jsonb; c jsonb; uid uuid; sid uuid; p text; denied jsonb; begin
  r:=zertainity_auth_pilot.native_status();
  if r->'linked' is distinct from 'true'::jsonb then return r; end if;
  uid:=(r->>'canonical_id')::uuid; p:=r->>'provider';
  denied:=jsonb_build_object('provider',p,'linked',false,'canonical_id',null);
  if not exists(select 1 from auth.users u join zertainity_auth_pilot.native_eligible e on e.canonical_id=u.id and e.enabled
     where u.id=uid and u.deleted_at is null and u.email_confirmed_at is not null and u.role='authenticated'
       and u.is_anonymous=false and u.is_super_admin is not true and u.is_sso_user is not true
       and (u.banned_until is null or u.banned_until<=statement_timestamp())) then return denied; end if;
  if p='supabase' then
    c:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
    if c->>'session_id' is null or c->>'session_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return denied; end if;
    sid:=(c->>'session_id')::uuid;
    if not exists(select 1 from auth.sessions s where s.id=sid and s.user_id=uid and s.created_at<=statement_timestamp()
      and (s.not_after is null or s.not_after>statement_timestamp()) and s.oauth_client_id is null) then return denied; end if;
  elsif p not in ('firebase','workos') then return denied; end if;
  return r;
exception when data_exception then return jsonb_build_object('provider',null,'linked',false,'canonical_id',null);
end$$;
revoke all on function zertainity_auth_pilot.native_status_checked() from public,anon,service_role;
grant execute on function zertainity_auth_pilot.native_status_checked() to authenticated;
create or replace function public.zertainity_staging_auth_status() returns jsonb
language sql stable security invoker set search_path='' as $$select zertainity_auth_pilot.native_status_checked()$$;
grant zertainity_auth_native_bridge to postgres with set true;
grant execute on function zertainity_auth_pilot.native_status() to postgres;
revoke execute on function zertainity_auth_pilot.native_status() from authenticated;
grant zertainity_auth_native_bridge to postgres with set false;
commit;

