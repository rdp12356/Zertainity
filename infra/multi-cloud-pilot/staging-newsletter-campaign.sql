-- Isolated staging only. Explicit synthetic recipients, no production sender.
-- Requires consent, delivery ledger and confirmation outbox migrations.
begin;
-- Existing consent procedures become the sole access boundary. The private
-- procedures are narrow and token-bound; never expose this schema to REST.
alter table zertainity_newsletter_pilot.consents add constraint newsletter_fixture_only
  check(email ~ '^[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid$');
alter function zertainity_newsletter_pilot.request_consent(text,uuid,text,text,boolean) security definer;
alter function zertainity_newsletter_pilot.confirm_consent(text) security definer;
alter function zertainity_newsletter_pilot.withdraw_consent(text) security definer;
alter function zertainity_newsletter_pilot.suppress_consent(text) security definer;
alter function zertainity_newsletter_pilot.record_delivery(uuid,text,uuid) security definer;
alter function zertainity_newsletter_pilot.apply_delivery_suppression(text,uuid,text,text) security definer;
revoke all on zertainity_newsletter_pilot.consents,zertainity_newsletter_pilot.consent_events,
  zertainity_newsletter_pilot.deliveries,zertainity_newsletter_pilot.suppression_events from zertainity_newsletter_bridge;
revoke insert(email,generation,state,consent_version,source) on zertainity_newsletter_pilot.consent_events from zertainity_newsletter_bridge;
revoke execute on function zertainity_newsletter_pilot.track_consent_event() from zertainity_newsletter_bridge;

-- A reviewed immutable digest is provisioned by the staging operator, not the
-- dispatcher or newsletter user. No automatic enumeration of subscribers.
create role zertainity_newsletter_campaign_enqueue nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
create role zertainity_newsletter_campaign_dispatch nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema zertainity_newsletter_pilot to zertainity_newsletter_campaign_enqueue,zertainity_newsletter_campaign_dispatch;
create table zertainity_newsletter_pilot.campaigns(
  id uuid primary key, content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),
  enabled boolean not null default false
);
create table zertainity_newsletter_pilot.campaign_messages(
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references zertainity_newsletter_pilot.campaigns(id) on delete cascade,
  email text not null references zertainity_newsletter_pilot.consents(email) on delete cascade
     check(email ~ '^[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid$'),
  generation uuid not null,
  content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),
  state text not null default 'queued' check(state in ('queued','leased','authorized','sent','failed','uncertain','cancelled')),
  lease uuid unique, lease_expires timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  unique(campaign_id,email),
  check ((state in ('leased','authorized') and lease is not null and lease_expires is not null)
      or (state not in ('leased','authorized') and lease is null and lease_expires is null))
);
create index campaign_ready_idx on zertainity_newsletter_pilot.campaign_messages(campaign_id,state,created_at);
alter table zertainity_newsletter_pilot.campaigns enable row level security;
alter table zertainity_newsletter_pilot.campaign_messages enable row level security;
revoke all on zertainity_newsletter_pilot.campaigns,zertainity_newsletter_pilot.campaign_messages
 from public,anon,authenticated,service_role,zertainity_newsletter_bridge,zertainity_newsletter_campaign_enqueue,zertainity_newsletter_campaign_dispatch;

