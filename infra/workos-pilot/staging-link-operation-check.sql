-- Synthetic transactional test; no lasting accounts, approvals or links.
do $test$
declare
  u1 uuid := '00000000-0000-4000-8000-000000000201';
  u2 uuid := '00000000-0000-4000-8000-000000000202';
  u3 uuid := '00000000-0000-4000-8000-000000000203';
  c text := 'client_syntheticlink';
  r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(r,'zertainity_identity.link_approved_account(text,text,uuid)','EXECUTE') then
      raise exception 'Unsafe function grant: %',r;
    end if;
  end loop;
  begin
    insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role)
      values (u1,'link1@example.invalid',now(),now(),now(),'authenticated','authenticated'),
             (u2,'link2@example.invalid',now(),now(),now(),'authenticated','authenticated'),
             (u3,'link3@example.invalid',now(),now(),now(),'authenticated','authenticated');
    insert into zertainity_identity.approved_accounts(client_id,legacy_user_id) values (c,u1),(c,u2);
    execute 'grant zertainity_workos_bridge to postgres with set true';
    execute 'set local role zertainity_workos_bridge';
    if not zertainity_identity.link_approved_account(c,'user_linkone',u1)
       or not zertainity_identity.link_approved_account(c,'user_linkone',u1) then
      raise exception 'Initial or idempotent link failed';
    end if;
    if zertainity_identity.link_approved_account(c,'user_linkone',u2)
       or zertainity_identity.link_approved_account(c,'user_linktwo',u1)
       or zertainity_identity.link_approved_account(c,'user_linkthree',u3)
       or zertainity_identity.link_approved_account('client_wrong','user_linkfour',u1)
       or zertainity_identity.link_approved_account(c,'invalid',u2) then
      raise exception 'Unsafe mapping accepted';
    end if;
    execute 'reset role';
    delete from zertainity_identity.approved_accounts where client_id=c and legacy_user_id=u1;
    execute 'set local role zertainity_workos_bridge';
    if zertainity_identity.link_approved_account(c,'user_linkone',u1) then
      raise exception 'Revoked mapping accepted';
    end if;
    raise exception using errcode='ZT002', message='Rollback after passing link operation checks';
  exception when sqlstate 'ZT002' then null;
  end;
end;
$test$;
