-- Synthetic transaction only: SQL request-claim simulation, NOT a cryptographic JWT test.
-- All fixture rows and configuration changes roll back on success or failure.
do $test$
declare
  u1 uuid := '00000000-0000-4000-8000-000000000601';
  u2 uuid := '00000000-0000-4000-8000-000000000602';
  s1 uuid := '00000000-0000-4000-8000-000000000611';
  f text := 'https://securetoken.google.com/zertainity-staging';
  w text := 'https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M';
  b jsonb := jsonb_build_object('role','authenticated','exp',extract(epoch from statement_timestamp())+300);
  fb jsonb; wo jsonb; sb jsonb; result jsonb; c jsonb;
begin
  begin
    insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role)
      values(u1,'native-pilot-601@example.invalid',now(),now(),now(),'authenticated','authenticated'),
            (u2,'native-pilot-602@example.invalid',now(),now(),now(),'authenticated','authenticated');
    insert into auth.sessions(id,user_id,created_at,updated_at) values(s1,u1,now(),now());
    insert into zertainity_auth_pilot.native_eligible(canonical_id,enabled) values(u1,true),(u2,false);
    insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id)
      values('firebase',f,'native-firebase-601',u1),('workos',w,'user_native601',u1),('firebase',f,'native-firebase-602',u2);
    insert into zertainity_auth_pilot.links(provider,issuer,subject,canonical_id)
      values('firebase',f,'native-firebase-601',u1),('workos',w,'user_native601',u1),('firebase',f,'native-firebase-602',u2);
    fb := b||jsonb_build_object('iss',f,'aud','zertainity-staging','sub','native-firebase-601',
      'email_verified',true,'firebase',jsonb_build_object('sign_in_provider','password'));
    wo := b||jsonb_build_object('iss',w,'client_id','client_01MASPQZ98FNZNXQ5S989QH13M','sub','user_native601','sid','session_native601');
    sb := b||jsonb_build_object('iss','https://ukkqhhwsshbathamszbi.supabase.co/auth/v1',
      'aud','authenticated','sub',u1,'session_id',s1,'is_anonymous',false);
    execute 'set local role authenticated';
    foreach c in array array[fb,wo,sb] loop
      perform set_config('request.jwt.claims',c::text,true);
      result:=public.zertainity_staging_auth_status();
      if result->'linked' is distinct from 'true'::jsonb or result->>'canonical_id' is distinct from u1::text then
        raise exception 'Expected exact canonical identity'; end if;
    end loop;
    foreach c in array array[
      fb||jsonb_build_object('sub','native-firebase-602'),
      fb||jsonb_build_object('sub','unlinked'),
      fb||jsonb_build_object('iss','https://securetoken.google.com/other-project'),
      fb||jsonb_build_object('aud','wrong-project'),
      fb||jsonb_build_object('email_verified',false),
      wo||jsonb_build_object('client_id','different-client'),
      wo||jsonb_build_object('act',jsonb_build_object('sub','other')),
      wo||jsonb_build_object('exp',extract(epoch from statement_timestamp())-1),
      sb||jsonb_build_object('sub',u2),
      sb||jsonb_build_object('is_anonymous',true),
      sb||jsonb_build_object('role','service_role'),
      '{}'::jsonb
    ] loop
      perform set_config('request.jwt.claims',c::text,true);
      result:=public.zertainity_staging_auth_status();
      if result->'linked' is distinct from 'false'::jsonb or result->'canonical_id' is distinct from 'null'::jsonb then
        raise exception 'Unsafe identity resolved'; end if;
    end loop;
    execute 'reset role';
    raise exception using errcode='ZT006',message='Intentional fixture rollback after successful tests';
  exception when sqlstate 'ZT006' then null;
  end;
end;
$test$;
