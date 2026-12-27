-- Isolated auth staging project ONLY (ukkqhhwsshbathamszbi).
-- Not part of the application's automatic production migrations.
create schema zertainity_auth_pilot;
revoke all on schema zertainity_auth_pilot from public, anon, authenticated, service_role;
create role zertainity_auth_link_bridge nologin noinherit nobypassrls
  nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema zertainity_auth_pilot to zertainity_auth_link_bridge;

-- An operator must explicitly approve an exact pair of already verified subjects.
-- These constraints pin the pilot to the actual dedicated provider environments.
create table zertainity_auth_pilot.approvals (
  provider text not null,
  issuer text not null,
  subject text not null,
  canonical_id uuid not null references auth.users(id) on delete cascade,
  approved_at timestamptz not null default now(),
  primary key(provider,issuer,subject,canonical_id),
  unique(provider,issuer,subject),
  unique(provider,issuer,canonical_id),
  check (
    (provider = 'firebase' and issuer = 'https://securetoken.google.com/zertainity-staging'
      and length(subject) between 1 and 128 and length(btrim(subject)) > 0)
    or
    (provider = 'workos' and issuer = 'https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M'
      and subject ~ '^user_[A-Za-z0-9]{1,128}$')
  )
);
create index auth_pilot_approval_canonical_idx on zertainity_auth_pilot.approvals(canonical_id);
create table zertainity_auth_pilot.links (
  provider text not null,
  issuer text not null,
  subject text not null,
  canonical_id uuid not null,
  linked_at timestamptz not null default now(),
  primary key(provider,issuer,subject),
  unique(provider,issuer,canonical_id),
  foreign key(provider,issuer,subject,canonical_id)
    references zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id) on delete cascade
);
alter table zertainity_auth_pilot.approvals enable row level security;
alter table zertainity_auth_pilot.links enable row level security;
revoke all on all tables in schema zertainity_auth_pilot from public, anon, authenticated, service_role;
grant select on zertainity_auth_pilot.approvals,zertainity_auth_pilot.links to zertainity_auth_link_bridge;
grant insert(provider,issuer,subject,canonical_id) on zertainity_auth_pilot.links to zertainity_auth_link_bridge;
create policy pilot_approval_read on zertainity_auth_pilot.approvals
  for select to zertainity_auth_link_bridge using (true);
create policy pilot_link_read on zertainity_auth_pilot.links
  for select to zertainity_auth_link_bridge using (true);
create policy pilot_link_insert on zertainity_auth_pilot.links
  for insert to zertainity_auth_link_bridge with check (
    exists(select 1 from zertainity_auth_pilot.approvals a
      where a.provider=links.provider and a.issuer=links.issuer
        and a.subject=links.subject and a.canonical_id=links.canonical_id)
  );

create function zertainity_auth_pilot.link_approved_identity(
  p_provider text,p_issuer text,p_subject text,p_canonical_id uuid
) returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  insert into zertainity_auth_pilot.links(provider,issuer,subject,canonical_id)
  select p_provider,p_issuer,p_subject,p_canonical_id
  where exists(select 1 from zertainity_auth_pilot.approvals a
    where a.provider=p_provider and a.issuer=p_issuer
      and a.subject=p_subject and a.canonical_id=p_canonical_id)
  on conflict do nothing;
  return exists(select 1 from zertainity_auth_pilot.links l
    where l.provider=p_provider and l.issuer=p_issuer
      and l.subject=p_subject and l.canonical_id=p_canonical_id);
exception when foreign_key_violation or check_violation then return false;
end;
$$;
revoke all on function zertainity_auth_pilot.link_approved_identity(text,text,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function zertainity_auth_pilot.link_approved_identity(text,text,text,uuid)
  to zertainity_auth_link_bridge;
-- No login, runtime credential, approval, public RPC or application grant.
