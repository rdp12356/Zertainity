-- Synthetic staging regression. Always rollback fixture records.
do $test$
declare
  a text:='delivery-1801@example.invalid';
  b text:='delivery-1802@example.invalid';
  ga uuid:='00000000-0000-4000-8000-000000001801';
  gb uuid:='00000000-0000-4000-8000-000000001802';
  ea uuid:='00000000-0000-4000-8000-000000001811';
  eb uuid:='00000000-0000-4000-8000-000000001812';
  r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(r,'zertainity_newsletter_pilot.deliveries','SELECT')
      or has_table_privilege(r,'zertainity_newsletter_pilot.suppression_events','INSERT')
      or has_function_privilege(r,'zertainity_newsletter_pilot.apply_delivery_suppression(text,uuid,text,text)','EXECUTE')
      then raise exception 'Public API role could read or modify ledger'; end if;
  end loop;
  begin
    execute 'grant zertainity_newsletter_bridge to postgres with set true';
    execute 'set local role zertainity_newsletter_bridge';
    if not zertainity_newsletter_pilot.request_consent(a,ga,repeat('1',64),repeat('2',64),true)
      or not zertainity_newsletter_pilot.request_consent(b,gb,repeat('3',64),repeat('4',64),true)
      then raise exception 'Fixture consent failed'; end if;
    if zertainity_newsletter_pilot.record_delivery(ea,a,gb)
      or zertainity_newsletter_pilot.record_delivery(ea,'other@example.invalid',ga)
      then raise exception 'Mismatched consent generation accepted'; end if;
    if not zertainity_newsletter_pilot.record_delivery(ea,a,ga)
      or not zertainity_newsletter_pilot.record_delivery(eb,b,gb)
      or not zertainity_newsletter_pilot.record_delivery(ea,a,ga)
      then raise exception 'Exact delivery registration failed'; end if;
    if zertainity_newsletter_pilot.apply_delivery_suppression('msg_fixture001',ea,b,'hard-bounce') <> 'unknown'
      then raise exception 'Wrong recipient was accepted'; end if;
    if zertainity_newsletter_pilot.apply_delivery_suppression('msg_fixture001',ea,a,'transient') <> 'denied'
      then raise exception 'Transient bounce was accepted'; end if;
    if zertainity_newsletter_pilot.apply_delivery_suppression('msg_fixture001',ea,a,'hard-bounce') <> 'applied'
      then raise exception 'Valid suppression failed'; end if;
    if zertainity_newsletter_pilot.apply_delivery_suppression('msg_fixture001',ea,a,'hard-bounce') <> 'duplicate'
      then raise exception 'Replay was not deduplicated'; end if;
    if zertainity_newsletter_pilot.apply_delivery_suppression('msg_fixture001',eb,b,'complaint') <> 'denied'
      then raise exception 'Event ID conflict accepted'; end if;
    execute 'reset role';
    if exists(select 1 from zertainity_newsletter_pilot.consents where email=a and state<>'suppressed')
      or exists(select 1 from zertainity_newsletter_pilot.consents where email=b and state<>'pending')
      then raise exception 'Incorrect consent state'; end if;
    execute 'set local role zertainity_newsletter_bridge';
    if zertainity_newsletter_pilot.confirm_consent(repeat('1',64))
      then raise exception 'Suppressed consent regained eligibility'; end if;
    execute 'reset role';
    raise exception using errcode='ZT018',message='Intentional rollback after delivery regression';
  exception when sqlstate 'ZT018' then null;
  end;
end;
$test$;
