begin;
do $test$
declare j1 uuid:='00000000-0000-4000-8000-000000002801'; j2 uuid:='00000000-0000-4000-8000-000000002802';
 j3 uuid:='00000000-0000-4000-8000-000000002803'; j4 uuid:='00000000-0000-4000-8000-000000002804';
 gen uuid:='00000000-0000-4000-8000-000000002805'; lease uuid:='00000000-0000-4000-8000-000000002806';
 lease2 uuid:='00000000-0000-4000-8000-000000002807'; h text:=repeat('a',64); r text:=repeat('b',64);
begin
 if (select count(*) from zertainity_email_pilot.providers)<>13 or exists(select 1 from zertainity_email_pilot.providers where enabled)
 then raise exception 'default disabled'; end if;
 if has_schema_privilege('anon','zertainity_email_pilot','usage') or has_schema_privilege('service_role','zertainity_email_pilot','usage')
 or has_function_privilege('authenticated','zertainity_email_pilot.reserve(uuid,text,text,uuid)','execute')
 or has_table_privilege('zertainity_email_dispatch','zertainity_email_pilot.providers','update')
 or has_function_privilege('zertainity_email_monitor','zertainity_email_pilot.reserve(uuid,text,text,uuid)','execute')
 or has_function_privilege('zertainity_email_dispatch','zertainity_email_pilot.suppress(text,text,text)','execute')
 or not has_function_privilege('zertainity_email_monitor','zertainity_email_pilot.monitor()','execute')
 then raise exception 'role boundary'; end if;
 insert into zertainity_email_pilot.jobs(id,email,kind,content_hash,expires_at)
 values(j1,'router@example.invalid','transactional',h,now()+interval '10 minutes'),
 (j2,'router@example.invalid','transactional',h,now()+interval '10 minutes'),
 (j3,'router-other@example.invalid','transactional',h,now()+interval '10 minutes');
 if zertainity_email_pilot.reserve(j1,h,'sendpulse',lease)<>'unavailable' then raise exception 'disabled'; end if;
 update zertainity_email_pilot.providers set enabled=true,attested_at=now()-interval '1 minute',attested_until=now()+interval '1 hour',quota_hour=1 where id in ('sendpulse','brevo','mailtrap');
 if zertainity_email_pilot.reserve(j1,repeat('c',64),'sendpulse',lease)<>'denied' then raise exception 'content binding'; end if;
 if zertainity_email_pilot.reserve(j1,h,'sendpulse',lease)<>'reserved' then raise exception 'reserve'; end if;
 if zertainity_email_pilot.reserve(j1,h,'brevo',lease2)<>'denied' then raise exception 'duplicate job'; end if;
 if zertainity_email_pilot.reserve(j3,h,'sendpulse',lease2)<>'unavailable' then raise exception 'quota'; end if;
 if not zertainity_email_pilot.finish(j1,'sendpulse',lease,'accepted',r) then raise exception 'finish'; end if;
 if not zertainity_email_pilot.suppress('sendpulse',r,'hard-bounce') then raise exception 'suppress'; end if;
 if zertainity_email_pilot.reserve(j2,h,'brevo',lease2)<>'denied' then raise exception 'cross-provider suppression'; end if;
 if zertainity_email_pilot.reserve(j3,h,'brevo',lease2)<>'reserved' then raise exception 'fallback reserve'; end if;
 if not zertainity_email_pilot.finish(j3,'brevo',lease2,'unknown',null) then raise exception 'unknown'; end if;
 if (select enabled from zertainity_email_pilot.providers where id='brevo') then raise exception 'unknown disables provider'; end if;
 if (select available from zertainity_email_pilot.monitor() where provider='sendpulse') then raise exception 'quota monitor'; end if;
 -- Remove pending suppressed transactional fixture so newsletter priority can clear.
 delete from zertainity_email_pilot.jobs where id=j2;
 update zertainity_email_pilot.providers set quota_hour=10 where id='mailtrap';
 insert into zertainity_email_pilot.jobs(id,email,kind,generation,content_hash,expires_at)
 values(j4,'router-news@example.invalid','newsletter',gen,h,now()+interval '10 minutes');
 if zertainity_email_pilot.reserve(j4,h,'mailtrap',gen)<>'denied' then raise exception 'consent required'; end if;
 if not zertainity_newsletter_pilot.request_consent('router-news@example.invalid',gen,repeat('d',64),repeat('e',64),true)
 or not zertainity_newsletter_pilot.confirm_consent(repeat('d',64)) then raise exception 'consent fixture'; end if;
 if zertainity_email_pilot.reserve(j4,h,'sendpulse',gen)<>'unavailable' then raise exception 'transactional only'; end if;
 if zertainity_email_pilot.reserve(j4,h,'mailtrap',gen)<>'reserved' then raise exception 'newsletter reserve'; end if;
 if not zertainity_email_pilot.finish(j4,'mailtrap',gen,'rejected',null) then raise exception 'definitive rejection'; end if;
 if not zertainity_newsletter_pilot.withdraw_consent(repeat('e',64)) then raise exception 'withdraw'; end if;
 if zertainity_email_pilot.reserve(j4,h,'postmark',gen)<>'denied' then raise exception 'withdrawal gate'; end if;
 -- OneSignal must never acquire a transaction-only recipient or bypass central consent.
 update zertainity_email_pilot.providers set enabled=true,attested_at=now()-interval '1 minute',attested_until=now()+interval '1 hour' where id in ('onesignal','loops');
 insert into zertainity_email_pilot.jobs(id,email,kind,content_hash,expires_at) values
 ('00000000-0000-4000-8000-000000002810','contact-a@example.invalid','transactional',h,now()+interval '10 minutes'),
 ('00000000-0000-4000-8000-000000002811','contact-b@example.invalid','transactional',h,now()+interval '10 minutes'),
 ('00000000-0000-4000-8000-000000002812','contact-a@example.invalid','transactional',h,now()+interval '10 minutes');
 if zertainity_email_pilot.reserve('00000000-0000-4000-8000-000000002810',h,'onesignal','00000000-0000-4000-8000-000000002813')<>'unavailable' then raise exception 'OneSignal transaction block'; end if;
 update zertainity_email_pilot.providers set quota_contacts=1 where id='loops';
 if zertainity_email_pilot.reserve('00000000-0000-4000-8000-000000002810',h,'loops','00000000-0000-4000-8000-000000002813')<>'reserved' then raise exception 'first contact'; end if;
 if not zertainity_email_pilot.finish('00000000-0000-4000-8000-000000002810','loops','00000000-0000-4000-8000-000000002813','accepted',repeat('f',64)) then raise exception 'contact receipt'; end if;
 if zertainity_email_pilot.reserve('00000000-0000-4000-8000-000000002811',h,'loops','00000000-0000-4000-8000-000000002814')<>'unavailable' then raise exception 'contact cap'; end if;
 if zertainity_email_pilot.reserve('00000000-0000-4000-8000-000000002812',h,'loops','00000000-0000-4000-8000-000000002815')<>'reserved' then raise exception 'existing contact count'; end if;
 if (select contacts_used from zertainity_email_pilot.monitor() where provider='loops')<>1 then raise exception 'contact monitor'; end if;
end;
$test$;
rollback;
