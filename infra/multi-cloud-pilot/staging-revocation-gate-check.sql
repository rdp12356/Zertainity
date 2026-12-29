-- Isolated synthetic fixtures, rolled back on completion.
do $test$
declare
  u uuid := '00000000-0000-4000-8000-000000002511';
  v uuid := '00000000-0000-4000-8000-000000002512';
  s uuid := '00000000-0000-4000-8000-000000002513';
  t uuid := '00000000-0000-4000-8000-000000002514';
  stale uuid := '00000000-0000-4000-8000-000000002515';
  expired uuid := '00000000-0000-4000-8000-000000002516';
  f text := 'https://securetoken.google.com/zertainity-staging';
  w text := 'https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M';
  fa text := 'revoke-all-firebase-sessions';
  wa text := 'revoke-one-workos-session';
  h text := repeat('a',64); b text := repeat('b',64);
  x uuid;
  r text;
  tbl text;
begin
  foreach r in array array['zertainity_auth_revoke_bridge','zertainity_workos_session_bridge'] loop
    foreach tbl in array array['revocation_intents','workos_session_intents','links','native_eligible'] loop
      if has_any_column_privilege(r,'zertainity_auth_pilot.'||tbl,'SELECT')
        or has_any_column_privilege(r,'zertainity_auth_pilot.'||tbl,'INSERT')
        or has_any_column_privilege(r,'zertainity_auth_pilot.'||tbl,'UPDATE')
        or has_table_privilege(r,'zertainity_auth_pilot.'||tbl,'DELETE')
        then raise exception 'Direct table ACL survived: % %',r,tbl; end if;
    end loop;
    if has_function_privilege(r,'zertainity_auth_pilot.lock_fresh_revocation_link(text,text,text,uuid,uuid)','EXECUTE')
      or has_function_privilege(r,'zertainity_auth_pilot.workos_session_link_allowed(uuid,text,text)','EXECUTE')
      then raise exception 'Private or obsolete gate exposed: %',r; end if;
  end loop;
  begin
    insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role)
      values(u,'revoke-gate-a@example.invalid',now(),now(),now(),'authenticated','authenticated'),
      (v,'revoke-gate-b@example.invalid',now(),now(),now(),'authenticated','authenticated');
    insert into auth.sessions(id,user_id,created_at,updated_at,not_after)
      values(s,u,now(),now(),null),(t,v,now(),now(),null),
      (stale,u,now()-interval '6 minutes',now(),null),(expired,u,now(),now(),now()-interval '1 second');
    insert into zertainity_auth_pilot.native_eligible(canonical_id,enabled) values(u,true),(v,true);
    insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id) values
      ('firebase',f,'gate-firebase-a',u),('firebase',f,'gate-firebase-b',v),
      ('workos',w,'user_gatea',u),('workos',w,'user_gateb',v);
    insert into zertainity_auth_pilot.links(provider,issuer,subject,canonical_id) values
      ('firebase',f,'gate-firebase-a',u),('firebase',f,'gate-firebase-b',v),
      ('workos',w,'user_gatea',u),('workos',w,'user_gateb',v);
    execute 'grant zertainity_auth_revoke_bridge,zertainity_workos_session_bridge to postgres with set true';
    execute 'set local role zertainity_auth_revoke_bridge';
    if not zertainity_auth_pilot.create_revocation_intent(h,b,fa,u,s,f,'gate-firebase-a') then raise exception 'valid Firebase intent denied'; end if;
    foreach x in array array[t,stale,expired,v,null::uuid] loop
      if zertainity_auth_pilot.create_revocation_intent(repeat('c',64),b,fa,u,x,f,'gate-firebase-a')
        or exists(select 1 from zertainity_auth_pilot.consume_revocation_intent(h,b,fa,u,x,f,'gate-firebase-a'))
        then raise exception 'invalid Firebase session accepted'; end if;
    end loop;
    execute 'reset role';
    execute 'set local role zertainity_workos_session_bridge';
    if not zertainity_auth_pilot.workos_session_link_allowed(u,s,w,'user_gatea')
      or not zertainity_auth_pilot.create_workos_session_intent(h,b,wa,u,s,w,'user_gatea','session_gate')
      then raise exception 'valid WorkOS intent denied'; end if;
    foreach x in array array[t,stale,expired,v,null::uuid] loop
      if zertainity_auth_pilot.workos_session_link_allowed(u,x,w,'user_gatea')
        or zertainity_auth_pilot.create_workos_session_intent(repeat('c',64),b,wa,u,x,w,'user_gatea','session_gate')
        or zertainity_auth_pilot.consume_workos_session_intent(h,b,wa,u,x,w,'user_gatea','session_gate')
        then raise exception 'invalid WorkOS session accepted'; end if;
    end loop;
    execute 'reset role';
    delete from auth.sessions where id=s;
    execute 'set local role zertainity_auth_revoke_bridge';
    if exists(select 1 from zertainity_auth_pilot.consume_revocation_intent(h,b,fa,u,s,f,'gate-firebase-a'))
      or zertainity_auth_pilot.create_revocation_intent(repeat('c',64),b,fa,u,s,f,'gate-firebase-a')
      or not zertainity_auth_pilot.create_revocation_intent(repeat('d',64),b,fa,v,t,f,'gate-firebase-b')
      then raise exception 'Firebase logout or other-account isolation failed'; end if;
    execute 'reset role';
    execute 'set local role zertainity_workos_session_bridge';
    if zertainity_auth_pilot.workos_session_link_allowed(u,s,w,'user_gatea')
      or zertainity_auth_pilot.consume_workos_session_intent(h,b,wa,u,s,w,'user_gatea','session_gate')
      or zertainity_auth_pilot.create_workos_session_intent(repeat('c',64),b,wa,u,s,w,'user_gatea','session_gate')
      or not zertainity_auth_pilot.workos_session_link_allowed(v,t,w,'user_gateb')
      then raise exception 'WorkOS logout or other-account isolation failed'; end if;
    execute 'reset role';
    raise exception using errcode='ZT025',message='intentional rollback';
  exception when sqlstate 'ZT025' then null;
  end;
end;
$test$;
