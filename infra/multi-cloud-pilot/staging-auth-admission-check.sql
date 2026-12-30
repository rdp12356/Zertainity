begin;
do $$begin
  if exists(select 1 from zertainity_auth_pilot.admission_policy where enabled) or exists(select 1 from zertainity_auth_pilot.admission_health)
  or exists(select 1 from zertainity_auth_pilot.admission_counts) then raise exception 'Expected disabled empty admission'; end if;
  if has_function_privilege('anon','zertainity_auth_pilot.auth_admission_snapshot()','EXECUTE')
  or has_function_privilege('authenticated','zertainity_auth_pilot.reserve_auth_admission(text,text)','EXECUTE')
  or has_function_privilege('service_role','zertainity_auth_pilot.publish_admission_health(text,text,timestamptz,timestamptz,integer,integer)','EXECUTE')
  or has_function_privilege('zertainity_auth_monitor','zertainity_auth_pilot.reserve_auth_admission(text,text)','EXECUTE')
  or has_function_privilege('zertainity_auth_admission','zertainity_auth_pilot.publish_admission_health(text,text,timestamptz,timestamptz,integer,integer)','EXECUTE')
  or has_table_privilege('zertainity_auth_probe','zertainity_auth_pilot.admission_policy','UPDATE')
  or has_table_privilege('zertainity_auth_admission','zertainity_auth_pilot.admission_counts','INSERT')
  or has_table_privilege('zertainity_auth_monitor','zertainity_auth_pilot.admission_health','SELECT')
  then raise exception 'admission ACL too broad'; end if;
end$$;
grant zertainity_auth_probe,zertainity_auth_admission,zertainity_auth_monitor to postgres with set true;
set local role zertainity_auth_admission;
do $$begin
  if zertainity_auth_pilot.reserve_auth_admission('firebase','student-signup') then raise exception 'disabled provider admitted'; end if;
end$$;
reset role;
update zertainity_auth_pilot.admission_policy set enabled=true,attested_at=now()-interval '1 minute',attested_until=now()+interval '30 minutes';
set local role zertainity_auth_probe;
do $$begin
  if not zertainity_auth_pilot.publish_admission_health('firebase','healthy',now(),now(),50,7500)
    or not zertainity_auth_pilot.publish_admission_health('workos','healthy',now(),now(),60,100)
    or not zertainity_auth_pilot.publish_admission_health('supabase','healthy',now(),now(),80,300)
    or zertainity_auth_pilot.publish_admission_health('firebase','healthy',now()-interval '1 second',now(),50,0)
    or zertainity_auth_pilot.publish_admission_health('workos','healthy',now(),now()-interval '61 seconds',60,100)
    or zertainity_auth_pilot.publish_admission_health('unknown','healthy',now(),now(),1,0)
    then raise exception 'health sample validation failed'; end if;
end$$;
set local role zertainity_auth_admission;
do $$declare i integer; begin
  if zertainity_auth_pilot.reserve_auth_admission('supabase','student-signup') or zertainity_auth_pilot.reserve_auth_admission('firebase','institution')
    or zertainity_auth_pilot.reserve_auth_admission('supabase','existing') then raise exception 'wrong issuer admitted'; end if;
  for i in 1..8 loop if not zertainity_auth_pilot.reserve_auth_admission('firebase','student-signup') then raise exception 'valid firebase denied'; end if; end loop;
  if zertainity_auth_pilot.reserve_auth_admission('firebase','student-signup') then raise exception 'provider minute cap exceeded'; end if;
  for i in 1..8 loop if not zertainity_auth_pilot.reserve_auth_admission('workos','institution') then raise exception 'valid workos denied'; end if; end loop;
  for i in 1..4 loop if not zertainity_auth_pilot.reserve_auth_admission('supabase','linked-recovery') then raise exception 'valid linked recovery denied'; end if; end loop;
  if zertainity_auth_pilot.reserve_auth_admission('supabase','linked-recovery') then raise exception 'global minute cap exceeded'; end if;
end$$;
set local role zertainity_auth_monitor;
do $$begin
  if (select count(*) from zertainity_auth_pilot.auth_admission_snapshot())<>3 or
    (select used_minute from zertainity_auth_pilot.auth_admission_snapshot() where provider='firebase')<>8 or
    (select global_minute from zertainity_auth_pilot.auth_admission_snapshot() where provider='workos')<>20 then raise exception 'snapshot mismatch'; end if;
end$$;
reset role;
delete from zertainity_auth_pilot.admission_counts;
update zertainity_auth_pilot.admission_health set quota_bps=9000 where provider='firebase';
update zertainity_auth_pilot.admission_health set observed_at=now()-interval '61 seconds' where provider='workos';
update zertainity_auth_pilot.admission_policy set attested_at=now()-interval '30 minutes',attested_until=now()-interval '1 second' where provider='supabase';
set local role zertainity_auth_admission;
do $$begin
  if zertainity_auth_pilot.reserve_auth_admission('firebase','student-signup') or zertainity_auth_pilot.reserve_auth_admission('workos','institution')
    or zertainity_auth_pilot.reserve_auth_admission('supabase','linked-recovery') then raise exception 'stale/over-budget provider admitted'; end if;
end$$;
reset role;
-- Daily budget independently rejects even with available minute headroom.
update zertainity_auth_pilot.admission_health set quota_bps=100 where provider='firebase';
insert into zertainity_auth_pilot.admission_counts values('firebase','day',date_trunc('day',now() at time zone 'UTC') at time zone 'UTC',40);
set local role zertainity_auth_admission;
do $$begin
  if zertainity_auth_pilot.reserve_auth_admission('firebase','student-signup') then raise exception 'daily cap exceeded'; end if;
end$$;
rollback;
