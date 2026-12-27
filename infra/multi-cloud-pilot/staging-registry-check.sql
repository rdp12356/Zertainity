-- Synthetic regression in a subtransaction that always rolls back.
do $verify$
declare
  u1 uuid := '00000000-0000-4000-8000-000000000201';
  u2 uuid := '00000000-0000-4000-8000-000000000202';
  f text := 'https://securetoken.google.com/zertainity-staging';
  w text := 'https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M';
  r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if (r <> 'authenticated' and has_schema_privilege(r,'zertainity_auth_pilot','USAGE'))
      or has_table_privilege(r,'zertainity_auth_pilot.approvals','SELECT')
      or has_table_privilege(r,'zertainity_auth_pilot.links','SELECT')
      or has_table_privilege(r,'zertainity_auth_pilot.links','INSERT')
      or has_function_privilege(r,'zertainity_auth_pilot.link_approved_identity(text,text,text,uuid)','EXECUTE')
      then raise exception 'API role has unsafe privileges: %',r;
    end if;
  end loop;
  if not exists(select 1 from pg_roles where rolname='zertainity_auth_link_bridge'
    and not rolcanlogin and not rolbypassrls and not rolcreaterole and not rolcreatedb)
    then raise exception 'Unsafe bridge role'; end if;
  begin
    insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role)
      values(u1,'auth-pilot-1@example.invalid',now(),now(),now(),'authenticated','authenticated'),
            (u2,'auth-pilot-2@example.invalid',now(),now(),now(),'authenticated','authenticated');
    insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id)
      values('firebase',f,'firebase_synthetic_1',u1),('workos',w,'user_synthetic1',u1),
            ('firebase',f,'firebase_synthetic_2',u2);
    begin
      insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id)
        values('firebase','https://securetoken.google.com/other-project','invalid',u1);
      raise exception 'Wrong issuer accepted';
    exception when check_violation then null;
    end;
    execute 'grant zertainity_auth_link_bridge to postgres with set true';
    execute 'set local role zertainity_auth_link_bridge';
    if not zertainity_auth_pilot.link_approved_identity('firebase',f,'firebase_synthetic_1',u1) then
      raise exception 'Valid Firebase link failed'; end if;
    if not zertainity_auth_pilot.link_approved_identity('workos',w,'user_synthetic1',u1) then
      raise exception 'Valid WorkOS link failed'; end if;
    if not zertainity_auth_pilot.link_approved_identity('firebase',f,'firebase_synthetic_1',u1) then
      raise exception 'Idempotent link failed'; end if;
    if zertainity_auth_pilot.link_approved_identity('firebase',f,'firebase_synthetic_1',u2)
      or zertainity_auth_pilot.link_approved_identity('firebase',f,'firebase_synthetic_2',u1)
      or zertainity_auth_pilot.link_approved_identity('firebase',f,'unapproved',u1)
      or zertainity_auth_pilot.link_approved_identity('firebase','https://securetoken.google.com/other-project','firebase_synthetic_1',u1)
      then raise exception 'Unsafe link accepted'; end if;
    begin
      update zertainity_auth_pilot.links set canonical_id=u2 where canonical_id=u1;
      raise exception 'Bridge can reassign';
    exception when insufficient_privilege then null; end;
    begin
      delete from zertainity_auth_pilot.links where canonical_id=u1;
      raise exception 'Bridge can delete';
    exception when insufficient_privilege then null; end;
    begin
      insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id)
      values('workos',w,'user_synthetic2',u2);
      raise exception 'Bridge can approve';
    exception when insufficient_privilege then null; end;
    execute 'reset role';
    delete from zertainity_auth_pilot.approvals where provider='firebase' and canonical_id=u1;
    if exists(select 1 from zertainity_auth_pilot.links where provider='firebase' and canonical_id=u1)
      then raise exception 'Revocation did not cascade'; end if;
    raise exception using errcode='ZT002',message='Intentional rollback after passing tests';
  exception when sqlstate 'ZT002' then null;
  end;
end;
$verify$;
