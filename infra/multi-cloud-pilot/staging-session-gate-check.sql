-- Synthetic SQL only; does not simulate an actual provider authentication.
-- The subtransaction rolls back all fixtures even on a passing test.
do $test$
declare
  a uuid:='00000000-0000-4000-8000-000000001701';
  b uuid:='00000000-0000-4000-8000-000000001702';
  sa uuid:='00000000-0000-4000-8000-000000001711';
  sb uuid:='00000000-0000-4000-8000-000000001712';
  stale uuid:='00000000-0000-4000-8000-000000001713';
  expired uuid:='00000000-0000-4000-8000-000000001714';
  f text:='https://securetoken.google.com/zertainity-staging';
  w text:='https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M';
  r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(r,'zertainity_auth_pilot.gateway_session(uuid,uuid)','EXECUTE')
       or has_function_privilege(r,'zertainity_auth_pilot.gateway_link(text,text,text,uuid,uuid)','EXECUTE')
       then raise exception 'Public API role can invoke private gate'; end if;
  end loop;
  if has_schema_privilege('zertainity_auth_gateway','auth','USAGE')
    or has_table_privilege('zertainity_auth_gateway','auth.sessions','SELECT')
    or has_table_privilege('zertainity_auth_gateway','auth.users','SELECT')
    or has_function_privilege('zertainity_auth_gateway','zertainity_auth_pilot.gateway_link(text,text,text,uuid)','EXECUTE')
    or not has_function_privilege('zertainity_auth_gateway','zertainity_auth_pilot.gateway_session(uuid,uuid)','EXECUTE')
    or not has_function_privilege('zertainity_auth_gateway','zertainity_auth_pilot.gateway_link(text,text,text,uuid,uuid)','EXECUTE')
    then raise exception 'Gateway privilege boundary incorrect'; end if;
  begin
    insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role,is_anonymous,is_sso_user,is_super_admin)
      values(a,'link-gate-1701@example.invalid',now(),now(),now(),'authenticated','authenticated',false,false,false),
            (b,'link-gate-1702@example.invalid',now(),now(),now(),'authenticated','authenticated',false,false,false);
    insert into auth.sessions(id,user_id,created_at,updated_at,not_after)
      values(sa,a,now()-interval '30 seconds',now(),now()+interval '1 hour'),
            (sb,b,now()-interval '30 seconds',now(),null),
            (stale,a,now()-interval '6 minutes',now(),null),
            (expired,a,now()-interval '1 minute',now(),now()-interval '10 seconds');
    insert into zertainity_auth_pilot.native_eligible(canonical_id,enabled) values(a,true),(b,false);
    insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id)
      values('firebase',f,'firebase-gate-1701',a),('workos',w,'user_gate1701',a),
            ('firebase',f,'firebase-gate-1702',b);
    execute 'grant zertainity_auth_gateway to postgres with set true';
    execute 'set local role zertainity_auth_gateway';
    if not exists(select 1 from zertainity_auth_pilot.gateway_session(sa,a) where active and not privileged)
       then raise exception 'Fresh session not resolved'; end if;
    if exists(select 1 from zertainity_auth_pilot.gateway_session(sa,b))
       or exists(select 1 from zertainity_auth_pilot.gateway_session(sb,b))
       or exists(select 1 from zertainity_auth_pilot.gateway_session(stale,a))
       or exists(select 1 from zertainity_auth_pilot.gateway_session(expired,a))
       then raise exception 'Session gate accepted an unsafe identity'; end if;
    if zertainity_auth_pilot.gateway_link('firebase',f,'firebase-gate-1701',a,sb)
       or zertainity_auth_pilot.gateway_link('firebase',f,'firebase-gate-1702',b,sb)
       or zertainity_auth_pilot.gateway_link('firebase',f,'firebase-gate-1702',a,sa)
       or zertainity_auth_pilot.gateway_link('firebase',f,'unapproved',a,sa)
       or zertainity_auth_pilot.gateway_link('firebase',f,'firebase-gate-1701',a,stale)
       or zertainity_auth_pilot.gateway_link('firebase',f,'firebase-gate-1701',a,expired)
       then raise exception 'Cross-account or inactive link accepted'; end if;
    if not zertainity_auth_pilot.gateway_link('firebase',f,'firebase-gate-1701',a,sa)
       or not zertainity_auth_pilot.gateway_link('workos',w,'user_gate1701',a,sa)
       then raise exception 'Approved links failed'; end if;
    execute 'reset role';
    update auth.users set banned_until=now()+interval '1 hour' where id=a;
    execute 'set local role zertainity_auth_gateway';
    if exists(select 1 from zertainity_auth_pilot.gateway_session(sa,a))
      or zertainity_auth_pilot.gateway_link('firebase',f,'firebase-gate-1701',a,sa)
      then raise exception 'Disabled account accepted'; end if;
    execute 'reset role';
    update auth.users set banned_until=null where id=a;
    update zertainity_auth_pilot.native_eligible set enabled=false where canonical_id=a;
    execute 'set local role zertainity_auth_gateway';
    if zertainity_auth_pilot.gateway_link('firebase',f,'firebase-gate-1701',a,sa)
      then raise exception 'Eligibility revoked but link accepted'; end if;
    execute 'reset role';
    update zertainity_auth_pilot.native_eligible set enabled=true where canonical_id=a;
    delete from auth.sessions where id=sa;
    execute 'set local role zertainity_auth_gateway';
    if exists(select 1 from zertainity_auth_pilot.gateway_session(sa,a))
       or zertainity_auth_pilot.gateway_link('workos',w,'user_gate1701',a,sa)
      then raise exception 'Revoked session accepted'; end if;
    execute 'reset role';
    raise exception using errcode='ZT017',message='Intentional rollback after successful session-gate regression';
  exception when sqlstate 'ZT017' then null;
  end;
end;
$test$;