create function zertainity_newsletter_pilot.enqueue_campaign(p_campaign uuid,p_email text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$declare c zertainity_newsletter_pilot.consents%rowtype; h text; begin
  if p_email is null or p_email !~ '^[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid$' then return false; end if;
  select * into c from zertainity_newsletter_pilot.consents where email=p_email and state='confirmed' for share;
  if not found then return false; end if;
  select content_hash into h from zertainity_newsletter_pilot.campaigns where id=p_campaign and enabled for share;
  if not found then return false; end if;
  insert into zertainity_newsletter_pilot.campaign_messages(campaign_id,email,generation,content_hash)
  values(p_campaign,c.email,c.generation,h) on conflict(campaign_id,email) do nothing;
  return found;
exception when lock_not_available or foreign_key_violation or check_violation then return false;
end$$;

-- A lease is never reclaimed. One claim per explicit campaign and digest.
create function zertainity_newsletter_pilot.claim_campaign(p_campaign uuid,p_hash text,p_lease uuid)
returns table(job_id uuid,generation uuid,email text,unsubscribe_hash text)
language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$begin
  if p_lease is null or p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then return; end if;
  update zertainity_newsletter_pilot.campaign_messages m set state='uncertain',lease=null,lease_expires=null
    where m.campaign_id=p_campaign and m.state in ('leased','authorized') and m.lease_expires<=clock_timestamp();
  update zertainity_newsletter_pilot.campaign_messages m set state='cancelled'
    where m.campaign_id=p_campaign and m.state='queued' and not exists(
      select 1 from zertainity_newsletter_pilot.consents c where c.email=m.email and c.generation=m.generation and c.state='confirmed');
  return query with candidate as (
    select m.id,c.unsubscribe_hash from zertainity_newsletter_pilot.campaign_messages m
    join zertainity_newsletter_pilot.consents c on c.email=m.email and c.generation=m.generation and c.state='confirmed'
    join zertainity_newsletter_pilot.campaigns a on a.id=m.campaign_id and a.enabled and a.content_hash=m.content_hash
    where m.campaign_id=p_campaign and m.content_hash=p_hash and m.state='queued'
    order by m.created_at,m.id limit 1 for update of m skip locked
  ) update zertainity_newsletter_pilot.campaign_messages m
    set state='leased',lease=p_lease,lease_expires=clock_timestamp()+interval '60 seconds'
    from candidate where m.id=candidate.id returning m.id,m.generation,m.email,candidate.unsubscribe_hash;
exception when unique_violation or lock_not_available then return;
end$$;

-- Last-moment one-use authorization checks the original consent generation,
-- hash, campaign approval, and exact lease under row locks.
create function zertainity_newsletter_pilot.authorize_campaign(p_job uuid,p_campaign uuid,p_hash text,p_lease uuid,p_unsubscribe text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$declare m zertainity_newsletter_pilot.campaign_messages%rowtype; begin
  select * into m from zertainity_newsletter_pilot.campaign_messages
    where id=p_job and campaign_id=p_campaign and content_hash=p_hash and state='leased' and lease=p_lease and lease_expires>clock_timestamp() for update;
  if not found then return false; end if;
  perform 1 from zertainity_newsletter_pilot.consents c
    where c.email=m.email and c.generation=m.generation and c.state='confirmed' and c.unsubscribe_hash=p_unsubscribe for share;
  if not found then
    update zertainity_newsletter_pilot.campaign_messages set state='cancelled',lease=null,lease_expires=null where id=m.id;
    return false;
  end if;
  perform 1 from zertainity_newsletter_pilot.campaigns a where a.id=m.campaign_id and a.content_hash=m.content_hash and a.enabled for share;
  if not found or m.lease_expires<=clock_timestamp() then return false; end if;
  update zertainity_newsletter_pilot.campaign_messages set state='authorized' where id=m.id;
  return true;
exception when lock_not_available then return false;
end$$;

-- Record the exact authorized receipt even if consent changes AFTER the
-- authorization transaction. This preserves later complaint/bounce suppression.
-- A remote send is not atomic with SQL; ambiguity is never retried.
create function zertainity_newsletter_pilot.finish_campaign(p_job uuid,p_lease uuid,p_result text,p_email_id uuid)
returns text language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$declare m zertainity_newsletter_pilot.campaign_messages%rowtype; target text; begin
  if p_result is null or p_result not in ('sent','not-sent','unknown') or (p_result='sent') is distinct from (p_email_id is not null) then return 'denied'; end if;
  select * into m from zertainity_newsletter_pilot.campaign_messages
    where id=p_job and state='authorized' and lease=p_lease and lease_expires>clock_timestamp() for update;
  if not found then return 'denied'; end if;
  if p_result='sent' then
    insert into zertainity_newsletter_pilot.deliveries(email_id,email,generation)
      values(p_email_id,m.email,m.generation) on conflict(email_id) do nothing;
    -- Never accept a reused provider delivery ID (even same recipient).
    target:=case when found then 'sent' else 'uncertain' end;
  elsif p_result='not-sent' then target:='failed';
  else target:='uncertain'; end if;
  update zertainity_newsletter_pilot.campaign_messages set state=target,lease=null,lease_expires=null where id=m.id;
  return target;
exception when lock_not_available or foreign_key_violation or check_violation then return 'denied';
end$$;

revoke all on function zertainity_newsletter_pilot.enqueue_campaign(uuid,text),
 zertainity_newsletter_pilot.claim_campaign(uuid,text,uuid),
 zertainity_newsletter_pilot.authorize_campaign(uuid,uuid,text,uuid,text),
 zertainity_newsletter_pilot.finish_campaign(uuid,uuid,text,uuid)
 from public,anon,authenticated,service_role,zertainity_newsletter_bridge,zertainity_newsletter_enqueue,zertainity_newsletter_dispatch,zertainity_newsletter_campaign_enqueue,zertainity_newsletter_campaign_dispatch;
grant execute on function zertainity_newsletter_pilot.enqueue_campaign(uuid,text) to zertainity_newsletter_campaign_enqueue;
grant execute on function zertainity_newsletter_pilot.claim_campaign(uuid,text,uuid),
 zertainity_newsletter_pilot.authorize_campaign(uuid,uuid,text,uuid,text),
 zertainity_newsletter_pilot.finish_campaign(uuid,uuid,text,uuid) to zertainity_newsletter_campaign_dispatch;
commit;
