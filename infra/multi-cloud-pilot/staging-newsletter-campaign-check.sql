-- Isolated rollback; never send an email.
begin;
do $acl$
declare r text; t text;
begin
 foreach r in array array['zertainity_newsletter_bridge','zertainity_newsletter_campaign_enqueue','zertainity_newsletter_campaign_dispatch'] loop
   foreach t in array array['consents','consent_events','deliveries','suppression_events','campaigns','campaign_messages'] loop
     if has_any_column_privilege(r,'zertainity_newsletter_pilot.'||t,'SELECT') or
        has_any_column_privilege(r,'zertainity_newsletter_pilot.'||t,'INSERT') or
        has_any_column_privilege(r,'zertainity_newsletter_pilot.'||t,'UPDATE') or
        has_table_privilege(r,'zertainity_newsletter_pilot.'||t,'DELETE') then raise exception 'Unsafe ACL: % %',r,t; end if;
   end loop;
 end loop;
 if has_function_privilege('authenticated','zertainity_newsletter_pilot.claim_campaign(uuid,text,uuid)','EXECUTE')
    or has_function_privilege('zertainity_newsletter_campaign_enqueue','zertainity_newsletter_pilot.authorize_campaign(uuid,uuid,text,uuid,text)','EXECUTE')
    or has_function_privilege('zertainity_newsletter_campaign_dispatch','zertainity_newsletter_pilot.enqueue_campaign(uuid,text)','EXECUTE')
    then raise exception 'Unsafe campaign function grant'; end if;
end;
$acl$;
grant zertainity_newsletter_bridge,zertainity_newsletter_campaign_enqueue,zertainity_newsletter_campaign_dispatch to postgres with set true;
do $test$
declare
 ca uuid:='00000000-0000-4000-8000-000000002611'; cb uuid:='00000000-0000-4000-8000-000000002612';
 ga uuid:='00000000-0000-4000-8000-000000002613'; gb uuid:='00000000-0000-4000-8000-000000002614';
 l uuid:='00000000-0000-4000-8000-000000002615'; l2 uuid:='00000000-0000-4000-8000-000000002616';
 receipt uuid:='00000000-0000-4000-8000-000000002617'; j uuid;
 a text:='campaign-a@example.invalid'; b text:='campaign-b@example.invalid'; h text:=repeat('a',64);
begin
 insert into zertainity_newsletter_pilot.campaigns(id,content_hash,enabled) values(ca,h,true),(cb,h,false);
 execute 'set local role zertainity_newsletter_bridge';
 if zertainity_newsletter_pilot.request_consent('real@example.com',ga,repeat('1',64),repeat('2',64),true) then raise exception 'Real consent accepted'; end if;
 if not zertainity_newsletter_pilot.request_consent(a,ga,repeat('1',64),repeat('2',64),true)
    or not zertainity_newsletter_pilot.request_consent(b,gb,repeat('3',64),repeat('4',64),true)
    or not zertainity_newsletter_pilot.confirm_consent(repeat('1',64)) then raise exception 'Fixtures failed'; end if;
 execute 'reset role';
 execute 'set local role zertainity_newsletter_campaign_enqueue';
 if zertainity_newsletter_pilot.enqueue_campaign(ca,b) or zertainity_newsletter_pilot.enqueue_campaign(cb,a)
    or zertainity_newsletter_pilot.enqueue_campaign(ca,'real@example.com')
    or not zertainity_newsletter_pilot.enqueue_campaign(ca,a)
    or zertainity_newsletter_pilot.enqueue_campaign(ca,a) then raise exception 'Queue boundary failed'; end if;
 execute 'reset role';
 execute 'set local role zertainity_newsletter_campaign_dispatch';
 if exists(select 1 from zertainity_newsletter_pilot.claim_campaign(ca,repeat('f',64),l)) then raise exception 'Wrong review digest accepted'; end if;
 select job_id into j from zertainity_newsletter_pilot.claim_campaign(ca,h,l);
 if j is null or exists(select 1 from zertainity_newsletter_pilot.claim_campaign(ca,h,l2))
    or zertainity_newsletter_pilot.authorize_campaign(j,ca,h,l2,repeat('2',64))
    or not zertainity_newsletter_pilot.authorize_campaign(j,ca,h,l,repeat('2',64))
    or zertainity_newsletter_pilot.authorize_campaign(j,ca,h,l,repeat('2',64))
    then raise exception 'Lease or authorization replay boundary failed'; end if;
 execute 'reset role';
 execute 'set local role zertainity_newsletter_bridge';
 if not zertainity_newsletter_pilot.withdraw_consent(repeat('2',64)) then raise exception 'Withdrawal failed'; end if;
 execute 'reset role';
 execute 'set local role zertainity_newsletter_campaign_dispatch';
 if zertainity_newsletter_pilot.finish_campaign(j,l2,'sent',receipt)<>'denied'
    or zertainity_newsletter_pilot.finish_campaign(j,l,'sent',receipt)<>'sent'
    or zertainity_newsletter_pilot.finish_campaign(j,l,'sent',receipt)<>'denied'
    or exists(select 1 from zertainity_newsletter_pilot.claim_campaign(ca,h,l2)) then raise exception 'Receipt or replay boundary failed'; end if;
 execute 'reset role';
 execute 'set local role zertainity_newsletter_bridge';
 if zertainity_newsletter_pilot.apply_delivery_suppression('msg_campaignfixture',receipt,a,'complaint')<>'applied'
    or not zertainity_newsletter_pilot.confirm_consent(repeat('3',64)) then raise exception 'Suppression or second confirmation failed'; end if;
 execute 'reset role';
 execute 'set local role zertainity_newsletter_campaign_enqueue';
 if zertainity_newsletter_pilot.enqueue_campaign(ca,a) or not zertainity_newsletter_pilot.enqueue_campaign(ca,b)
    then raise exception 'Suppressed or second invite boundary failed'; end if;
 execute 'reset role';
 execute 'set local role zertainity_newsletter_campaign_dispatch';
 select job_id into j from zertainity_newsletter_pilot.claim_campaign(ca,h,l2);
 if j is null then raise exception 'Second job absent'; end if;
 execute 'reset role';
 execute 'set local role zertainity_newsletter_bridge';
 if not zertainity_newsletter_pilot.withdraw_consent(repeat('4',64)) then raise exception 'Second withdrawal failed'; end if;
 execute 'reset role';
 execute 'set local role zertainity_newsletter_campaign_dispatch';
 if zertainity_newsletter_pilot.authorize_campaign(j,ca,h,l2,repeat('4',64))
    or zertainity_newsletter_pilot.finish_campaign(j,l2,'sent',receipt)<>'denied'
    then raise exception 'Withdrawal during lease allowed delivery'; end if;
 execute 'reset role';
 if (select state from zertainity_newsletter_pilot.consents where email=a)<>'suppressed'
    or (select state from zertainity_newsletter_pilot.campaign_messages where id=j)<>'cancelled'
    or (select count(*) from zertainity_newsletter_pilot.deliveries where email_id=receipt)<>1 then raise exception 'Final receipt/consent state failed'; end if;
end;
$test$;
rollback;
