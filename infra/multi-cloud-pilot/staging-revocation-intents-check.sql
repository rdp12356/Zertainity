-- Synthetic-only rollback regression. Never use real account identifiers.
do $test$
declare
  u uuid := '00000000-0000-4000-8000-000000000401';
  v uuid := '00000000-0000-4000-8000-000000000402';
  s uuid := '00000000-0000-4000-8000-000000000403';
  f text := 'https://securetoken.google.com/zertainity-staging';
  a text := 'revoke-all-firebase-sessions';
  h text := repeat('a',64); b text := repeat('b',64);
  h2 text := repeat('c',64); h3 text := repeat('d',64);
  role_name text;
begin
  foreach role_name in array array['anon','authenticated','service_role','zertainity_auth_gateway','zertainity_auth_link_bridge','zertainity_auth_challenge_bridge','zertainity_auth_native_bridge'] loop
    if has_table_privilege(role_name,'zertainity_auth_pilot.revocation_intents','SELECT')
      or has_function_privilege(role_name,'zertainity_auth_pilot.create_revocation_intent(text,text,text,uuid,uuid,text,text)','EXECUTE')
      or has_function_privilege(role_name,'zertainity_auth_pilot.consume_revocation_intent(text,text,text,uuid,uuid,text,text)','EXECUTE')
      then raise exception 'Unauthorized role: %',role_name; end if;
  end loop;
  begin
    insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role)
      values(u,'revocation-fixture-1@example.invalid',now(),now(),now(),'authenticated','authenticated'),
            (v,'revocation-fixture-2@example.invalid',now(),now(),now(),'authenticated','authenticated');
    insert into auth.sessions(id,user_id,created_at,updated_at) values(s,u,now(),now());
    insert into zertainity_auth_pilot.native_eligible(canonical_id,enabled) values(u,true),(v,true);
    insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id)
      values('firebase',f,'synthetic-revoke-1',u),('firebase',f,'synthetic-revoke-2',v);
    insert into zertainity_auth_pilot.links(provider,issuer,subject,canonical_id)
      values('firebase',f,'synthetic-revoke-1',u),('firebase',f,'synthetic-revoke-2',v);
    execute 'grant zertainity_auth_revoke_bridge to postgres with set true';
    execute 'set local role zertainity_auth_revoke_bridge';
    if not zertainity_auth_pilot.create_revocation_intent(h,b,a,u,s,f,'synthetic-revoke-1') then raise exception 'create failed'; end if;
    if zertainity_auth_pilot.create_revocation_intent(h,b,a,u,s,f,'synthetic-revoke-1')
       or zertainity_auth_pilot.create_revocation_intent(h2,b,a,v,s,f,'synthetic-revoke-1')
       or zertainity_auth_pilot.create_revocation_intent(h2,b,'unapproved-action',u,s,f,'synthetic-revoke-1')
       then raise exception 'invalid creation accepted'; end if;
    if exists(select 1 from zertainity_auth_pilot.consume_revocation_intent(h,repeat('f',64),a,u,s,f,'synthetic-revoke-1'))
       or exists(select 1 from zertainity_auth_pilot.consume_revocation_intent(h,b,a,v,s,f,'synthetic-revoke-1'))
       or exists(select 1 from zertainity_auth_pilot.consume_revocation_intent(h,b,a,u,v,f,'synthetic-revoke-1'))
       or exists(select 1 from zertainity_auth_pilot.consume_revocation_intent(h,b,a,u,s,f,'synthetic-revoke-2'))
       then raise exception 'mismatched consume accepted'; end if;
    if not exists(select 1 from zertainity_auth_pilot.consume_revocation_intent(h,b,a,u,s,f,'synthetic-revoke-1'))
       or exists(select 1 from zertainity_auth_pilot.consume_revocation_intent(h,b,a,u,s,f,'synthetic-revoke-1'))
       then raise exception 'single use failed'; end if;
    if not zertainity_auth_pilot.create_revocation_intent(h2,b,a,u,s,f,'synthetic-revoke-1')
       or not zertainity_auth_pilot.create_revocation_intent(h3,b,a,u,s,f,'synthetic-revoke-1') then raise exception 'fixtures failed'; end if;
    begin
      update zertainity_auth_pilot.revocation_intents set subject='synthetic-revoke-2';
      raise exception 'intent reassignment allowed';
    exception when insufficient_privilege then null; end;
    execute 'reset role';
    update zertainity_auth_pilot.native_eligible set enabled=false where canonical_id=u;
    execute 'set local role zertainity_auth_revoke_bridge';
    if exists(select 1 from zertainity_auth_pilot.consume_revocation_intent(h2,b,a,u,s,f,'synthetic-revoke-1'))
       then raise exception 'disabled link accepted'; end if;
    execute 'reset role';
    update zertainity_auth_pilot.native_eligible set enabled=true where canonical_id=u;
    update zertainity_auth_pilot.revocation_intents set started_at=now()-interval '10 minutes',expires_at=now()-interval '5 minutes' where state_hash=h2;
    execute 'set local role zertainity_auth_revoke_bridge';
    if exists(select 1 from zertainity_auth_pilot.consume_revocation_intent(h2,b,a,u,s,f,'synthetic-revoke-1'))
       then raise exception 'expired intent accepted'; end if;
    execute 'reset role';
    delete from zertainity_auth_pilot.approvals where provider='firebase' and canonical_id=u;
    if exists(select 1 from zertainity_auth_pilot.revocation_intents where state_hash=h3) then raise exception 'unlink cascade failed'; end if;
    raise exception using errcode='ZT014',message='intentional fixture rollback after passing checks';
  exception when sqlstate 'ZT014' then null;
  end;
end;
$test$;
