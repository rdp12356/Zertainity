-- Fixture-only rollback check for atomic queue, exact lease, retry and uncertain outcomes.
begin;
do $$begin
  if has_table_privilege('zertainity_newsletter_dispatch','zertainity_newsletter_pilot.confirmation_outbox','SELECT') or has_table_privilege('zertainity_newsletter_enqueue','zertainity_newsletter_pilot.consents','INSERT') or has_function_privilege('zertainity_newsletter_enqueue','zertainity_newsletter_pilot.claim_confirmation(uuid)','EXECUTE') or has_function_privilege('zertainity_newsletter_dispatch','zertainity_newsletter_pilot.enqueue_confirmation(text,uuid,text,text)','EXECUTE') or has_function_privilege('authenticated','zertainity_newsletter_pilot.enqueue_confirmation(text,uuid,text,text)','EXECUTE') then raise exception 'Outbox privilege boundary failed'; end if;
end$$;
grant zertainity_newsletter_enqueue,zertainity_newsletter_dispatch to postgres with set true;
set local role zertainity_newsletter_enqueue;
do $$begin
  if zertainity_newsletter_pilot.enqueue_confirmation('real@example.com','00000000-0000-4000-8000-000000009001',repeat('a',64),repeat('b',64)) then raise exception 'Real address queued'; end if;
  if not zertainity_newsletter_pilot.enqueue_confirmation('queue@example.invalid','00000000-0000-4000-8000-000000009001',repeat('a',64),repeat('b',64)) then raise exception 'Fixture enqueue failed'; end if;
  if zertainity_newsletter_pilot.enqueue_confirmation('queue@example.invalid','00000000-0000-4000-8000-000000009002',repeat('c',64),repeat('d',64)) then raise exception 'Duplicate request bypassed cooldown'; end if;
end$$;
set local role zertainity_newsletter_dispatch;
do $$begin
  if (select count(*) from zertainity_newsletter_pilot.claim_confirmation('00000000-0000-4000-8000-000000009010'))<>1 then raise exception 'Claim failed'; end if;
  if exists(select 1 from zertainity_newsletter_pilot.claim_confirmation('00000000-0000-4000-8000-000000009011')) then raise exception 'Double claim'; end if;
  if zertainity_newsletter_pilot.finish_confirmation('00000000-0000-4000-8000-000000009001','00000000-0000-4000-8000-000000009011','sent','00000000-0000-4000-8000-000000009020')<>'denied' then raise exception 'Wrong lease finished'; end if;
  if zertainity_newsletter_pilot.finish_confirmation('00000000-0000-4000-8000-000000009001','00000000-0000-4000-8000-000000009010','not-sent',null)<>'queued' then raise exception 'Known failure not queued'; end if;
end$$;
reset role;
update zertainity_newsletter_pilot.confirmation_outbox set next_attempt_at=statement_timestamp()-interval '1 second';
set local role zertainity_newsletter_dispatch;
do $$begin
  if (select attempts from zertainity_newsletter_pilot.claim_confirmation('00000000-0000-4000-8000-000000009012')) is distinct from 2 then raise exception 'Retry attempt not recorded'; end if;
  if zertainity_newsletter_pilot.finish_confirmation('00000000-0000-4000-8000-000000009001','00000000-0000-4000-8000-000000009012','sent','00000000-0000-4000-8000-000000009020')<>'sent' then raise exception 'Receipt not recorded'; end if;
  if exists(select 1 from zertainity_newsletter_pilot.claim_confirmation('00000000-0000-4000-8000-000000009013')) then raise exception 'Sent message reclaimed'; end if;
end$$;
reset role;
set local role zertainity_newsletter_enqueue;
select zertainity_newsletter_pilot.enqueue_confirmation('expired-lease@example.invalid','00000000-0000-4000-8000-000000009003',repeat('c',64),repeat('d',64));
set local role zertainity_newsletter_dispatch;
select * from zertainity_newsletter_pilot.claim_confirmation('00000000-0000-4000-8000-000000009014');
reset role;
update zertainity_newsletter_pilot.confirmation_outbox set lease_expires=statement_timestamp()-interval '1 second' where generation='00000000-0000-4000-8000-000000009003';
set local role zertainity_newsletter_dispatch;
do $$begin
  if exists(select 1 from zertainity_newsletter_pilot.claim_confirmation('00000000-0000-4000-8000-000000009015')) then raise exception 'Expired lease reclaimed automatically'; end if;
end$$;
reset role;
do $$begin
  if (select state from zertainity_newsletter_pilot.confirmation_outbox where generation='00000000-0000-4000-8000-000000009003') is distinct from 'uncertain' or (select count(*) from zertainity_newsletter_pilot.deliveries where email='queue@example.invalid')<>1 then raise exception 'Final state invalid'; end if;
end$$;
rollback;
