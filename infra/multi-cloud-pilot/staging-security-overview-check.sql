begin;
insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role) values
 ('00000000-0000-4000-8000-000000008501','overview-a@example.invalid',now(),now(),now(),'authenticated','authenticated'),
 ('00000000-0000-4000-8000-000000008502','overview-b@example.invalid',now(),now(),now(),'authenticated','authenticated');
insert into auth.sessions(id,user_id,created_at,updated_at) values
 ('00000000-0000-4000-8000-000000008511','00000000-0000-4000-8000-000000008501',now(),now()),
 ('00000000-0000-4000-8000-000000008512','00000000-0000-4000-8000-000000008502',now(),now()),
 ('00000000-0000-4000-8000-000000008513','00000000-0000-4000-8000-000000008501',now()-interval '10 minutes',now());
insert into zertainity_auth_pilot.native_eligible(canonical_id,enabled) values
 ('00000000-0000-4000-8000-000000008501',true),('00000000-0000-4000-8000-000000008502',true);
insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id) values
 ('firebase','https://securetoken.google.com/zertainity-staging','overview-firebase','00000000-0000-4000-8000-000000008501'),
 ('workos','https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M','user_overviewworkos','00000000-0000-4000-8000-000000008501');
insert into zertainity_auth_pilot.links(provider,issuer,subject,canonical_id)
 select provider,issuer,subject,canonical_id from zertainity_auth_pilot.approvals where subject='overview-firebase';
grant zertainity_auth_settings to postgres with set true;
set local role zertainity_auth_settings;
do $$declare r jsonb;begin
  select jsonb_object_agg(provider,state) into r from zertainity_auth_pilot.security_overview('00000000-0000-4000-8000-000000008501','00000000-0000-4000-8000-000000008511');
  if r is distinct from '{"supabase":"linked","firebase":"linked","workos":"approved"}'::jsonb then raise exception 'wrong overview';end if;
  if exists(select 1 from zertainity_auth_pilot.security_overview('00000000-0000-4000-8000-000000008501','00000000-0000-4000-8000-000000008512')) then raise exception 'cross-account leak';end if;
  if exists(select 1 from zertainity_auth_pilot.security_overview('00000000-0000-4000-8000-000000008501','00000000-0000-4000-8000-000000008513')) then raise exception 'stale session';end if;
  select jsonb_object_agg(provider,state) into r from zertainity_auth_pilot.security_overview('00000000-0000-4000-8000-000000008502','00000000-0000-4000-8000-000000008512');
  if r is distinct from '{"supabase":"linked","firebase":"not-linked","workos":"not-linked"}'::jsonb then raise exception 'cross-account disclosure';end if;
  if has_table_privilege(current_user,'zertainity_auth_pilot.approvals','SELECT') or has_table_privilege(current_user,'zertainity_auth_pilot.links','SELECT') or has_function_privilege(current_user,'zertainity_auth_pilot.gateway_disconnect(text,uuid,uuid)','EXECUTE') then raise exception 'overprivileged settings role';end if;
end$$;
reset role;
insert into zertainity_auth_pilot.reconnect_blocks(canonical_id,provider,blocked_until) values ('00000000-0000-4000-8000-000000008501','workos',now()+interval '5 minutes');
set local role zertainity_auth_settings;
do $$begin
 if not exists(select 1 from zertainity_auth_pilot.security_overview('00000000-0000-4000-8000-000000008501','00000000-0000-4000-8000-000000008511') where provider='workos' and state='reconnect-blocked') then raise exception 'cooldown missing';end if;
end$$;
reset role;
update zertainity_auth_pilot.native_eligible set enabled=false where canonical_id='00000000-0000-4000-8000-000000008501';
set local role zertainity_auth_settings;
do $$begin
 if exists(select 1 from zertainity_auth_pilot.security_overview('00000000-0000-4000-8000-000000008501','00000000-0000-4000-8000-000000008511')) then raise exception 'disabled eligible account';end if;
end$$;
reset role;
do $$begin
 if has_function_privilege('authenticated','zertainity_auth_pilot.security_overview(uuid,uuid)','EXECUTE') or has_function_privilege('zertainity_auth_gateway','zertainity_auth_pilot.security_overview(uuid,uuid)','EXECUTE') then raise exception 'unexpected execute';end if;
end$$;
rollback;
