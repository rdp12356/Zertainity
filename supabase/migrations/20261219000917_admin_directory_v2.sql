-- Bounded, indexed directory reads. The privileged implementation is not exposed by PostgREST.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create index if not exists idx_directory_users_created_id on auth.users (created_at desc, id desc);
create index if not exists idx_directory_users_email_trgm on auth.users using gin (email extensions.gin_trgm_ops);
create index if not exists idx_directory_profiles_name_trgm on public.user_profiles using gin (display_name extensions.gin_trgm_ops);
create index if not exists idx_directory_auth_name_trgm on auth.users using gin ((coalesce(raw_user_meta_data->>'full_name',raw_user_meta_data->>'name','')) extensions.gin_trgm_ops);
create index if not exists idx_directory_roles_role_user on public.user_roles (role,user_id);

create or replace function private.admin_directory_page(
  p_actor uuid, p_search text, p_role text, p_status text,
  p_before_time timestamptz, p_before_id uuid
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  pattern text;
  result jsonb;
begin
  if not exists (select 1 from auth.users a join public.user_roles r on r.user_id=a.id
    where a.id=p_actor and a.email_confirmed_at is not null
      and r.role in ('owner'::public.app_role,'admin'::public.app_role)
      and not exists(select 1 from public.suspended_users s where s.user_id=a.id)
      and (a.banned_until is null or a.banned_until <= now())) then
    raise exception 'Verified administrator required' using errcode='42501';
  end if;
  if p_search is null or length(p_search)>120 or (length(p_search)>0 and length(p_search)<3)
    or p_role not in ('all','owner','admin','manager','editor','user')
    or p_status not in ('all','active','invited','unverified','suspended')
    or (p_before_time is null) <> (p_before_id is null) then
    raise exception 'Invalid directory filter' using errcode='22023';
  end if;
  -- Treat wildcard characters literally, not as SQL pattern syntax.
  pattern := '%' || replace(replace(replace(p_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  with candidate_ids as materialized (
    select u.id from auth.users u where p_search<>'' and u.email ilike pattern
    union select p.id from public.user_profiles p where p_search<>'' and p.display_name ilike pattern
    union select u.id from auth.users u where p_search<>'' and coalesce(u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','') ilike pattern
    union select u.id from auth.users u where u.id=case when p_search~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
    select u.id, u.email, u.created_at, u.last_sign_in_at, u.email_confirmed_at,
      u.invited_at,
      (s.user_id is not null or coalesce(u.banned_until>now(),false)) as is_suspended,
      coalesce(nullif(btrim(p.display_name),''),nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','')),'')) as display_name,
      p.id is not null as has_profile, p.display_name as profile_name,p.bio,p.phone_number,p.location,
      coalesce(u.banned_until>now(),false) as auth_banned,
      coalesce((select jsonb_agg(r.role::text order by case r.role::text when 'owner' then 1 when 'admin' then 2 when 'manager' then 3 when 'editor' then 4 else 5 end) from public.user_roles r where r.user_id=u.id),'[]'::jsonb) as roles,
      coalesce((select jsonb_agg(distinct i.provider) from auth.identities i where i.user_id=u.id),'[]'::jsonb) as providers,
      case when s.user_id is not null or coalesce(u.banned_until>now(),false) then 'suspended'
           when u.email_confirmed_at is not null then 'active'
           when u.invited_at is not null then 'invited' else 'unverified' end as status
    from auth.users u left join public.user_profiles p on p.id=u.id
    left join public.suspended_users s on s.user_id=u.id
    where (p_before_time is null or (u.created_at,u.id)<(p_before_time,p_before_id))
      and (p_search='' or u.id in (select id from candidate_ids))
      and (p_role='all' or
         (p_role='user' and not exists(select 1 from public.user_roles r where r.user_id=u.id and r.role<>'user'::public.app_role))
         or (p_role<>'user' and exists(select 1 from public.user_roles r where r.user_id=u.id and r.role::text=p_role)))
      and (p_status='all' or p_status=case when s.user_id is not null or coalesce(u.banned_until>now(),false) then 'suspended'
        when u.email_confirmed_at is not null then 'active' when u.invited_at is not null then 'invited' else 'unverified' end)
    order by u.created_at desc,u.id desc limit 51
  ), page as (
    select * from matched order by created_at desc,id desc limit 50
  )
  select jsonb_build_object(
    'users',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc,p.id desc) from page p),'[]'::jsonb),
    'has_next',(select count(*)>50 from matched)
  ) into result;
  return result;
end
$$;

revoke all on function private.admin_directory_page(uuid,text,text,text,timestamptz,uuid) from public, anon, authenticated;
grant execute on function private.admin_directory_page(uuid,text,text,text,timestamptz,uuid) to service_role;

-- Only the authenticated edge service can call this invoker wrapper.
create or replace function public.admin_directory_page(
  p_actor uuid,p_search text,p_role text,p_status text,p_before_time timestamptz,p_before_id uuid
) returns jsonb language sql stable security invoker set search_path=''
as $$ select private.admin_directory_page(p_actor,p_search,p_role,p_status,p_before_time,p_before_id) $$;
revoke all on function public.admin_directory_page(uuid,text,text,text,timestamptz,uuid) from public, anon, authenticated;
grant execute on function public.admin_directory_page(uuid,text,text,text,timestamptz,uuid) to service_role;

-- Direct indexed existence check for invitations; never scan the first N auth users.
create or replace function private.admin_directory_email_status(p_actor uuid,p_email text)
returns text language plpgsql stable security definer set search_path='' as $$
declare result text;
begin
  if not exists(select 1 from auth.users a join public.user_roles r on r.user_id=a.id
    where a.id=p_actor and a.email_confirmed_at is not null
      and r.role in ('owner'::public.app_role,'admin'::public.app_role)
      and not exists(select 1 from public.suspended_users s where s.user_id=a.id)
      and (a.banned_until is null or a.banned_until<=now())) then
    raise exception 'Verified administrator required' using errcode='42501';
  end if;
  select case when u.email_confirmed_at is null and u.invited_at is not null then 'invited' else 'exists' end
    into result from auth.users u where u.email=p_email limit 1;
  return result;
end $$;
revoke all on function private.admin_directory_email_status(uuid,text) from public,anon,authenticated;
grant execute on function private.admin_directory_email_status(uuid,text) to service_role;
create or replace function public.admin_directory_email_status(p_actor uuid,p_email text)
returns text language sql stable security invoker set search_path='' as $$
  select private.admin_directory_email_status(p_actor,p_email)
$$;
revoke all on function public.admin_directory_email_status(uuid,text) from public,anon,authenticated;
grant execute on function public.admin_directory_email_status(uuid,text) to service_role;

-- Protect the existing owner identities from role changes in the directory,
-- and prohibit the directory RPC from creating extra owners.
create or replace function public.owner_replace_user_role(
  p_actor_user_id uuid,p_target_user_id uuid,p_previous_role public.app_role,p_next_role public.app_role
) returns boolean language plpgsql security definer set search_path='' as $$
declare changed_rows integer;
begin
  if p_actor_user_id is null or p_target_user_id is null or p_actor_user_id=p_target_user_id
    or p_next_role is null or p_next_role='owner'::public.app_role then
    raise exception 'Invalid role change request' using errcode='22023';
  end if;
  if not exists(select 1 from auth.users a join public.user_roles r on r.user_id=a.id
    where a.id=p_actor_user_id and a.email_confirmed_at is not null and r.role='owner'::public.app_role
      and not exists(select 1 from public.suspended_users s where s.user_id=a.id)
      and (a.banned_until is null or a.banned_until<=now())) then
    raise exception 'Verified owner required' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_target_user_id::text));
  if exists(select 1 from public.user_roles where user_id=p_target_user_id and role='owner'::public.app_role) then
    raise exception 'Owner roles are protected' using errcode='42501';
  end if;
  if not exists(select 1 from auth.users where id=p_target_user_id) then
    raise exception 'Account not found' using errcode='P0002';
  end if;
  if (select count(*) from public.user_roles where user_id=p_target_user_id and role<>'user'::public.app_role)>1
    or exists(select 1 from public.user_roles where user_id=p_target_user_id
      and role<>'user'::public.app_role and role is distinct from p_previous_role) then
    raise exception 'Stale or multiple roles; review before retrying' using errcode='P0002';
  end if;
  if p_previous_role is not null and p_previous_role<>'user'::public.app_role then
    delete from public.user_roles where user_id=p_target_user_id and role=p_previous_role;
    get diagnostics changed_rows=row_count;
    if changed_rows<>1 then raise exception 'Stale previous role' using errcode='P0002'; end if;
  end if;
  if p_next_role<>'user'::public.app_role then
    insert into public.user_roles(user_id,role) values(p_target_user_id,p_next_role) on conflict(user_id,role) do nothing;
  end if;
  insert into public.audit_log(user_id,target_user_id,action,before_snapshot,after_snapshot)
  values(p_actor_user_id,p_target_user_id,'role_changed',
    case when p_previous_role is null then null else jsonb_build_object('role',p_previous_role::text) end,
    jsonb_build_object('role',p_next_role::text));
  return true;
end $$;
revoke all on function public.owner_replace_user_role(uuid,uuid,public.app_role,public.app_role) from public,anon,authenticated;
grant execute on function public.owner_replace_user_role(uuid,uuid,public.app_role,public.app_role) to service_role;
 then p_search::uuid else null end
  ), matched as materialized (
    select u.id, u.email, u.created_at, u.last_sign_in_at, u.email_confirmed_at,
      u.invited_at,
      (s.user_id is not null or coalesce(u.banned_until>now(),false)) as is_suspended,
      coalesce(nullif(btrim(p.display_name),''),nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','')),'')) as display_name,
      p.id is not null as has_profile, p.display_name as profile_name,p.bio,p.phone_number,p.location,
      coalesce(u.banned_until>now(),false) as auth_banned,
      coalesce((select jsonb_agg(r.role::text order by case r.role::text when 'owner' then 1 when 'admin' then 2 when 'manager' then 3 when 'editor' then 4 else 5 end) from public.user_roles r where r.user_id=u.id),'[]'::jsonb) as roles,
      coalesce((select jsonb_agg(distinct i.provider) from auth.identities i where i.user_id=u.id),'[]'::jsonb) as providers,
      case when s.user_id is not null or coalesce(u.banned_until>now(),false) then 'suspended'
           when u.email_confirmed_at is not null then 'active'
           when u.invited_at is not null then 'invited' else 'unverified' end as status
    from auth.users u left join public.user_profiles p on p.id=u.id
    left join public.suspended_users s on s.user_id=u.id
    where (p_before_time is null or (u.created_at,u.id)<(p_before_time,p_before_id))
      and (p_search='' or u.email ilike pattern or p.display_name ilike pattern
         or coalesce(u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','') ilike pattern
         or u.id::text=p_search)
      and (p_role='all' or
         (p_role='user' and not exists(select 1 from public.user_roles r where r.user_id=u.id and r.role<>'user'::public.app_role))
         or (p_role<>'user' and exists(select 1 from public.user_roles r where r.user_id=u.id and r.role::text=p_role)))
      and (p_status='all' or p_status=case when s.user_id is not null or coalesce(u.banned_until>now(),false) then 'suspended'
        when u.email_confirmed_at is not null then 'active' when u.invited_at is not null then 'invited' else 'unverified' end)
    order by u.created_at desc,u.id desc limit 51
  ), page as (
    select * from matched order by created_at desc,id desc limit 50
  )
  select jsonb_build_object(
    'users',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc,p.id desc) from page p),'[]'::jsonb),
    'has_next',(select count(*)>50 from matched)
  ) into result;
  return result;
