-- Isolated staging rollback only, with no real user or session identifiers.
do $test$
declare
 u uuid:='00000000-0000-4000-8000-000000000421'; s uuid:='00000000-0000-4000-8000-000000000422';
 w text:='https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M';
 a text:='revoke-one-workos-session'; h text:=repeat('a',64); b text:=repeat('b',64); h2 text:=repeat('c',64);
 r text;
begin
 foreach r in array array['anon','authenticated','service_role','zertainity_auth_gateway','zertainity_auth_revoke_bridge'] loop
  if has_table_privilege(r,'zertainity_auth_pilot.workos_session_intents','SELECT') or
    has_function_privilege(r,'zertainity_auth_pilot.consume_workos_session_intent(text,text,text,uuid,uuid,text,text,text)','EXECUTE')
    then raise exception 'unsafe role: %',r; end if;
 end loop;
 begin
  insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role) values(u,'workos-session-fixture@example.invalid',now(),now(),now(),'authenticated','authenticated');
  insert into auth.sessions(id,user_id,created_at,updated_at) values(s,u,now(),now());
  insert into zertainity_auth_pilot.native_eligible(canonical_id,enabled) values(u,true);
  insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id) values('workos',w,'user_synthetic',u);
  insert into zertainity_auth_pilot.links(provider,issuer,subject,canonical_id) values('workos',w,'user_synthetic',u);
  execute 'grant zertainity_workos_session_bridge to postgres with set true';
  execute 'set local role zertainity_workos_session_bridge';
  if not zertainity_auth_pilot.workos_session_link_allowed(u,s,w,'user_synthetic') or zertainity_auth_pilot.workos_session_link_allowed(u,s,w,'user_other') then raise exception 'link check failed';end if;
  if not zertainity_auth_pilot.create_workos_session_intent(h,b,a,u,s,w,'user_synthetic','session_fixture')
   or zertainity_auth_pilot.create_workos_session_intent(h2,b,a,u,s,w,'user_other','session_fixture') then raise exception 'creation failed';end if;
  if zertainity_auth_pilot.consume_workos_session_intent(h,b,a,u,s,w,'user_synthetic','session_other') or
   zertainity_auth_pilot.consume_workos_session_intent(h,repeat('f',64),a,u,s,w,'user_synthetic','session_fixture') then raise exception 'wrong target accepted';end if;
  if not zertainity_auth_pilot.consume_workos_session_intent(h,b,a,u,s,w,'user_synthetic','session_fixture') or
   zertainity_auth_pilot.consume_workos_session_intent(h,b,a,u,s,w,'user_synthetic','session_fixture') then raise exception 'single-use failed';end if;
  if not zertainity_auth_pilot.create_workos_session_intent(h2,b,a,u,s,w,'user_synthetic','session_fixture') then raise exception 'second fixture failed';end if;
  execute 'reset role';
  update zertainity_auth_pilot.native_eligible set enabled=false where canonical_id=u;
  execute 'set local role zertainity_workos_session_bridge';
  if zertainity_auth_pilot.consume_workos_session_intent(h2,b,a,u,s,w,'user_synthetic','session_fixture') then raise exception 'disabled accepted';end if;
  execute 'reset role';
  raise exception using errcode='ZT016',message='intentional rollback';
 exception when sqlstate 'ZT016' then null;
 end;
end;
$test$;
