-- ISOLATED STAGING ONLY: ukkqhhwsshbathamszbi.
-- Supabase native third-party JWT integrations perform signature verification.
-- This RPC reads verified request claims, not a caller-supplied JWT/subject.
-- No production migration, cross-provider session issuance or automatic linking.
begin;
create role zertainity_auth_native_bridge nologin noinherit nobypassrls
  nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema zertainity_auth_pilot to zertainity_auth_native_bridge;

-- Explicit separate eligibility: no account automatically receives data access.
-- The operator must review and revoke eligibility before a role change. This is
-- only sufficient in isolated staging with no production users or role system.
create table zertainity_auth_pilot.native_eligible (
  canonical_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  approved_at timestamptz not null default statement_timestamp()
);
alter table zertainity_auth_pilot.native_eligible enable row level security;
revoke all on zertainity_auth_pilot.native_eligible from public,anon,authenticated,service_role;
grant select on zertainity_auth_pilot.native_eligible,zertainity_auth_pilot.links to zertainity_auth_native_bridge;
create policy native_eligible_read on zertainity_auth_pilot.native_eligible
  for select to zertainity_auth_native_bridge using (enabled);
create policy native_link_read on zertainity_auth_pilot.links
  for select to zertainity_auth_native_bridge using (true);

create function zertainity_auth_pilot.native_status()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare
  c jsonb; p text; s text; i text; uid uuid; exp_seconds numeric;
begin
  c := nullif(current_setting('request.jwt.claims',true),'')::jsonb;
  if c is null or c->>'role' is distinct from 'authenticated'
      or jsonb_typeof(c->'exp') is distinct from 'number'
      or jsonb_typeof(c->'sub') is distinct from 'string' then
    return jsonb_build_object('provider',null,'linked',false,'canonical_id',null);
  end if;
  exp_seconds := (c->>'exp')::numeric;
  s := c->>'sub'; i := c->>'iss';
  if exp_seconds <= extract(epoch from statement_timestamp())
     or length(s) not between 1 and 128 or length(btrim(s))=0 then
    return jsonb_build_object('provider',null,'linked',false,'canonical_id',null);
  end if;
  if i='https://ukkqhhwsshbathamszbi.supabase.co/auth/v1'
      and c->>'aud'='authenticated' and c->'is_anonymous'='false'::jsonb
      and s ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    p := 'supabase';
    select e.canonical_id into uid from zertainity_auth_pilot.native_eligible e
      where e.canonical_id=s::uuid and e.enabled;
  elsif i='https://securetoken.google.com/zertainity-staging'
      and c->>'aud'='zertainity-staging' and c->'email_verified'='true'::jsonb
      and c->'firebase'->>'sign_in_provider' in ('password','google.com')
      and c->'firebase'->'tenant' is null then
    p := 'firebase';
  elsif i='https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M'
      and c->>'client_id'='client_01MASPQZ98FNZNXQ5S989QH13M'
      and s ~ '^user_[A-Za-z0-9]{1,120}$'
      and c->>'sid' ~ '^session_[A-Za-z0-9]{1,120}$'
      and c->'act' is null and c->'impersonator' is null then
    p := 'workos';
  else
    return jsonb_build_object('provider',null,'linked',false,'canonical_id',null);
  end if;
  if p in ('firebase','workos') then
    select l.canonical_id into uid
      from zertainity_auth_pilot.links l
      join zertainity_auth_pilot.native_eligible e on e.canonical_id=l.canonical_id and e.enabled
      where l.provider=p and l.issuer=i and l.subject=s;
  end if;
  return jsonb_build_object('provider',p,'linked',uid is not null,'canonical_id',uid);
exception when data_exception then
  return jsonb_build_object('provider',null,'linked',false,'canonical_id',null);
end;
$$;
revoke all on function zertainity_auth_pilot.native_status() from public,anon,authenticated,service_role;
grant zertainity_auth_native_bridge to postgres with set true;
grant create on schema zertainity_auth_pilot to zertainity_auth_native_bridge;
alter function zertainity_auth_pilot.native_status() owner to zertainity_auth_native_bridge;
revoke create on schema zertainity_auth_pilot from zertainity_auth_native_bridge;
grant zertainity_auth_native_bridge to postgres with set false;

-- Public-schema RPC stays SECURITY INVOKER. It takes no user-controlled inputs.
grant usage on schema zertainity_auth_pilot to authenticated;
grant execute on function zertainity_auth_pilot.native_status() to authenticated;
create function public.zertainity_staging_auth_status()
returns jsonb language sql stable security invoker set search_path=''
as $$ select zertainity_auth_pilot.native_status() $$;
revoke all on function public.zertainity_staging_auth_status() from public,anon,service_role;
grant execute on function public.zertainity_staging_auth_status() to authenticated;
commit;
