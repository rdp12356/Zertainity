-- ISOLATED STAGING ONLY: ukkqhhwsshbathamszbi. Never apply to production.
-- Auth tables are managed by Supabase Auth and have RLS. Do not modify their
-- policies or grant runtime roles any access to them. These two fixed private
-- SECURITY DEFINER functions mediate exact session+user checks instead.
-- The existing postgres owner is deliberately not the runtime role. No login,
-- new password, new public RPC or application traffic is enabled here.
begin;
create function zertainity_auth_pilot.gateway_session(p_session uuid,p_user uuid)
returns table(active boolean,privileged boolean,created_at timestamptz)
language sql stable security definer set search_path=''
as $$
  select true,false,s.created_at
  from auth.sessions s
  join auth.users u on u.id=s.user_id
  join zertainity_auth_pilot.native_eligible e on e.canonical_id=u.id
  where s.id=p_session and u.id=p_user and e.enabled=true
    and s.created_at between statement_timestamp()-interval '5 minutes' and statement_timestamp()
    and (s.not_after is null or s.not_after>statement_timestamp())
    and (u.banned_until is null or u.banned_until<=statement_timestamp())
    and u.deleted_at is null and u.email_confirmed_at is not null
    and u.role='authenticated' and u.is_anonymous=false and u.is_super_admin is not true
    and u.is_sso_user is not true and s.oauth_client_id is null
$$;

create function zertainity_auth_pilot.gateway_link(p_provider text,p_issuer text,p_subject text,p_user uuid,p_session uuid)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$
begin
  -- Lock only the exact user/session/eligibility rows for this transaction.
  -- Logout, eligibility changes and account disable cannot interleave with
  -- the checked insert. No permission to lock or write auth rows is granted
  -- to the gateway. Unknown, stale, mismatched or disabled accounts fail closed.
  perform 1 from auth.sessions s
    join auth.users u on u.id=s.user_id
    join zertainity_auth_pilot.native_eligible e on e.canonical_id=u.id
    where s.id=p_session and u.id=p_user and e.enabled=true
    for share of s,u,e;
  if not found then return false; end if;
  if not exists(select 1 from zertainity_auth_pilot.gateway_session(p_session,p_user)
       where active and not privileged and created_at>=clock_timestamp()-interval '5 minutes')
    then return false; end if;
  return zertainity_auth_pilot.link_approved_identity(p_provider,p_issuer,p_subject,p_user);
exception when lock_not_available or foreign_key_violation or check_violation then return false;
end;
$$;

revoke all on function zertainity_auth_pilot.gateway_session(uuid,uuid),
  zertainity_auth_pilot.gateway_link(text,text,text,uuid,uuid)
  from public,anon,authenticated,service_role;
-- Retire the obsolete sessionless gateway path, retaining its definition for
-- migration compatibility and historical tests only. Gateway is NOLOGIN.
revoke execute on function zertainity_auth_pilot.gateway_link(text,text,text,uuid)
  from zertainity_auth_gateway;
grant execute on function zertainity_auth_pilot.gateway_session(uuid,uuid),
  zertainity_auth_pilot.gateway_link(text,text,text,uuid,uuid)
  to zertainity_auth_gateway;
commit;
