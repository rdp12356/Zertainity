-- Apply only to the isolated auth staging project ukkqhhwsshbathamszbi.
-- No production migration, public RPC, runtime credentials, or user data.
create role zertainity_auth_challenge_bridge nologin noinherit nobypassrls
  nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema zertainity_auth_pilot to zertainity_auth_challenge_bridge;
create table zertainity_auth_pilot.challenges (
  state_hash text primary key check (state_hash ~ '^[a-f0-9]{64}$'),
  binding_hash text not null check (binding_hash ~ '^[a-f0-9]{64}$'),
  provider text not null check (provider in ('firebase','workos')),
  canonical_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  started_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null default (statement_timestamp() + interval '5 minutes'),
  consumed_at timestamptz,
  check (expires_at > started_at and expires_at <= started_at + interval '5 minutes'),
  check (consumed_at is null or (consumed_at >= started_at and consumed_at < expires_at))
);
create index auth_pilot_challenge_expiry_idx on zertainity_auth_pilot.challenges(expires_at);
create index auth_pilot_challenge_canonical_idx on zertainity_auth_pilot.challenges(canonical_id);
alter table zertainity_auth_pilot.challenges enable row level security;
revoke all on zertainity_auth_pilot.challenges from public,anon,authenticated,service_role,zertainity_auth_link_bridge;
grant select on zertainity_auth_pilot.challenges to zertainity_auth_challenge_bridge;
grant insert(state_hash,binding_hash,provider,canonical_id,session_id)
  on zertainity_auth_pilot.challenges to zertainity_auth_challenge_bridge;
grant update(consumed_at) on zertainity_auth_pilot.challenges to zertainity_auth_challenge_bridge;
create policy challenge_read on zertainity_auth_pilot.challenges
  for select to zertainity_auth_challenge_bridge using (true);
create policy challenge_insert on zertainity_auth_pilot.challenges
  for insert to zertainity_auth_challenge_bridge with check (
    consumed_at is null and started_at = statement_timestamp()
    and expires_at = statement_timestamp() + interval '5 minutes'
  );
create policy challenge_consume on zertainity_auth_pilot.challenges
  for update to zertainity_auth_challenge_bridge
  using (consumed_at is null and expires_at > statement_timestamp())
  with check (consumed_at = statement_timestamp() and consumed_at < expires_at);

create function zertainity_auth_pilot.create_challenge(
  p_state_hash text,p_binding_hash text,p_provider text,p_canonical_id uuid,p_session_id uuid
) returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  insert into zertainity_auth_pilot.challenges(state_hash,binding_hash,provider,canonical_id,session_id)
    values(p_state_hash,p_binding_hash,p_provider,p_canonical_id,p_session_id)
    on conflict(state_hash) do nothing;
  return found;
exception when foreign_key_violation or check_violation or not_null_violation then return false;
end;
$$;

-- One conditional UPDATE atomically consumes the row. Competing requests cannot
-- both receive a challenge. Failed proof checks do not restore consumed state.
create function zertainity_auth_pilot.consume_challenge(p_state_hash text,p_binding_hash text)
returns table(provider text,canonical_id uuid,session_id uuid,started_at timestamptz,expires_at timestamptz)
language sql security invoker set search_path = ''
as $$
  update zertainity_auth_pilot.challenges c
  set consumed_at=statement_timestamp()
  where c.state_hash=p_state_hash and c.binding_hash=p_binding_hash
    and c.consumed_at is null and c.started_at <= statement_timestamp() and c.expires_at > statement_timestamp()
  returning c.provider,c.canonical_id,c.session_id,c.started_at,c.expires_at;
$$;
revoke all on function zertainity_auth_pilot.create_challenge(text,text,text,uuid,uuid),
  zertainity_auth_pilot.consume_challenge(text,text)
  from public,anon,authenticated,service_role,zertainity_auth_link_bridge;
grant execute on function zertainity_auth_pilot.create_challenge(text,text,text,uuid,uuid),
  zertainity_auth_pilot.consume_challenge(text,text) to zertainity_auth_challenge_bridge;
-- Keep the role inert. Operator-controlled expiry cleanup and an independently
-- reviewed function-only runtime credential are separate rollout gates.
