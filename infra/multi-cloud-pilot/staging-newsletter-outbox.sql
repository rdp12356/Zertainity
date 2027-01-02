-- ISOLATED STAGING ONLY. Fixtures and NOLOGIN function-only roles; no sender.
begin;
create role zertainity_newsletter_enqueue nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
create role zertainity_newsletter_dispatch nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema zertainity_newsletter_pilot to zertainity_newsletter_enqueue,zertainity_newsletter_dispatch;
create table zertainity_newsletter_pilot.confirmation_outbox (
  generation uuid primary key,
  email text not null references zertainity_newsletter_pilot.consents(email) on delete cascade check(email ~ '^[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid$'),
  state text not null check(state in ('queued','leased','sent','failed','uncertain','cancelled')) default 'queued',
  attempts integer not null check(attempts between 0 and 3) default 0,
  next_attempt_at timestamptz not null default statement_timestamp(),
  lease uuid unique,
  lease_expires timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  check ((state='leased' and lease is not null and lease_expires is not null) or (state<>'leased' and lease is null and lease_expires is null))
);
create index newsletter_outbox_ready_idx on zertainity_newsletter_pilot.confirmation_outbox(state,next_attempt_at);
alter table zertainity_newsletter_pilot.confirmation_outbox enable row level security;
revoke all on table zertainity_newsletter_pilot.confirmation_outbox from public,anon,authenticated,service_role,zertainity_newsletter_bridge,zertainity_newsletter_enqueue,zertainity_newsletter_dispatch;
-- Consent and queue are committed together. Hashes only; no plaintext tokens.
create function zertainity_newsletter_pilot.enqueue_confirmation(p_email text,p_generation uuid,p_confirmation text,p_unsubscribe text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$begin
  if p_email is null or p_email !~ '^[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid$' then return false; end if;
  if not zertainity_newsletter_pilot.request_consent(p_email,p_generation,p_confirmation,p_unsubscribe,true) then return false; end if;
  insert into zertainity_newsletter_pilot.confirmation_outbox(generation,email) values(p_generation,p_email);
  return true;
exception when unique_violation or foreign_key_violation or check_violation or not_null_violation or lock_not_available then return false;
end$$;
-- Never reclaim an expired lease: the send may already have occurred. Only
-- a definite NOT-SENT response may schedule another attempt.
create function zertainity_newsletter_pilot.claim_confirmation(p_lease uuid)
returns table(generation uuid,email text,attempts integer,confirmation_hash text,unsubscribe_hash text) language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$begin
  if p_lease is null then return; end if;
  update zertainity_newsletter_pilot.confirmation_outbox o set state='uncertain',lease=null,lease_expires=null where o.state='leased' and o.lease_expires<=statement_timestamp();
  update zertainity_newsletter_pilot.confirmation_outbox o set state='cancelled'
    where o.state='queued' and not exists(select 1 from zertainity_newsletter_pilot.consents c where c.email=o.email and c.generation=o.generation and c.state='pending' and c.expires_at>statement_timestamp());
  return query with candidate as (
    select o.generation,c.confirmation_hash,c.unsubscribe_hash from zertainity_newsletter_pilot.confirmation_outbox o
      join zertainity_newsletter_pilot.consents c on c.email=o.email and c.generation=o.generation
      where o.state='queued' and o.attempts<3 and o.next_attempt_at<=statement_timestamp() and c.state='pending' and c.expires_at>statement_timestamp()
      order by o.next_attempt_at,o.generation limit 1 for update of o skip locked
  ) update zertainity_newsletter_pilot.confirmation_outbox o set state='leased',attempts=o.attempts+1,lease=p_lease,lease_expires=statement_timestamp()+interval '60 seconds'
    from candidate where o.generation=candidate.generation returning o.generation,o.email,o.attempts,candidate.confirmation_hash,candidate.unsubscribe_hash;
exception when unique_violation or lock_not_available then return;
end$$;
-- A receipt must be correlated to the existing private delivery ledger.
-- A lost receipt/lease, unexpected state or ambiguous send is never retried.
create function zertainity_newsletter_pilot.finish_confirmation(p_generation uuid,p_lease uuid,p_result text,p_email_id uuid)
returns text language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$declare o zertainity_newsletter_pilot.confirmation_outbox%rowtype; target text; begin
  if p_result is null or p_result not in ('sent','not-sent','unknown') or (p_result='sent') is distinct from (p_email_id is not null) then return 'denied'; end if;
  select * into o from zertainity_newsletter_pilot.confirmation_outbox where generation=p_generation and state='leased' and lease=p_lease and lease_expires>statement_timestamp() for update;
  if not found then return 'denied'; end if;
  if p_result='sent' then
    target:=case when zertainity_newsletter_pilot.record_delivery(p_email_id,o.email,o.generation) then 'sent' else 'uncertain' end;
  elsif p_result='unknown' then target:='uncertain';
  elsif o.attempts>=3 then target:='failed';
  else target:='queued'; end if;
  update zertainity_newsletter_pilot.confirmation_outbox set state=target,lease=null,lease_expires=null,next_attempt_at=statement_timestamp()+interval '60 seconds' where generation=p_generation;
  return target;
exception when lock_not_available then return 'denied';
end$$;
revoke all on function zertainity_newsletter_pilot.enqueue_confirmation(text,uuid,text,text),zertainity_newsletter_pilot.claim_confirmation(uuid),zertainity_newsletter_pilot.finish_confirmation(uuid,uuid,text,uuid) from public,anon,authenticated,service_role,zertainity_newsletter_bridge;
grant execute on function zertainity_newsletter_pilot.enqueue_confirmation(text,uuid,text,text) to zertainity_newsletter_enqueue;
grant execute on function zertainity_newsletter_pilot.claim_confirmation(uuid),zertainity_newsletter_pilot.finish_confirmation(uuid,uuid,text,uuid) to zertainity_newsletter_dispatch;
commit;
