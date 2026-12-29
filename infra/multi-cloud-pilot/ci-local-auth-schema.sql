-- ONLY for the ephemeral GitHub-hosted PostgreSQL CI instance.
-- This deliberately mimics only the columns and constraints used by the
-- staged SQL. It is not Supabase Auth and cannot validate provider JWTs.
do $guard$
begin
  if current_database()<>'postgres' or current_user<>'postgres'
     or inet_server_addr() is not null
     or current_setting('zertainity.ci_isolated',true) is distinct from 'on'
     or to_regnamespace('auth') is not null
    then raise exception 'Refusing to initialize outside a clean local CI database'; end if;
end;
$guard$;
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create role supabase_auth_admin nologin noinherit;
create schema auth authorization supabase_auth_admin;
create schema storage;
revoke all on schema auth,storage from public,anon,authenticated,service_role;
create table auth.users (
  id uuid primary key, email text, email_confirmed_at timestamptz,
  created_at timestamptz, updated_at timestamptz, aud text, role text,
  is_anonymous boolean not null default false, is_sso_user boolean not null default false,
  is_super_admin boolean, banned_until timestamptz, deleted_at timestamptz
);
create table auth.sessions (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz, updated_at timestamptz, not_after timestamptz, oauth_client_id uuid
);
alter table auth.users owner to supabase_auth_admin;
alter table auth.sessions owner to supabase_auth_admin;
alter table auth.users enable row level security;
alter table auth.sessions enable row level security;
revoke all on auth.users,auth.sessions from public,anon,authenticated,service_role;
