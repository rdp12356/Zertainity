-- A user can list only their own sessions from a still-valid signed session.
-- Keep IDs, IP addresses, raw user agents and credentials out of the response.
create or replace function private.my_device_sessions()
returns jsonb language sql stable security definer set search_path = '' as $$
  with actor as (
    select s.user_id, s.id from auth.sessions s
    join auth.users u on u.id=s.user_id
    where s.user_id=(select auth.uid())
      and s.id = nullif((select auth.jwt()->>'session_id'),'')::uuid
      and (s.not_after is null or s.not_after > now())
      and (u.banned_until is null or u.banned_until <= now())
      and not exists (select 1 from public.suspended_users su where su.user_id=s.user_id)
  ), devices as (
    select s.id=a.id as current_session, s.created_at as signed_in,
      coalesce(s.refreshed_at at time zone 'UTC',s.created_at) as last_refresh,
      case when s.user_agent ~* 'Edg(A|iOS)?/' then 'Edge'
           when s.user_agent ~* 'SamsungBrowser/' then 'Samsung Internet'
           when s.user_agent ~* 'OPR/|Opera/' then 'Opera'
           when s.user_agent ~* 'Firefox/|FxiOS/' then 'Firefox'
           when s.user_agent ~* 'Chrome/|CriOS/' then 'Chrome'
           when s.user_agent ~* 'Safari/' then 'Safari' else 'Unknown browser' end as browser,
      case when s.user_agent ~* 'iPad' then 'iPadOS'
           when s.user_agent ~* 'iPhone|iPod' then 'iOS'
           when s.user_agent ~* 'Android' then 'Android'
           when s.user_agent ~* 'Windows' then 'Windows'
           when s.user_agent ~* 'CrOS' then 'ChromeOS'
           when s.user_agent ~* 'Macintosh|Mac OS X' then 'macOS'
           when s.user_agent ~* 'Linux' then 'Linux' else 'Unknown device' end as platform
    from actor a join auth.sessions s on s.user_id=a.user_id
    where (s.not_after is null or s.not_after > now())
    order by current_session desc,last_refresh desc,s.id limit 51
  )
  select coalesce(jsonb_agg(to_jsonb(d) order by current_session desc,last_refresh desc),'[]'::jsonb) from devices d;
$$;
revoke all on function private.my_device_sessions() from public,anon,authenticated;
grant execute on function private.my_device_sessions() to authenticated;
create or replace function public.my_device_sessions()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.my_device_sessions();
$$;
revoke all on function public.my_device_sessions() from public,anon,authenticated;
grant execute on function public.my_device_sessions() to authenticated;
notify pgrst, 'reload schema';
