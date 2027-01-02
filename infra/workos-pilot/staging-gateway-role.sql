-- Isolated staging only. The runtime role can execute one pinned-client
-- operation, but cannot read/write the identity tables directly.
create role zertainity_workos_gateway nologin noinherit nobypassrls
  nosuperuser nocreatedb nocreaterole noreplication connection limit 6;
grant connect on database postgres to zertainity_workos_gateway;
grant usage on schema zertainity_identity to zertainity_workos_gateway;

create function zertainity_identity.gateway_link(p_workos_subject text, p_legacy_user_id uuid)
returns boolean language sql security definer set search_path = ''
as $$
  select zertainity_identity.link_approved_account(
    'client_01MASPQZ98FNZNXQ5S989QH13M', p_workos_subject, p_legacy_user_id
  );
$$;
revoke all on function zertainity_identity.gateway_link(text,uuid) from public, anon, authenticated, service_role;
-- Set the owner to the restricted, non-login bridge instead of postgres.
grant zertainity_workos_bridge to postgres with set true;
grant create on schema zertainity_identity to zertainity_workos_bridge;
alter function zertainity_identity.gateway_link(text,uuid) owner to zertainity_workos_bridge;
revoke create on schema zertainity_identity from zertainity_workos_bridge;
grant zertainity_workos_bridge to postgres with set false;
grant execute on function zertainity_identity.gateway_link(text,uuid) to zertainity_workos_gateway;

-- Leave the role inert until a separate, private credential handoff.
