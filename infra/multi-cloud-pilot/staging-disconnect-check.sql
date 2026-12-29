-- Synthetic SQL claims only, not cryptographic provider JWT tests.
do $test$
declare
  a uuid:='00000000-0000-4000-8000-000000002301';
  b uuid:='00000000-0000-4000-8000-000000002302';
  sa uuid:='00000000-0000-4000-8000-000000002311';
  sb uuid:='00000000-0000-4000-8000-000000002312';
  f text:='https://securetoken.google.com/zertainity-staging';
  w text:='https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M';
  claims jsonb:=jsonb_build_object('role','authenticated','exp',extract(epoch from statement_timestamp())+300);
  fb jsonb; wo jsonb; native jsonb; c jsonb; result jsonb; r text; n integer;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(r,'zertainity_auth_pilot.gateway_disconnect(text,uuid,uuid)','EXECUTE')
       or has_function_privilege(r,'zertainity_auth_pilot.lock_fresh_link_session(uuid,uuid)','EXECUTE')
       or has_table_privilege(r,'zertainity_auth_pilot.reconnect_blocks','SELECT') then
      raise exception 'Private disconnect boundary leaked';
    end if;
  end loop;
  if has_function_privilege('authenticated','zertainity_auth_pilot.native_status()','EXECUTE')
     or has_table_privilege('zertainity_auth_gateway','zertainity_auth_pilot.approvals','DELETE')
     or has_table_privilege('zertainity_auth_gateway','zertainity_auth_pilot.reconnect_blocks','SELECT')
     or not has_function_privilege('zertainity_auth_gateway','zertainity_auth_pilot.gateway_disconnect(text,uuid,uuid)','EXECUTE')
    then raise exception 'Incorrect runtime privilege'; end if;
  begin
    insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role,is_anonymous,is_sso_user,is_super_admin)
      values(a,'disconnect-2301@example.invalid',now(),now(),now(),'authenticated','authenticated',false,false,false),
            (b,'disconnect-2302@example.invalid',now(),now(),now(),'authenticated','authenticated',false,false,false);
    insert into auth.sessions(id,user_id,created_at,updated_at) values(sa,a,now(),now()),(sb,b,now(),now());
    insert into zertainity_auth_pilot.native_eligible(canonical_id,enabled) values(a,true),(b,true);
    insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id)
      values('firebase',f,'disconnect-2301',a),('firebase',f,'disconnect-2302',b),('workos',w,'user_disconnect2301',a);
    insert into zertainity_auth_pilot.links(provider,issuer,subject,canonical_id)
      select provider,issuer,subject,canonical_id from zertainity_auth_pilot.approvals where canonical_id in (a,b);
    fb:=claims||jsonb_build_object('iss',f,'aud','zertainity-staging','sub','disconnect-2301','email_verified',true,'firebase',jsonb_build_object('sign_in_provider','password'));
    wo:=claims||jsonb_build_object('iss',w,'client_id','client_01MASPQZ98FNZNXQ5S989QH13M','sub','user_disconnect2301','sid','session_disconnect2301');
    native:=claims||jsonb_build_object('iss','https://ukkqhhwsshbathamszbi.supabase.co/auth/v1','aud','authenticated','sub',a,'session_id',sa,'is_anonymous',false);
    execute 'set local role authenticated';
    foreach c in array array[fb,wo,native] loop
      perform set_config('request.jwt.claims',c::text,true);
      result:=public.zertainity_staging_auth_status();
      if result->'linked' is distinct from 'true'::jsonb or result->>'canonical_id' is distinct from a::text then raise exception 'Current eligible link did not resolve'; end if;
    end loop;
    foreach c in array array[native-'session_id',native||jsonb_build_object('session_id',sb)] loop
      perform set_config('request.jwt.claims',c::text,true);
      if public.zertainity_staging_auth_status()->'linked' is distinct from 'false'::jsonb then raise exception 'Invalid native session accepted'; end if;
    end loop;
    execute 'reset role';
    update auth.users set banned_until=now()+interval '1 hour' where id=a;
    execute 'set local role authenticated';
    foreach c in array array[fb,wo,native] loop
      perform set_config('request.jwt.claims',c::text,true);
      result:=public.zertainity_staging_auth_status();
      if result->'linked' is distinct from 'false'::jsonb or result->'canonical_id' is distinct from 'null'::jsonb then raise exception 'Banned user resolved'; end if;
    end loop;
    execute 'reset role';
    update auth.users set banned_until=null where id=a;
    execute 'grant zertainity_auth_gateway to postgres with set true';
    execute 'set local role zertainity_auth_gateway';
    if zertainity_auth_pilot.gateway_start(repeat('1',64),repeat('2',64),'firebase',a,sb)
       or zertainity_auth_pilot.gateway_disconnect('firebase',a,sb)
       or zertainity_auth_pilot.gateway_disconnect('supabase',a,sa)
       then raise exception 'Cross-account or unsupported disconnect accepted'; end if;
    if not zertainity_auth_pilot.gateway_start(repeat('1',64),repeat('2',64),'firebase',a,sa) then raise exception 'Expected fresh start'; end if;
    if not zertainity_auth_pilot.gateway_disconnect('firebase',a,sa) then raise exception 'Expected fresh canonical disconnect'; end if;
    if zertainity_auth_pilot.gateway_disconnect('firebase',a,sa) then raise exception 'Disconnected twice'; end if;
    select count(*) into n from zertainity_auth_pilot.gateway_consume(repeat('1',64),repeat('2',64));
    if n<>0 then raise exception 'Old challenge survived disconnect'; end if;
    execute 'reset role';
    if exists(select 1 from zertainity_auth_pilot.approvals where provider='firebase' and canonical_id=a)
       or exists(select 1 from zertainity_auth_pilot.links where provider='firebase' and canonical_id=a)
       or not exists(select 1 from zertainity_auth_pilot.links where provider='firebase' and canonical_id=b)
       or not exists(select 1 from zertainity_auth_pilot.links where provider='workos' and canonical_id=a)
       then raise exception 'Disconnect did not preserve exact account/provider boundary'; end if;
    execute 'set local role authenticated';
    perform set_config('request.jwt.claims',fb::text,true);
    if public.zertainity_staging_auth_status()->'linked' is distinct from 'false'::jsonb then raise exception 'Disconnected token resolved'; end if;
    execute 'reset role';
    insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id) values('firebase',f,'disconnect-2301',a);
    execute 'set local role zertainity_auth_gateway';
    if zertainity_auth_pilot.gateway_start(repeat('3',64),repeat('2',64),'firebase',a,sa)
       or zertainity_auth_pilot.gateway_link('firebase',f,'disconnect-2301',a,sa)
       then raise exception 'Reapproval bypassed reconnect cooldown'; end if;
    execute 'reset role';
    update zertainity_auth_pilot.reconnect_blocks set blocked_until=clock_timestamp()-interval '1 second' where canonical_id=a and provider='firebase';
    execute 'set local role zertainity_auth_gateway';
    if not zertainity_auth_pilot.gateway_start(repeat('3',64),repeat('2',64),'firebase',a,sa) then raise exception 'New approved start after cooldown failed'; end if;
    if not zertainity_auth_pilot.gateway_link('firebase',f,'disconnect-2301',a,sa) then raise exception 'New approved link after cooldown failed'; end if;
    execute 'reset role';
    delete from auth.sessions where id=sa;
    execute 'set local role authenticated';
    perform set_config('request.jwt.claims',native::text,true);
    if public.zertainity_staging_auth_status()->'linked' is distinct from 'false'::jsonb then raise exception 'Deleted native session accepted'; end if;
    execute 'reset role';
    raise exception using errcode='ZT023',message='Intentional rollback after successful disconnect regression';
  exception when sqlstate 'ZT023' then null;
  end;
end;
$test$;
