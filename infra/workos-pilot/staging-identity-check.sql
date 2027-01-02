-- Run only against the isolated staging project as postgres.
-- A deliberate subtransaction rollback removes all synthetic users, links and temporary role grants.
do $verify$
declare
  u1 uuid := '00000000-0000-4000-8000-000000000101';
  u2 uuid := '00000000-0000-4000-8000-000000000102';
  u3 uuid := '00000000-0000-4000-8000-000000000103';
  client text := 'client_synthetica';
  other_client text := 'client_syntheticb';
  r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_schema_privilege(r,'zertainity_identity','USAGE')
       or has_table_privilege(r,'zertainity_identity.identity_links','SELECT')
       or has_table_privilege(r,'zertainity_identity.identity_links','INSERT') then
      raise exception 'Unsafe API role privilege: %', r;
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname='zertainity_workos_bridge' and (rolcanlogin or rolbypassrls or rolcreaterole or rolcreatedb)) then
    raise exception 'Unsafe bridge role';
  end if;
  begin
    insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role)
      values (u1,'synthetic1@example.invalid',now(),now(),now(),'authenticated','authenticated'),
             (u2,'synthetic2@example.invalid',now(),now(),now(),'authenticated','authenticated'),
             (u3,'synthetic3@example.invalid',now(),now(),now(),'authenticated','authenticated');
    insert into zertainity_identity.approved_accounts(client_id,legacy_user_id)
      values (client,u1),(client,u2);
    execute 'grant zertainity_workos_bridge to postgres with set true';
    execute 'set local role zertainity_workos_bridge';
    insert into zertainity_identity.identity_links(client_id,workos_subject,legacy_user_id)
      values (client,'user_syntheticone',u1);
    if not exists (select 1 from zertainity_identity.identity_links where client_id=client and workos_subject='user_syntheticone' and legacy_user_id=u1) then
      raise exception 'Canonical UUID lookup failed';
    end if;
    begin
      insert into zertainity_identity.identity_links(client_id,workos_subject,legacy_user_id)
        values (client,'user_syntheticone',u2);
      raise exception 'Subject reassignment incorrectly accepted';
    exception when unique_violation then null;
    end;
    begin
      insert into zertainity_identity.identity_links(client_id,workos_subject,legacy_user_id)
        values (client,'user_synthetictwo',u1);
      raise exception 'Duplicate canonical identity incorrectly accepted';
    exception when unique_violation then null;
    end;
    begin
      insert into zertainity_identity.identity_links(client_id,workos_subject,legacy_user_id)
        values (client,'user_syntheticthree',u3);
      raise exception 'Unapproved account incorrectly accepted';
    exception when insufficient_privilege or foreign_key_violation then null;
    end;
    begin
      insert into zertainity_identity.identity_links(client_id,workos_subject,legacy_user_id)
        values (other_client,'user_syntheticfour',u1);
      raise exception 'Cross-environment account incorrectly accepted';
    exception when insufficient_privilege or foreign_key_violation then null;
    end;
    begin
      update zertainity_identity.identity_links set legacy_user_id=u2 where client_id=client;
      raise exception 'Bridge can reassign an identity';
    exception when insufficient_privilege then null;
    end;
    begin
      delete from zertainity_identity.identity_links where client_id=client;
      raise exception 'Bridge can delete an identity';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into zertainity_identity.approved_accounts(client_id,legacy_user_id) values (client,u3);
      raise exception 'Bridge can approve an account';
    exception when insufficient_privilege then null;
    end;
    execute 'reset role';
    delete from zertainity_identity.approved_accounts where client_id=client and legacy_user_id=u1;
    if exists (select 1 from zertainity_identity.identity_links where client_id=client and legacy_user_id=u1) then
      raise exception 'Revoking approval did not revoke link';
    end if;
    raise exception using errcode='ZT001', message='Intentional rollback after passing staging tests';
  exception when sqlstate 'ZT001' then null;
  end;
end;
$verify$;
