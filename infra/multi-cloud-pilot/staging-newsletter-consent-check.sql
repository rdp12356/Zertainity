-- Tests only .invalid addresses, all changes rolled back.
do $test$
declare e text:='newsletter-fixture@example.invalid'; e2 text:='newsletter-expired@example.invalid';
  g uuid:='00000000-0000-4000-8000-000000000411'; g2 uuid:='00000000-0000-4000-8000-000000000412';
  g3 uuid:='00000000-0000-4000-8000-000000000413'; r text;
  c text:=repeat('a',64); u text:=repeat('b',64); c2 text:=repeat('c',64); u2 text:=repeat('d',64);
begin
  foreach r in array array['anon','authenticated','service_role','zertainity_auth_gateway'] loop
    if has_schema_privilege(r,'zertainity_newsletter_pilot','USAGE') or
       has_table_privilege(r,'zertainity_newsletter_pilot.consents','SELECT') or
       has_function_privilege(r,'zertainity_newsletter_pilot.request_consent(text,uuid,text,text,boolean)','EXECUTE')
       or has_function_privilege(r,'zertainity_newsletter_pilot.confirm_consent(text)','EXECUTE')
       then raise exception 'unsafe role: %',r; end if;
  end loop;
  begin
    execute 'grant zertainity_newsletter_bridge to postgres with set true';
    execute 'set local role zertainity_newsletter_bridge';
    if zertainity_newsletter_pilot.request_consent(e,g,c,u,false) then raise exception 'implicit consent'; end if;
    if not zertainity_newsletter_pilot.request_consent(e,g,c,u,true) then raise exception 'explicit request denied'; end if;
    if zertainity_newsletter_pilot.request_consent(e,g2,c2,u2,true) then raise exception 'cooldown failed'; end if;
    if zertainity_newsletter_pilot.confirm_consent(c2) then raise exception 'wrong code accepted'; end if;
    if not zertainity_newsletter_pilot.confirm_consent(c) or zertainity_newsletter_pilot.confirm_consent(c) then raise exception 'one-time confirmation failed'; end if;
    execute 'reset role';
    if not exists(select 1 from zertainity_newsletter_pilot.consents where email=e and state='confirmed' and confirmation_hash is null)
      then raise exception 'confirmed state absent'; end if;
    execute 'set local role zertainity_newsletter_bridge';
    if zertainity_newsletter_pilot.request_consent(e,g2,c2,u2,true) then raise exception 'confirmed consent overwritten'; end if;
    if not zertainity_newsletter_pilot.withdraw_consent(u) or zertainity_newsletter_pilot.withdraw_consent(u) then raise exception 'withdrawal failed'; end if;
    if not zertainity_newsletter_pilot.suppress_consent(e) then raise exception 'suppression failed'; end if;
    execute 'reset role';
    update zertainity_newsletter_pilot.consents set requested_at=now()-interval '2 days',expires_at=now()-interval '1 day' where email=e;
    execute 'set local role zertainity_newsletter_bridge';
    if zertainity_newsletter_pilot.request_consent(e,g2,c2,u2,true) then raise exception 'suppressed address reactivated'; end if;
    if not zertainity_newsletter_pilot.request_consent(e2,g3,c2,u2,true) then raise exception 'expiry fixture failed'; end if;
    execute 'reset role';
    update zertainity_newsletter_pilot.consents set requested_at=now()-interval '2 days',expires_at=now()-interval '1 day' where email=e2;
    execute 'set local role zertainity_newsletter_bridge';
    if zertainity_newsletter_pilot.confirm_consent(c2) then raise exception 'expired code accepted'; end if;
    execute 'reset role';
    if (select count(*) from zertainity_newsletter_pilot.consent_events where email=e)<>4 then raise exception 'consent audit history incomplete'; end if;
    raise exception using errcode='ZT015',message='intentional rollback';
  exception when sqlstate 'ZT015' then null;
  end;
end;
$test$;
