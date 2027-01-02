-- ISOLATED STAGING ONLY (ukkqhhwsshbathamszbi). Requires staging-disconnect.sql.
-- Reuse its exact current-session lock; the gateway and both revocation roles
-- remain NOLOGIN. No new runtime grant, role activation, or hosted migration.
begin;
create function zertainity_auth_pilot.lock_fresh_revocation_link(p_provider text,p_issuer text,p_subject text,p_user uuid,p_session uuid)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$
begin
  if p_provider is null or p_provider not in ('firebase','workos') or
    not zertainity_auth_pilot.lock_fresh_link_session(p_user,p_session) then return false; end if;
  -- The canonical lock serializes with link/disconnect; protect the exact
  -- approval and mapped identity even against an operator deleting an approval.
  perform 1 from zertainity_auth_pilot.approvals a
    join zertainity_auth_pilot.links l on
      l.provider=a.provider and l.issuer=a.issuer and l.subject=a.subject and l.canonical_id=a.canonical_id
    where a.provider=p_provider and a.issuer=p_issuer and a.subject=p_subject and a.canonical_id=p_user
    for share of a,l;
  return found;
exception when lock_not_available then return false;
end;
$$;
revoke all on function zertainity_auth_pilot.lock_fresh_revocation_link(text,text,text,uuid,uuid)
  from public,anon,authenticated,service_role,zertainity_auth_gateway,zertainity_auth_revoke_bridge,zertainity_workos_session_bridge;

