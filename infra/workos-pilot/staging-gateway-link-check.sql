-- Staging-only positive and negative checks through the runtime function.
-- Every synthetic account, approval, link, and temporary membership rolls back.
do $verify$
declare
  u1 uuid := '00000000-0000-4000-8000-000000000311';
  u2 uuid := '00000000-0000-4000-8000-000000000312';
  u3 uuid := '00000000-0000-4000-8000-000000000313';
  c text := 'client_01MASPQZ98FNZNXQ5S989QH13M';
begin
  begin
    insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role)
      values (u1,'gateway1@example.invalid',now(),now(),now(),'authenticated','authenticated'),
             (u2,'gateway2@example.invalid',now(),now(),now(),'authenticated','authenticated'),
             (u3,'gateway3@example.invalid',now(),now(),now(),'authenticated','authenticated');
    insert into zertainity_identity.approved_accounts(client_id,legacy_user_id)
      values (c,u1),(c,u2),('client_other',u3);
    execute 'grant zertainity_workos_gateway to postgres with set true';
    execute 'set local role zertainity_workos_gateway';
    if not zertainity_identity.gateway_link('user_gatewayone',u1)
       or not zertainity_identity.gateway_link('user_gatewayone',u1) then
      raise exception 'Initial/idempotent link failed through gateway';
    end if;
    if zertainity_identity.gateway_link('user_gatewayone',u2)
       or zertainity_identity.gateway_link('user_gatewaytwo',u1)
       or zertainity_identity.gateway_link('user_gatewaythree',u3) then
      raise exception 'Conflict or cross-client link accepted';
    end if;
    begin
      perform * from zertainity_identity.identity_links;
      raise exception 'Gateway can access link table directly';
    exception when insufficient_privilege then null;
    end;
    execute 'reset role';
    delete from zertainity_identity.approved_accounts where client_id=c and legacy_user_id=u1;
    execute 'set local role zertainity_workos_gateway';
    if zertainity_identity.gateway_link('user_gatewayone',u1) then
      raise exception 'Revoked account linked';
    end if;
    raise exception using errcode='ZT004', message='Intentional rollback after gateway tests';
  exception when sqlstate 'ZT004' then null;
  end;
end;
$verify$;
