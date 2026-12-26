-- Isolated staging only. Atomic, idempotent mapping; no privilege elevation.
create function zertainity_identity.link_approved_account(
  p_client_id text, p_workos_subject text, p_legacy_user_id uuid
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  insert into zertainity_identity.identity_links(client_id, workos_subject, legacy_user_id)
    select p_client_id, p_workos_subject, p_legacy_user_id
    where exists (
      select 1 from zertainity_identity.approved_accounts a
      where a.client_id = p_client_id and a.legacy_user_id = p_legacy_user_id
    )
    on conflict do nothing;
  return exists (
    select 1 from zertainity_identity.identity_links l
    where l.client_id = p_client_id and l.workos_subject = p_workos_subject
      and l.legacy_user_id = p_legacy_user_id
  );
exception when foreign_key_violation or check_violation then
  -- A revoked approval or invalid identifier is never a successful link.
  return false;
end;
$$;
revoke all on function zertainity_identity.link_approved_account(text,text,uuid) from public, anon, authenticated, service_role;
grant execute on function zertainity_identity.link_approved_account(text,text,uuid) to zertainity_workos_bridge;
