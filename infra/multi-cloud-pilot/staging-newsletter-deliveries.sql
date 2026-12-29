-- Isolated staging only. No real subscriber, provider credential or active sender.
-- Depends on staging-newsletter-consent.sql. All roles remain NOLOGIN.
begin;
create table zertainity_newsletter_pilot.deliveries (
  email_id uuid primary key,
  email text not null references zertainity_newsletter_pilot.consents(email) on delete cascade
    check(email ~ '^[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid$'),
  generation uuid not null,
  recorded_at timestamptz not null default statement_timestamp()
);
create index newsletter_deliveries_email_idx on zertainity_newsletter_pilot.deliveries(email);
create table zertainity_newsletter_pilot.suppression_events (
  event_id text primary key check(event_id ~ '^[A-Za-z0-9_-]{8,128}$'),
  email_id uuid not null references zertainity_newsletter_pilot.deliveries(email_id) on delete cascade,
  reason text not null check(reason in ('hard-bounce','complaint')),
  recorded_at timestamptz not null default statement_timestamp()
);
create index newsletter_suppression_email_id_idx on zertainity_newsletter_pilot.suppression_events(email_id);
alter table zertainity_newsletter_pilot.deliveries enable row level security;
alter table zertainity_newsletter_pilot.suppression_events enable row level security;
revoke all on zertainity_newsletter_pilot.deliveries,zertainity_newsletter_pilot.suppression_events from public,anon,authenticated,service_role;
grant select,insert on zertainity_newsletter_pilot.deliveries,zertainity_newsletter_pilot.suppression_events to zertainity_newsletter_bridge;
create policy newsletter_delivery_read on zertainity_newsletter_pilot.deliveries for select to zertainity_newsletter_bridge using(true);
create policy newsletter_delivery_insert on zertainity_newsletter_pilot.deliveries for insert to zertainity_newsletter_bridge
  with check(exists(select 1 from zertainity_newsletter_pilot.consents c where c.email=deliveries.email and c.generation=deliveries.generation and c.state in ('pending','confirmed')));
create policy newsletter_suppression_read on zertainity_newsletter_pilot.suppression_events for select to zertainity_newsletter_bridge using(true);
create policy newsletter_suppression_insert on zertainity_newsletter_pilot.suppression_events for insert to zertainity_newsletter_bridge with check(true);

-- Call only after the dedicated newsletter sender receives an email ID from
-- Resend. A signed webhook alone does not prove that the event is a newsletter.
-- Mark the send ID and exact generation. No record for an auth email.
create function zertainity_newsletter_pilot.record_delivery(p_email_id uuid,p_email text,p_generation uuid)
returns boolean language plpgsql security invoker set search_path=''
as $$
begin
  insert into zertainity_newsletter_pilot.deliveries(email_id,email,generation)
    select p_email_id,c.email,c.generation from zertainity_newsletter_pilot.consents c
    where c.email=p_email and c.generation=p_generation and c.state in ('pending','confirmed')
    on conflict(email_id) do nothing;
  return exists(select 1 from zertainity_newsletter_pilot.deliveries d where d.email_id=p_email_id and d.email=p_email and d.generation=p_generation);
exception when check_violation or foreign_key_violation or not_null_violation then return false;
end;
$$;

-- This stores only event ID, internal provider ID, reason and timestamp. No raw
-- webhook body or signing material. Event registration and suppression are one
-- atomic transaction. Replays cannot repeatedly change consent state.
create function zertainity_newsletter_pilot.apply_delivery_suppression(p_event text,p_email_id uuid,p_email text,p_reason text)
returns text language plpgsql security invoker set search_path=''
as $$
begin
  if p_event is null or p_event !~ '^[A-Za-z0-9_-]{8,128}$' or p_email_id is null or p_email is null or p_reason not in ('hard-bounce','complaint') or p_reason is null then return 'denied'; end if;
  if not exists(select 1 from zertainity_newsletter_pilot.deliveries d where d.email_id=p_email_id and d.email=p_email)
    then return 'unknown'; end if;
  insert into zertainity_newsletter_pilot.suppression_events(event_id,email_id,reason)
    values(p_event,p_email_id,p_reason) on conflict(event_id) do nothing;
  if not found then
    if exists(select 1 from zertainity_newsletter_pilot.suppression_events e where e.event_id=p_event and e.email_id=p_email_id and e.reason=p_reason)
      then return 'duplicate'; end if;
    return 'denied';
  end if;
  -- An already-suppressed address remains suppressed; never create consent.
  perform zertainity_newsletter_pilot.suppress_consent(p_email);
  return 'applied';
exception when check_violation or foreign_key_violation or not_null_violation then return 'denied';
end;
$$;
revoke all on function zertainity_newsletter_pilot.record_delivery(uuid,text,uuid),
  zertainity_newsletter_pilot.apply_delivery_suppression(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function zertainity_newsletter_pilot.record_delivery(uuid,text,uuid),
  zertainity_newsletter_pilot.apply_delivery_suppression(text,uuid,text,text) to zertainity_newsletter_bridge;
commit;
