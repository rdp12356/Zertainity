-- Dedicated isolated staging only. No production migration.
begin;
create role zertainity_auth_gateway nologin noinherit nobypassrls
  nosuperuser nocreatedb nocreaterole noreplication connection limit 6;
grant connect on database postgres to zertainity_auth_gateway;
grant usage on schema zertainity_auth_pilot to zertainity_auth_gateway;

create function zertainity_auth_pilot.gateway_link(text,text,text,uuid)
returns boolean language sql security definer set search_path = ''
as $$ select zertainity_auth_pilot.link_approved_identity($1,$2,$3,$4) $$;
create function zertainity_auth_pilot.gateway_start(text,text,text,uuid,uuid)
returns boolean language sql security definer set search_path = ''
as $$ select zertainity_auth_pilot.create_challenge($1,$2,$3,$4,$5) $$;
create function zertainity_auth_pilot.gateway_consume(text,text)
returns table(provider text,canonical_id uuid,session_id uuid,started_at timestamptz,expires_at timestamptz)
language sql security definer set search_path = ''
as $$ select * from zertainity_auth_pilot.consume_challenge($1,$2) $$;

revoke all on function zertainity_auth_pilot.gateway_link(text,text,text,uuid),
  zertainity_auth_pilot.gateway_start(text,text,text,uuid,uuid),
  zertainity_auth_pilot.gateway_consume(text,text)
  from public,anon,authenticated,service_role;
grant zertainity_auth_link_bridge to postgres with set true;
grant zertainity_auth_challenge_bridge to postgres with set true;
grant create on schema zertainity_auth_pilot to zertainity_auth_link_bridge,zertainity_auth_challenge_bridge;
alter function zertainity_auth_pilot.gateway_link(text,text,text,uuid) owner to zertainity_auth_link_bridge;
alter function zertainity_auth_pilot.gateway_start(text,text,text,uuid,uuid) owner to zertainity_auth_challenge_bridge;
alter function zertainity_auth_pilot.gateway_consume(text,text) owner to zertainity_auth_challenge_bridge;
revoke create on schema zertainity_auth_pilot from zertainity_auth_link_bridge,zertainity_auth_challenge_bridge;
grant zertainity_auth_link_bridge to postgres with set false;
grant zertainity_auth_challenge_bridge to postgres with set false;
grant execute on function zertainity_auth_pilot.gateway_link(text,text,text,uuid),
  zertainity_auth_pilot.gateway_start(text,text,text,uuid,uuid),
  zertainity_auth_pilot.gateway_consume(text,text) to zertainity_auth_gateway;
commit;
-- Login activation is deliberately separate; no password in migration history.
