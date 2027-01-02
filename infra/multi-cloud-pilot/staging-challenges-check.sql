-- Synthetic test: no rows or role membership changes persist.
do $verify$
declare
  u uuid := '00000000-0000-4000-8000-000000000401';
  s uuid := '00000000-0000-4000-8000-000000000402';
  n integer; r text;
begin
  foreach r in array array['anon','authenticated','service_role','zertainity_auth_link_bridge'] loop
    if has_table_privilege(r,'zertainity_auth_pilot.challenges','SELECT')
      or has_table_privilege(r,'zertainity_auth_pilot.challenges','INSERT')
      or has_function_privilege(r,'zertainity_auth_pilot.create_challenge(text,text,text,uuid,uuid)','EXECUTE')
      or has_function_privilege(r,'zertainity_auth_pilot.consume_challenge(text,text)','EXECUTE')
      then raise exception 'Unexpected challenge permission: %',r; end if;
  end loop;
  begin
    insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role)
    values(u,'challenge-synthetic@example.invalid',now(),now(),now(),'authenticated','authenticated');
    insert into zertainity_auth_pilot.challenges(state_hash,binding_hash,provider,canonical_id,session_id,started_at,expires_at)
    values(repeat('e',64),repeat('b',64),'firebase',u,s,statement_timestamp()-interval '10 minutes',statement_timestamp()-interval '5 minutes');
    execute 'grant zertainity_auth_challenge_bridge to postgres with set true';
    execute 'set local role zertainity_auth_challenge_bridge';
    if not zertainity_auth_pilot.create_challenge(repeat('a',64),repeat('b',64),'firebase',u,s)
      then raise exception 'Expected challenge creation'; end if;
    if zertainity_auth_pilot.create_challenge(repeat('a',64),repeat('c',64),'workos',u,s)
      then raise exception 'Duplicate state was accepted'; end if;
    if zertainity_auth_pilot.create_challenge(repeat('d',64),repeat('b',64),'unsupported',u,s)
      then raise exception 'Unsupported provider accepted'; end if;
    select count(*) into n from zertainity_auth_pilot.consume_challenge(repeat('a',64),repeat('c',64));
    if n <> 0 then raise exception 'Wrong browser binding consumed state'; end if;
    select count(*) into n from zertainity_auth_pilot.consume_challenge(repeat('e',64),repeat('b',64));
    if n <> 0 then raise exception 'Expired challenge accepted'; end if;
    select count(*) into n from zertainity_auth_pilot.consume_challenge(repeat('a',64),repeat('b',64))
      where provider='firebase' and canonical_id=u and session_id=s;
    if n <> 1 then raise exception 'Correct challenge failed'; end if;
    select count(*) into n from zertainity_auth_pilot.consume_challenge(repeat('a',64),repeat('b',64));
    if n <> 0 then raise exception 'Replay accepted'; end if;
    execute 'reset role';
    raise exception using errcode='ZT003',message='Intentional synthetic rollback after successful checks';
  exception when sqlstate 'ZT003' then null;
  end;
end;
$verify$;
