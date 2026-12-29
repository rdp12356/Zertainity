-- Isolated staging only. Separate from Firebase and login/link challenges.
begin;
create role zertainity_workos_session_bridge nologin noinherit nobypassrls
 nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema zertainity_auth_pilot to zertainity_workos_session_bridge;
grant select on zertainity_auth_pilot.links,zertainity_auth_pilot.native_eligible to zertainity_workos_session_bridge;
create policy workos_session_link_read on zertainity_auth_pilot.links for select to zertainity_workos_session_bridge using(provider='workos');
create policy workos_session_eligibility_read on zertainity_auth_pilot.native_eligible for select to zertainity_workos_session_bridge using(enabled);
create table zertainity_auth_pilot.workos_session_intents (
 state_hash text primary key check(state_hash~'^[a-f0-9]{64}$'),
 binding_hash text not null check(binding_hash~'^[a-f0-9]{64}$'),
 provider text not null default 'workos' check(provider='workos'),
 issuer text not null check(issuer='https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M'),
 subject text not null check(subject~'^user_[A-Za-z0-9]{1,120}$'),
 action text not null check(action='revoke-one-workos-session'),
 target_session_id text not null check(target_session_id~'^session_[A-Za-z0-9]{1,120}$'),
 canonical_id uuid not null references zertainity_auth_pilot.native_eligible(canonical_id) on delete cascade,
 canonical_session_id uuid not null,
 started_at timestamptz not null default statement_timestamp(),
 expires_at timestamptz not null default (statement_timestamp()+interval '5 minutes'),
 consumed_at timestamptz,
 foreign key(provider,issuer,subject) references zertainity_auth_pilot.links(provider,issuer,subject) on delete cascade,
 check(expires_at>started_at and expires_at<=started_at+interval '5 minutes'),
 check(consumed_at is null or (consumed_at>=started_at and consumed_at<expires_at))
);
create index workos_session_intent_expiry_idx on zertainity_auth_pilot.workos_session_intents(expires_at);
create index workos_session_intent_canonical_idx on zertainity_auth_pilot.workos_session_intents(canonical_id);
create index workos_session_intent_link_idx on zertainity_auth_pilot.workos_session_intents(provider,issuer,subject);
alter table zertainity_auth_pilot.workos_session_intents enable row level security;
revoke all on zertainity_auth_pilot.workos_session_intents from public,anon,authenticated,service_role,zertainity_auth_gateway,zertainity_auth_revoke_bridge;
grant select on zertainity_auth_pilot.workos_session_intents to zertainity_workos_session_bridge;
grant insert(state_hash,binding_hash,issuer,subject,action,target_session_id,canonical_id,canonical_session_id)
 on zertainity_auth_pilot.workos_session_intents to zertainity_workos_session_bridge;
grant update(consumed_at) on zertainity_auth_pilot.workos_session_intents to zertainity_workos_session_bridge;
create policy workos_intents_read on zertainity_auth_pilot.workos_session_intents for select to zertainity_workos_session_bridge using(true);
create policy workos_intents_create on zertainity_auth_pilot.workos_session_intents for insert to zertainity_workos_session_bridge with check(
 consumed_at is null and started_at=statement_timestamp() and expires_at=statement_timestamp()+interval '5 minutes' and
 exists(select 1 from zertainity_auth_pilot.links l join zertainity_auth_pilot.native_eligible e on e.canonical_id=l.canonical_id and e.enabled
 where l.provider='workos' and l.issuer=workos_session_intents.issuer and l.subject=workos_session_intents.subject and l.canonical_id=workos_session_intents.canonical_id));
create policy workos_intents_consume on zertainity_auth_pilot.workos_session_intents for update to zertainity_workos_session_bridge
 using(consumed_at is null and expires_at>statement_timestamp() and
 exists(select 1 from zertainity_auth_pilot.links l join zertainity_auth_pilot.native_eligible e on e.canonical_id=l.canonical_id and e.enabled
 where l.provider='workos' and l.issuer=workos_session_intents.issuer and l.subject=workos_session_intents.subject and l.canonical_id=workos_session_intents.canonical_id))
 with check(consumed_at=statement_timestamp() and consumed_at<expires_at);
create function zertainity_auth_pilot.workos_session_link_allowed(p_canonical uuid,p_issuer text,p_subject text)
 returns boolean language sql stable security invoker set search_path=''
as $$
 select exists(select 1 from zertainity_auth_pilot.links l join zertainity_auth_pilot.native_eligible e on e.canonical_id=l.canonical_id and e.enabled
 where l.provider='workos' and l.issuer=p_issuer and l.subject=p_subject and l.canonical_id=p_canonical);
$$;
create function zertainity_auth_pilot.create_workos_session_intent(p_state text,p_binding text,p_action text,p_canonical uuid,p_session uuid,p_issuer text,p_subject text,p_target text)
 returns boolean language plpgsql security invoker set search_path=''
as $$
begin
 insert into zertainity_auth_pilot.workos_session_intents(state_hash,binding_hash,action,canonical_id,canonical_session_id,issuer,subject,target_session_id)
 select p_state,p_binding,p_action,p_canonical,p_session,p_issuer,p_subject,p_target
 where zertainity_auth_pilot.workos_session_link_allowed(p_canonical,p_issuer,p_subject)
 on conflict(state_hash) do nothing;
 return found;
exception when foreign_key_violation or check_violation or not_null_violation then return false;
end;
$$;
create function zertainity_auth_pilot.consume_workos_session_intent(p_state text,p_binding text,p_action text,p_canonical uuid,p_session uuid,p_issuer text,p_subject text,p_target text)
 returns boolean language plpgsql security invoker set search_path=''
as $$
begin
 update zertainity_auth_pilot.workos_session_intents i set consumed_at=statement_timestamp()
 where i.state_hash=p_state and i.binding_hash=p_binding and i.action=p_action and i.canonical_id=p_canonical
 and i.canonical_session_id=p_session and i.issuer=p_issuer and i.subject=p_subject and i.target_session_id=p_target
 and i.consumed_at is null and i.started_at<=statement_timestamp() and i.expires_at>statement_timestamp();
 return found;
end;
$$;
revoke all on function zertainity_auth_pilot.workos_session_link_allowed(uuid,text,text),
 zertainity_auth_pilot.create_workos_session_intent(text,text,text,uuid,uuid,text,text,text),
 zertainity_auth_pilot.consume_workos_session_intent(text,text,text,uuid,uuid,text,text,text)
 from public,anon,authenticated,service_role,zertainity_auth_gateway,zertainity_auth_revoke_bridge;
grant execute on function zertainity_auth_pilot.workos_session_link_allowed(uuid,text,text),
 zertainity_auth_pilot.create_workos_session_intent(text,text,text,uuid,uuid,text,text,text),
 zertainity_auth_pilot.consume_workos_session_intent(text,text,text,uuid,uuid,text,text,text)
 to zertainity_workos_session_bridge;
commit;