-- Existing signatures are preserved except the obsolete WorkOS link lookup.
-- All checks happen within the definer transaction, not a caller-side session
-- assertion. No direct write or read access is needed by a bridge role.
create or replace function zertainity_auth_pilot.create_revocation_intent(
  p_state text,p_binding text,p_action text,p_canonical uuid,p_session uuid,p_issuer text,p_subject text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$
begin
  if p_action is distinct from 'revoke-all-firebase-sessions' or
     not zertainity_auth_pilot.lock_fresh_revocation_link('firebase',p_issuer,p_subject,p_canonical,p_session) then return false; end if;
  insert into zertainity_auth_pilot.revocation_intents(state_hash,binding_hash,action,canonical_id,session_id,issuer,subject)
    values(p_state,p_binding,p_action,p_canonical,p_session,p_issuer,p_subject)
    on conflict(state_hash) do nothing;
  return found;
exception when lock_not_available or check_violation or foreign_key_violation or not_null_violation then return false;
end;
$$;
create or replace function zertainity_auth_pilot.consume_revocation_intent(
  p_state text,p_binding text,p_action text,p_canonical uuid,p_session uuid,p_issuer text,p_subject text)
returns table(started_at timestamptz,expires_at timestamptz)
language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$
begin
  if p_action is distinct from 'revoke-all-firebase-sessions' or
     not zertainity_auth_pilot.lock_fresh_revocation_link('firebase',p_issuer,p_subject,p_canonical,p_session) then return; end if;
  return query update zertainity_auth_pilot.revocation_intents i set consumed_at=statement_timestamp()
  where i.state_hash=p_state and i.binding_hash=p_binding and i.action=p_action
    and i.canonical_id=p_canonical and i.session_id=p_session and i.issuer=p_issuer and i.subject=p_subject
    and i.consumed_at is null and i.started_at<=statement_timestamp() and i.expires_at>clock_timestamp()
  returning i.started_at,i.expires_at;
exception when lock_not_available then return;
end;
$$;

-- Retire the old sessionless lookup. The new list gate also binds canonical session.
revoke execute on function zertainity_auth_pilot.workos_session_link_allowed(uuid,text,text) from zertainity_workos_session_bridge;
create function zertainity_auth_pilot.workos_session_link_allowed(p_canonical uuid,p_session uuid,p_issuer text,p_subject text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$
begin
  return zertainity_auth_pilot.lock_fresh_revocation_link('workos',p_issuer,p_subject,p_canonical,p_session);
exception when lock_not_available then return false;
end;
$$;
create or replace function zertainity_auth_pilot.create_workos_session_intent(
  p_state text,p_binding text,p_action text,p_canonical uuid,p_session uuid,p_issuer text,p_subject text,p_target text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$
begin
  if p_action is distinct from 'revoke-one-workos-session' or
     not zertainity_auth_pilot.lock_fresh_revocation_link('workos',p_issuer,p_subject,p_canonical,p_session) then return false; end if;
  insert into zertainity_auth_pilot.workos_session_intents(state_hash,binding_hash,action,canonical_id,canonical_session_id,issuer,subject,target_session_id)
    values(p_state,p_binding,p_action,p_canonical,p_session,p_issuer,p_subject,p_target)
    on conflict(state_hash) do nothing;
  return found;
exception when lock_not_available or check_violation or foreign_key_violation or not_null_violation then return false;
end;
$$;
create or replace function zertainity_auth_pilot.consume_workos_session_intent(
  p_state text,p_binding text,p_action text,p_canonical uuid,p_session uuid,p_issuer text,p_subject text,p_target text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$
begin
  if p_action is distinct from 'revoke-one-workos-session' or
     not zertainity_auth_pilot.lock_fresh_revocation_link('workos',p_issuer,p_subject,p_canonical,p_session) then return false; end if;
  update zertainity_auth_pilot.workos_session_intents i set consumed_at=statement_timestamp()
  where i.state_hash=p_state and i.binding_hash=p_binding and i.action=p_action and i.canonical_id=p_canonical
    and i.canonical_session_id=p_session and i.issuer=p_issuer and i.subject=p_subject and i.target_session_id=p_target
    and i.consumed_at is null and i.started_at<=statement_timestamp() and i.expires_at>clock_timestamp();
  return found;
exception when lock_not_available then return false;
end;
$$;

-- Explicitly remove both table AND column ACLs. Existing RLS policies no longer
-- authorize direct access without those ACLs. Function-only bridges are inert
-- until separately reviewed credentials are provisioned.
revoke all on zertainity_auth_pilot.revocation_intents from zertainity_auth_revoke_bridge;
revoke insert(state_hash,binding_hash,action,issuer,subject,canonical_id,session_id),
  update(consumed_at) on zertainity_auth_pilot.revocation_intents from zertainity_auth_revoke_bridge;
revoke all on zertainity_auth_pilot.workos_session_intents from zertainity_workos_session_bridge;
revoke insert(state_hash,binding_hash,issuer,subject,action,target_session_id,canonical_id,canonical_session_id),
  update(consumed_at) on zertainity_auth_pilot.workos_session_intents from zertainity_workos_session_bridge;
revoke all on zertainity_auth_pilot.links,zertainity_auth_pilot.native_eligible from zertainity_auth_revoke_bridge,zertainity_workos_session_bridge;
revoke all on function zertainity_auth_pilot.create_revocation_intent(text,text,text,uuid,uuid,text,text),
  zertainity_auth_pilot.consume_revocation_intent(text,text,text,uuid,uuid,text,text)
  from public,anon,authenticated,service_role,zertainity_auth_gateway,zertainity_workos_session_bridge;
revoke all on function zertainity_auth_pilot.workos_session_link_allowed(uuid,uuid,text,text),
  zertainity_auth_pilot.create_workos_session_intent(text,text,text,uuid,uuid,text,text,text),
  zertainity_auth_pilot.consume_workos_session_intent(text,text,text,uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role,zertainity_auth_gateway,zertainity_auth_revoke_bridge;
grant execute on function zertainity_auth_pilot.create_revocation_intent(text,text,text,uuid,uuid,text,text),
  zertainity_auth_pilot.consume_revocation_intent(text,text,text,uuid,uuid,text,text)
  to zertainity_auth_revoke_bridge;
grant execute on function zertainity_auth_pilot.workos_session_link_allowed(uuid,uuid,text,text),
  zertainity_auth_pilot.create_workos_session_intent(text,text,text,uuid,uuid,text,text,text),
  zertainity_auth_pilot.consume_workos_session_intent(text,text,text,uuid,uuid,text,text,text)
  to zertainity_workos_session_bridge;
commit;