end
$$;

revoke all on function private.admin_directory_page(uuid,text,text,text,timestamptz,uuid) from public, anon, authenticated;
grant execute on function private.admin_directory_page(uuid,text,text,text,timestamptz,uuid) to service_role;

-- Only the authenticated edge service can call this invoker wrapper.
create or replace function public.admin_directory_page(
  p_actor uuid,p_search text,p_role text,p_status text,p_before_time timestamptz,p_before_id uuid
) returns jsonb language sql stable security invoker set search_path=''
as $$ select private.admin_directory_page(p_actor,p_search,p_role,p_status,p_before_time,p_before_id) $$;
revoke all on function public.admin_directory_page(uuid,text,text,text,timestamptz,uuid) from public, anon, authenticated;
grant execute on function public.admin_directory_page(uuid,text,text,text,timestamptz,uuid) to service_role;

-- Direct indexed existence check for invitations; never scan the first N auth users.
create or replace function private.admin_directory_email_status(p_actor uuid,p_email text)
returns text language plpgsql stable security definer set search_path='' as $$
declare result text;
begin
  if not exists(select 1 from auth.users a join public.user_roles r on r.user_id=a.id
    where a.id=p_actor and a.email_confirmed_at is not null
      and r.role in ('owner'::public.app_role,'admin'::public.app_role)
      and not exists(select 1 from public.suspended_users s where s.user_id=a.id)
      and (a.banned_until is null or a.banned_until<=now())) then
    raise exception 'Verified administrator required' using errcode='42501';
  end if;
  select case when u.email_confirmed_at is null and u.invited_at is not null then 'invited' else 'exists' end
    into result from auth.users u where u.email=p_email limit 1;
  return result;
