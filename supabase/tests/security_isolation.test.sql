-- Test disposable local database only. Transaction rolls back all fixtures.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(12);
insert into auth.users(id,email) values
 ('10000000-0000-4000-8000-000000000001','rls-a@example.invalid'),
 ('10000000-0000-4000-8000-000000000002','rls-b@example.invalid'),
 ('10000000-0000-4000-8000-000000000003','rls-admin@example.invalid');
insert into public.user_roles(user_id,role) values ('10000000-0000-4000-8000-000000000003','admin') on conflict do nothing;
insert into public.career_history(user_id,education_level) values
 ('10000000-0000-4000-8000-000000000001','after-10th'),
 ('10000000-0000-4000-8000-000000000002','after-10th');
insert into public.shared_results(user_id,slug,education_level,recommendations,display_name) values
 ('10000000-0000-4000-8000-000000000002','abc123def456','after-10th','[]'::jsonb,'Private student');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*) from public.career_history where user_id='10000000-0000-4000-8000-000000000001'),1::bigint,'student can read own history');
select is((select count(*) from public.career_history where user_id='10000000-0000-4000-8000-000000000002'),0::bigint,'student cannot read other history');
select is((select count(*) from public.user_profiles where id='10000000-0000-4000-8000-000000000002'),0::bigint,'student cannot read other profile');
select is((select count(*) from public.user_roles where user_id='10000000-0000-4000-8000-000000000003'),0::bigint,'student cannot inspect admin roles');
select is(public.has_role('10000000-0000-4000-8000-000000000003','admin'::public.app_role),false,'cannot query another user privilege');
select throws_ok($$insert into public.career_history(user_id,education_level) values ('10000000-0000-4000-8000-000000000002','after-10th')$$,'42501',null,'cross-user insert denied');
select throws_ok($$insert into public.user_roles(user_id,role) values ('10000000-0000-4000-8000-000000000001','owner')$$,'42501',null,'student cannot self-promote');
select is((select count(*) from public.shared_results where slug='abc123def456'),0::bigint,'shared table not directly readable by other students');
set local role anon;
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '{"role":"anon"}';
select is((select count(*) from public.get_shared_result_by_slug('abc123def456')),1::bigint,'deliberately public summary remains accessible');
select is((select display_name from public.get_shared_result_by_slug('abc123def456')),null::text,'public summary does not return student identity');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000003';
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(public.has_role('10000000-0000-4000-8000-000000000003','admin'::public.app_role),true,'legitimate administrator retains role');
select is((select count(*) from public.career_history where user_id in ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002')),2::bigint,'legitimate admin retains history visibility');
reset role;
select * from finish();
rollback;
