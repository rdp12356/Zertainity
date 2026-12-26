-- Isolated WorkOS staging only. Do not place in the automatic production migration path.
-- No login credentials, user data, or production grants are provisioned.
create schema zertainity_identity;
revoke all on schema zertainity_identity from public, anon, authenticated, service_role;
create role zertainity_workos_bridge nologin noinherit nobypassrls nocreatedb nocreaterole;
grant usage on schema zertainity_identity to zertainity_workos_bridge;

-- Explicit approval of a synthetic legacy account for a specific WorkOS environment.
-- Only a database administrator may create or revoke approvals. No email matching.
create table zertainity_identity.approved_accounts (
  client_id text not null check (client_id ~ '^client_[A-Za-z0-9]{1,128}$'),
  legacy_user_id uuid not null references auth.users(id) on delete cascade,
  approved_at timestamptz not null default now(),
  primary key (client_id, legacy_user_id)
);
create index approved_accounts_legacy_user_id_idx on zertainity_identity.approved_accounts(legacy_user_id);
create table zertainity_identity.identity_links (
  client_id text not null,
  workos_subject text not null check (workos_subject ~ '^user_[A-Za-z0-9]{1,128}$'),
  legacy_user_id uuid not null,
  linked_at timestamptz not null default now(),
  primary key (client_id, workos_subject),
  unique (client_id, legacy_user_id),
  foreign key (client_id, legacy_user_id)
    references zertainity_identity.approved_accounts(client_id, legacy_user_id) on delete cascade
);
alter table zertainity_identity.approved_accounts enable row level security;
alter table zertainity_identity.identity_links enable row level security;
revoke all on all tables in schema zertainity_identity from public, anon, authenticated, service_role;
grant select on zertainity_identity.approved_accounts to zertainity_workos_bridge;
grant select on zertainity_identity.identity_links to zertainity_workos_bridge;
grant insert (client_id, workos_subject, legacy_user_id) on zertainity_identity.identity_links to zertainity_workos_bridge;
create policy approved_bridge_read on zertainity_identity.approved_accounts
  for select to zertainity_workos_bridge using (true);
create policy linked_bridge_read on zertainity_identity.identity_links
  for select to zertainity_workos_bridge using (true);
create policy linked_bridge_insert on zertainity_identity.identity_links
  for insert to zertainity_workos_bridge with check (
    exists (select 1 from zertainity_identity.approved_accounts a
      where a.client_id = identity_links.client_id and a.legacy_user_id = identity_links.legacy_user_id)
  );
-- The bridge role has no LOGIN; no application role membership is granted. PostgreSQL
-- grants the creator postgres admin-only membership (no INHERIT or SET). A later server-side
-- gateway must verify both identities, protect sessions, enforce current account
-- status and roles, and use a dedicated restricted credential before this is usable.
