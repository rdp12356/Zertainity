-- ISOLATED STAGING ONLY: ukkqhhwsshbathamszbi. Not a production migration.
-- No login role or gateway grants. Keep auth schema untouched.
begin;
create role zertainity_auth_revoke_bridge nologin noinherit nobypassrls
  nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema zertainity_auth_pilot to zertainity_auth_revoke_bridge;
create table zertainity_auth_pilot.revocation_intents (
  state_hash text primary key check (state_hash ~ '^[a-f0-9]{64}$'),
  binding_hash text not null check (binding_hash ~ '^[a-f0-9]{64}$'),
  action text not null check (action = 'revoke-all-firebase-sessions'),
  provider text not null default 'firebase' check (provider='firebase'),
  issuer text not null check (issuer='https://securetoken.google.com/zertainity-staging'),
  subject text not null check (length(subject) between 1 and 128 and length(btrim(subject))>0),
  canonical_id uuid not null references zertainity_auth_pilot.native_eligible(canonical_id) on delete cascade,
  session_id uuid not null,
  started_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null default statement_timestamp()+interval '5 minutes',
  consumed_at timestamptz,
  foreign key(provider,issuer,subject) references zertainity_auth_pilot.links(provider,issuer,subject) on delete cascade,
  check (expires_at > started_at and expires_at <= started_at+interval '5 minutes'),
  check (consumed_at is null or (consumed_at >= started_at and consumed_at < expires_at))
);
create index revocation_intents_expiry_idx on zertainity_auth_pilot.revocation_intents(expires_at);
create index revocation_intents_canonical_idx on zertainity_auth_pilot.revocation_intents(canonical_id);
create index revocation_intents_link_idx on zertainity_auth_pilot.revocation_intents(provider,issuer,subject);
alter table zertainity_auth_pilot.revocation_intents enable row level security;
revoke all on zertainity_auth_pilot.revocation_intents from public,anon,authenticated,service_role,zertainity_auth_gateway,zertainity_auth_link_bridge,zertainity_auth_challenge_bridge,zertainity_auth_native_bridge;
grant select on zertainity_auth_pilot.links,zertainity_auth_pilot.native_eligible to zertainity_auth_revoke_bridge;
create policy revoke_link_read on zertainity_auth_pilot.links for select to zertainity_auth_revoke_bridge using (provider='firebase');
create policy revoke_eligibility_read on zertainity_auth_pilot.native_eligible for select to zertainity_auth_revoke_bridge using (enabled);
grant select on zertainity_auth_pilot.revocation_intents to zertainity_auth_revoke_bridge;
grant insert(state_hash,binding_hash,action,issuer,subject,canonical_id,session_id)
  on zertainity_auth_pilot.revocation_intents to zertainity_auth_revoke_bridge;
grant update(consumed_at) on zertainity_auth_pilot.revocation_intents to zertainity_auth_revoke_bridge;
create policy revoke_read on zertainity_auth_pilot.revocation_intents for select to zertainity_auth_revoke_bridge using (true);
create policy revoke_create on zertainity_auth_pilot.revocation_intents for insert to zertainity_auth_revoke_bridge with check (
  consumed_at is null and started_at=statement_timestamp() and expires_at=statement_timestamp()+interval '5 minutes'
  and exists(select 1 from zertainity_auth_pilot.links l join zertainity_auth_pilot.native_eligible e on e.canonical_id=l.canonical_id and e.enabled
    where l.provider='firebase' and l.issuer=revocation_intents.issuer and l.subject=revocation_intents.subject and l.canonical_id=revocation_intents.canonical_id)
);
create policy revoke_consume on zertainity_auth_pilot.revocation_intents for update to zertainity_auth_revoke_bridge
  using (consumed_at is null and expires_at>statement_timestamp() and
    exists(select 1 from zertainity_auth_pilot.links l join zertainity_auth_pilot.native_eligible e on e.canonical_id=l.canonical_id and e.enabled
      where l.provider='firebase' and l.issuer=revocation_intents.issuer and l.subject=revocation_intents.subject and l.canonical_id=revocation_intents.canonical_id))
  with check (consumed_at=statement_timestamp() and consumed_at<expires_at);
-- Caller must already verify the canonical session with the trusted backend,
-- and fresh Firebase proof, before minting or consuming. Eligibility and link
-- are checked again by RLS; session ID is bound to the verified session.
create function zertainity_auth_pilot.create_revocation_intent(
  p_state text,p_binding text,p_action text,p_canonical uuid,p_session uuid,p_issuer text,p_subject text
) returns boolean language plpgsql security invoker set search_path=''
as $$
begin
  insert into zertainity_auth_pilot.revocation_intents(state_hash,binding_hash,action,canonical_id,session_id,issuer,subject)
  select p_state,p_binding,p_action,p_canonical,p_session,p_issuer,p_subject
  where exists(select 1 from zertainity_auth_pilot.links l join zertainity_auth_pilot.native_eligible e on e.canonical_id=l.canonical_id and e.enabled
    where l.provider='firebase' and l.issuer=p_issuer and l.subject=p_subject and l.canonical_id=p_canonical)
  on conflict(state_hash) do nothing;
  return found;
exception when check_violation or foreign_key_violation or not_null_violation then return false;
end;
$$;
create function zertainity_auth_pilot.consume_revocation_intent(
  p_state text,p_binding text,p_action text,p_canonical uuid,p_session uuid,p_issuer text,p_subject text
) returns table(started_at timestamptz,expires_at timestamptz)
language sql security invoker set search_path=''
as $$
  update zertainity_auth_pilot.revocation_intents i set consumed_at=statement_timestamp()
  where i.state_hash=p_state and i.binding_hash=p_binding and i.action=p_action
    and i.canonical_id=p_canonical and i.session_id=p_session and i.issuer=p_issuer and i.subject=p_subject
    and i.consumed_at is null and i.started_at<=statement_timestamp() and i.expires_at>statement_timestamp()
  returning i.started_at,i.expires_at;
$$;
revoke all on function zertainity_auth_pilot.create_revocation_intent(text,text,text,uuid,uuid,text,text),
  zertainity_auth_pilot.consume_revocation_intent(text,text,text,uuid,uuid,text,text)
  from public,anon,authenticated,service_role,zertainity_auth_gateway,zertainity_auth_link_bridge,zertainity_auth_challenge_bridge,zertainity_auth_native_bridge;
grant execute on function zertainity_auth_pilot.create_revocation_intent(text,text,text,uuid,uuid,text,text),
  zertainity_auth_pilot.consume_revocation_intent(text,text,text,uuid,uuid,text,text) to zertainity_auth_revoke_bridge;
commit;