end $$;
revoke all on function private.admin_directory_email_status(uuid,text) from public,anon,authenticated;
grant execute on function private.admin_directory_email_status(uuid,text) to service_role;
create or replace function public.admin_directory_email_status(p_actor uuid,p_email text)
returns text language sql stable security invoker set search_path='' as $$
  select private.admin_directory_email_status(p_actor,p_email)
$$;
revoke all on function public.admin_directory_email_status(uuid,text) from public,anon,authenticated;
grant execute on function public.admin_directory_email_status(uuid,text) to service_role;

-- Protect the existing owner identities from role changes in the directory,
-- and prohibit the directory RPC from creating extra owners.
create or replace function public.owner_replace_user_role(
  p_actor_user_id uuid,p_target_user_id uuid,p_previous_role public.app_role,p_next_role public.app_role
) returns boolean language plpgsql security definer set search_path='' as $$
declare changed_rows integer;
begin
  if p_actor_user_id is null or p_target_user_id is null or p_actor_user_id=p_target_user_id
    or p_next_role is null or p_next_role='owner'::public.app_role then
    raise exception 'Invalid role change request' using errcode='22023';
  end if;
  if not exists(select 1 from auth.users a join public.user_roles r on r.user_id=a.id
    where a.id=p_actor_user_id and a.email_confirmed_at is not null and r.role='owner'::public.app_role
      and not exists(select 1 from public.suspended_users s where s.user_id=a.id)
      and (a.banned_until is null or a.banned_until<=now())) then
    raise exception 'Verified owner required' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_target_user_id::text));
  if exists(select 1 from public.user_roles where user_id=p_target_user_id and role='owner'::public.app_role) then
    raise exception 'Owner roles are protected' using errcode='42501';
  end if;
  if not exists(select 1 from auth.users where id=p_target_user_id) then
    raise exception 'Account not found' using errcode='P0002';
  end if;
  if (select count(*) from public.user_roles where user_id=p_target_user_id and role<>'user'::public.app_role)>1
    or exists(select 1 from public.user_roles where user_id=p_target_user_id
      and role<>'user'::public.app_role and role is distinct from p_previous_role) then
    raise exception 'Stale or multiple roles; review before retrying' using errcode='P0002';
  end if;
  if p_previous_role is not null and p_previous_role<>'user'::public.app_role then
    delete from public.user_roles where user_id=p_target_user_id and role=p_previous_role;
    get diagnostics changed_rows=row_count;
    if changed_rows<>1 then raise exception 'Stale previous role' using errcode='P0002'; end if;
  end if;
  if p_next_role<>'user'::public.app_role then
    insert into public.user_roles(user_id,role) values(p_target_user_id,p_next_role) on conflict(user_id,role) do nothing;
  end if;
  insert into public.audit_log(user_id,target_user_id,action,before_snapshot,after_snapshot)
  values(p_actor_user_id,p_target_user_id,'role_changed',
    case when p_previous_role is null then null else jsonb_build_object('role',p_previous_role::text) end,
    jsonb_build_object('role',p_next_role::text));
  return true;
end $$;
revoke all on function public.owner_replace_user_role(uuid,uuid,public.app_role,public.app_role) from public,anon,authenticated;
grant execute on function public.owner_replace_user_role(uuid,uuid,public.app_role,public.app_role) to service_role;
