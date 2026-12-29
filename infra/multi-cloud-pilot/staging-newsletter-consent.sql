-- Isolated staging only; no automatic production migration or dispatch.
-- Independent of authentication. Never import an auth user list.
begin;
create schema zertainity_newsletter_pilot;
revoke all on schema zertainity_newsletter_pilot from public,anon,authenticated,service_role;
create role zertainity_newsletter_bridge nologin noinherit nobypassrls
  nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema zertainity_newsletter_pilot to zertainity_newsletter_bridge;
create table zertainity_newsletter_pilot.consents (
  email text primary key check (length(email)<=254 and email=lower(btrim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  generation uuid not null unique,
  state text not null check (state in ('pending','confirmed','withdrawn','suppressed')),
  consent_version text not null check (consent_version='2026-12-29-v1'),
  source text not null check (source='newsletter-form'),
  confirmation_hash text unique check (confirmation_hash ~ '^[a-f0-9]{64}$'),
  unsubscribe_hash text not null unique check (unsubscribe_hash ~ '^[a-f0-9]{64}$'),
  requested_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null default statement_timestamp()+interval '24 hours',
  confirmed_at timestamptz,
  withdrawn_at timestamptz,
  check (expires_at>requested_at and expires_at<=requested_at+interval '24 hours'),
  check ((state='pending' and confirmation_hash is not null and confirmed_at is null and withdrawn_at is null)
     or (state='confirmed' and confirmation_hash is null and confirmed_at is not null and withdrawn_at is null)
     or (state in ('withdrawn','suppressed') and confirmation_hash is null and withdrawn_at is not null))
);
alter table zertainity_newsletter_pilot.consents enable row level security;
revoke all on zertainity_newsletter_pilot.consents from public,anon,authenticated,service_role;
grant select,insert,update on zertainity_newsletter_pilot.consents to zertainity_newsletter_bridge;
create policy newsletter_read on zertainity_newsletter_pilot.consents for select to zertainity_newsletter_bridge using (true);
create policy newsletter_insert on zertainity_newsletter_pilot.consents for insert to zertainity_newsletter_bridge with check (state='pending');
create policy newsletter_update on zertainity_newsletter_pilot.consents for update to zertainity_newsletter_bridge using (true) with check (true);
-- Preserve the consent lifecycle across re-subscription; never store raw tokens.
create table zertainity_newsletter_pilot.consent_events (
  event_id bigint generated always as identity primary key,
  email text not null references zertainity_newsletter_pilot.consents(email) on delete cascade,
  generation uuid not null,
  state text not null check(state in ('pending','confirmed','withdrawn','suppressed')),
  consent_version text not null,
  source text not null,
  occurred_at timestamptz not null default statement_timestamp()
);
create index newsletter_events_email_idx on zertainity_newsletter_pilot.consent_events(email);
alter table zertainity_newsletter_pilot.consent_events enable row level security;
revoke all on zertainity_newsletter_pilot.consent_events from public,anon,authenticated,service_role;
grant insert(email,generation,state,consent_version,source) on zertainity_newsletter_pilot.consent_events to zertainity_newsletter_bridge;
create policy newsletter_event_insert on zertainity_newsletter_pilot.consent_events for insert to zertainity_newsletter_bridge with check (true);
create function zertainity_newsletter_pilot.track_consent_event() returns trigger language plpgsql security invoker set search_path=''
as $$
begin
  if tg_op='UPDATE' then
    if old.state=new.state and old.generation=new.generation then return new; end if;
  end if;
  insert into zertainity_newsletter_pilot.consent_events(email,generation,state,consent_version,source)
    values(new.email,new.generation,new.state,new.consent_version,new.source);
  return new;
end;
$$;
revoke all on function zertainity_newsletter_pilot.track_consent_event() from public,anon,authenticated,service_role;
grant execute on function zertainity_newsletter_pilot.track_consent_event() to zertainity_newsletter_bridge;
create trigger track_consent_event after insert or update on zertainity_newsletter_pilot.consents
  for each row execute function zertainity_newsletter_pilot.track_consent_event();
-- This role is intentionally inert. An independently reviewed function-only
-- runtime bridge and authenticated provider webhook are prerequisites.
create function zertainity_newsletter_pilot.request_consent(p_email text,p_generation uuid,p_confirm text,p_unsubscribe text,p_consent boolean)
returns boolean language plpgsql security invoker set search_path=''
as $$
begin
  if p_consent is distinct from true or p_email is null or p_generation is null or
     p_confirm is null or p_unsubscribe is null or p_confirm=p_unsubscribe then return false; end if;
  insert into zertainity_newsletter_pilot.consents(email,generation,state,consent_version,source,confirmation_hash,unsubscribe_hash)
    values(lower(btrim(p_email)),p_generation,'pending','2026-12-29-v1','newsletter-form',p_confirm,p_unsubscribe)
    on conflict(email) do update set generation=excluded.generation,state='pending',
      confirmation_hash=excluded.confirmation_hash,unsubscribe_hash=excluded.unsubscribe_hash,
      requested_at=statement_timestamp(),expires_at=statement_timestamp()+interval '24 hours',confirmed_at=null,withdrawn_at=null
      where consents.state in ('pending','withdrawn') and consents.requested_at<=statement_timestamp()-interval '5 minutes';
  return found;
exception when check_violation or unique_violation or not_null_violation then return false;
end;
$$;
create function zertainity_newsletter_pilot.confirm_consent(p_hash text)
returns boolean language plpgsql security invoker set search_path=''
as $$
begin
  update zertainity_newsletter_pilot.consents
    set state='confirmed',confirmation_hash=null,confirmed_at=statement_timestamp()
    where confirmation_hash=p_hash and state='pending' and expires_at>statement_timestamp();
  return found;
end;
$$;
create function zertainity_newsletter_pilot.withdraw_consent(p_hash text)
returns boolean language plpgsql security invoker set search_path=''
as $$
begin
  update zertainity_newsletter_pilot.consents
    set state='withdrawn',confirmation_hash=null,withdrawn_at=statement_timestamp()
    where unsubscribe_hash=p_hash and state in ('pending','confirmed');
  return found;
end;
$$;
-- Only a trusted operator or signature-verified delivery provider webhook may
-- call suppression. It cannot create a subscription or unsuppress a contact.
create function zertainity_newsletter_pilot.suppress_consent(p_email text)
returns boolean language plpgsql security invoker set search_path=''
as $$
begin
  update zertainity_newsletter_pilot.consents
    set state='suppressed',confirmation_hash=null,withdrawn_at=statement_timestamp()
    where email=lower(btrim(p_email)) and state<>'suppressed';
  return found;
end;
$$;
revoke all on function zertainity_newsletter_pilot.request_consent(text,uuid,text,text,boolean),
  zertainity_newsletter_pilot.confirm_consent(text),zertainity_newsletter_pilot.withdraw_consent(text),
  zertainity_newsletter_pilot.suppress_consent(text) from public,anon,authenticated,service_role;
grant execute on function zertainity_newsletter_pilot.request_consent(text,uuid,text,text,boolean),
  zertainity_newsletter_pilot.confirm_consent(text),zertainity_newsletter_pilot.withdraw_consent(text),
  zertainity_newsletter_pilot.suppress_consent(text) to zertainity_newsletter_bridge;
commit;
