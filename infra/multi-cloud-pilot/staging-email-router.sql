-- Non-production pilot only. Never apply via automatic migration.
-- Requires staging-newsletter-campaign.sql. All recipients are .invalid fixtures.
begin;
create schema zertainity_email_pilot;
revoke all on schema zertainity_email_pilot from public,anon,authenticated,service_role;
create role zertainity_email_dispatch nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
create role zertainity_email_monitor nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
create role zertainity_email_receipts nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema zertainity_email_pilot to zertainity_email_dispatch,zertainity_email_monitor,zertainity_email_receipts;
create table zertainity_email_pilot.providers(
 id text primary key, max_hour integer not null check(max_hour>0), max_day integer not null check(max_day>0), max_month integer not null check(max_month>0),
 newsletter boolean not null, newsletter_only boolean not null default false check(not newsletter_only or newsletter),
 max_contacts integer check(max_contacts>0), quota_contacts integer check(quota_contacts>0 and quota_contacts<=max_contacts),
 check((max_contacts is null)=(quota_contacts is null)),
 enabled boolean not null default false,
 quota_hour integer not null check(quota_hour between 1 and max_hour),
 quota_day integer not null check(quota_day between 1 and max_day),
 quota_month integer not null check(quota_month between 1 and max_month),
 -- Explicit operator attestation: verified free hard-stop, exclusive account,
 -- no other sending traffic or automatic billing, verified sender & no tracking.
 attested_at timestamptz, attested_until timestamptz, hold_until timestamptz,
 check(not enabled or (attested_at is not null and attested_until is not null
  and attested_until>attested_at and attested_until<=attested_at+interval '24 hours'))
);
insert into zertainity_email_pilot.providers(id,max_hour,max_day,max_month,newsletter,quota_hour,quota_day,quota_month)
values ('sendpulse',50,400,12000,false,50,400,12000),('brevo',300,300,9000,false,300,300,9000),
 ('mailjet',200,200,6000,false,200,200,6000),('mailtrap',150,150,4000,true,150,150,4000),
 ('resend',100,100,3000,false,100,100,3000),('mailgun',100,100,3000,false,100,100,3000),
 ('smtp2go',25,200,1000,false,25,200,1000),('plunk',100,100,1000,false,100,100,1000),
 ('mailersend',100,100,500,false,100,100,500),('postmark',100,100,100,true,100,100,100),
 ('elasticemail',100,100,3000,true,100,100,3000),('loops',100,200,4000,false,100,200,4000),('onesignal',100,400,10000,true,100,400,10000);
update zertainity_email_pilot.providers set max_contacts=1000,quota_contacts=1000 where id in ('mailjet','elasticemail','loops');
update zertainity_email_pilot.providers set newsletter_only=true where id='onesignal';
create table zertainity_email_pilot.jobs(
 id uuid primary key, email text not null check(email ~ '^[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid$'),
 kind text not null check(kind in ('transactional','newsletter')), generation uuid,
 content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),
 state text not null default 'pending' check(state in ('pending','attempting','accepted','uncertain')),
 created_at timestamptz not null default statement_timestamp(), expires_at timestamptz not null,
 check(expires_at>created_at and expires_at<=created_at+interval '15 minutes'),
 check((kind='newsletter')=(generation is not null))
);
create table zertainity_email_pilot.attempts(
 job_id uuid not null references zertainity_email_pilot.jobs(id),
 provider text not null references zertainity_email_pilot.providers(id),
 lease uuid unique not null,
 reserved_at timestamptz not null default clock_timestamp(),
 status text not null default 'reserved' check(status in ('reserved','accepted','rejected','unknown')),
 receipt_hash text check(receipt_hash ~ '^[a-f0-9]{64}$'),
 primary key(job_id,provider), unique(provider,receipt_hash),
 check((status='accepted')=(receipt_hash is not null))
);
create index email_quota_window on zertainity_email_pilot.attempts(provider,reserved_at);
create table zertainity_email_pilot.suppressions(
 email text primary key check(email ~ '^[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid$'),
 reason text not null check(reason in ('hard-bounce','complaint')),
 created_at timestamptz not null default clock_timestamp()
);
alter table zertainity_email_pilot.providers enable row level security;
alter table zertainity_email_pilot.jobs enable row level security;
alter table zertainity_email_pilot.attempts enable row level security;
alter table zertainity_email_pilot.suppressions enable row level security;
revoke all on all tables in schema zertainity_email_pilot from public,anon,authenticated,service_role,zertainity_email_dispatch,zertainity_email_monitor,zertainity_email_receipts;
-- Single short transaction lock prevents competing sender reservations and
-- receipt suppression races across processes. No network calls inside the lock.
create function zertainity_email_pilot.reserve(p_job uuid,p_hash text,p_provider text,p_lease uuid)
returns text language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$declare j zertainity_email_pilot.jobs%rowtype; p zertainity_email_pilot.providers%rowtype;
 t timestamptz; h bigint; d bigint; m bigint; nh bigint; nd bigint; nm bigint;
begin
 if p_job is null or p_hash is null or p_lease is null then return 'denied'; end if;
 perform pg_advisory_xact_lock(21974174);
 t:=clock_timestamp();
 select * into j from zertainity_email_pilot.jobs where id=p_job and content_hash=p_hash and state='pending' and expires_at>t for update;
 if not found or exists(select 1 from zertainity_email_pilot.suppressions where email=j.email) then return 'denied'; end if;
 if j.kind='newsletter' then
  perform 1 from zertainity_newsletter_pilot.consents where email=j.email and generation=j.generation and state='confirmed' for share;
  if not found or exists(select 1 from zertainity_email_pilot.jobs where kind='transactional' and state='pending' and expires_at>t) then return 'denied'; end if;
 end if;
 select * into p from zertainity_email_pilot.providers where id=p_provider and enabled
   and attested_at<=t and attested_until>t and (hold_until is null or hold_until<=t) for update;
 if not found or (j.kind='newsletter' and not p.newsletter) or (j.kind='transactional' and p.newsletter_only)
   or exists(select 1 from zertainity_email_pilot.attempts where job_id=j.id and provider=p_provider)
   then return 'unavailable'; end if;
 -- Conservatively count unique recipients ever attempted, including failures.
 -- No deletion or reset to recover capacity; a trusted operator must reconcile
 -- vendor audience occupancy before activation. Repeated recipients still spend send quota.
 if p.quota_contacts is not null
  and not exists(select 1 from zertainity_email_pilot.attempts a join zertainity_email_pilot.jobs x on x.id=a.job_id where a.provider=p_provider and x.email=j.email)
  and (select count(distinct x.email) from zertainity_email_pilot.attempts a join zertainity_email_pilot.jobs x on x.id=a.job_id where a.provider=p_provider)>=p.quota_contacts
  then return 'unavailable'; end if;
 -- Rolling windows (31 days for monthly caps) are conservative vs calendar resets.
 -- Every attempt counts, even explicit rejects and unknown outcomes.
 select count(*) filter(where a.reserved_at>t-interval '1 hour'),
  count(*) filter(where a.reserved_at>t-interval '24 hours'),count(*),
  count(*) filter(where x.kind='newsletter' and a.reserved_at>t-interval '1 hour'),
  count(*) filter(where x.kind='newsletter' and a.reserved_at>t-interval '24 hours'),
  count(*) filter(where x.kind='newsletter')
 into h,d,m,nh,nd,nm from zertainity_email_pilot.attempts a join zertainity_email_pilot.jobs x on x.id=a.job_id
 where a.provider=p_provider and a.reserved_at>t-interval '31 days';
 if h>=p.quota_hour or d>=p.quota_day or m>=p.quota_month
  or (j.kind='newsletter' and (nh>=floor(p.quota_hour*0.8) or nd>=floor(p.quota_day*0.8) or nm>=floor(p.quota_month*0.8)))
  then return 'unavailable'; end if;
 insert into zertainity_email_pilot.attempts(job_id,provider,lease) values(j.id,p_provider,p_lease);
 update zertainity_email_pilot.jobs set state='attempting' where id=j.id;
 return 'reserved';
exception when lock_not_available or unique_violation then return 'denied';
end$$;
create function zertainity_email_pilot.finish(p_job uuid,p_provider text,p_lease uuid,p_status text,p_receipt text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$begin
 if p_status is null or p_status not in ('accepted','rejected','unknown')
  or (p_status='accepted') is distinct from (p_receipt is not null)
  or (p_receipt is not null and p_receipt !~ '^[a-f0-9]{64}$') then return false; end if;
 perform pg_advisory_xact_lock(21974174);
 perform 1 from zertainity_email_pilot.jobs where id=p_job and state='attempting' for update;
 if not found then return false; end if;
 update zertainity_email_pilot.attempts set status=p_status,receipt_hash=p_receipt
 where job_id=p_job and provider=p_provider and lease=p_lease and status='reserved';
 if not found then return false; end if;
 update zertainity_email_pilot.jobs set state=case p_status when 'accepted' then 'accepted' when 'rejected' then 'pending' else 'uncertain' end where id=p_job;
 if p_status='rejected' then update zertainity_email_pilot.providers set hold_until=greatest(hold_until,clock_timestamp()+interval '15 minutes') where id=p_provider;
 elsif p_status='unknown' then update zertainity_email_pilot.providers set enabled=false where id=p_provider;
 end if;
 return true;
exception when lock_not_available or unique_violation then return false;
end$$;
-- Only trusted, separately scoped receipt reconciler may call this. Provider
-- webhook signature verification still required before any live integration.
create function zertainity_email_pilot.suppress(p_provider text,p_receipt text,p_reason text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s'
as $$declare target text; begin
 if p_reason is null or p_reason not in ('hard-bounce','complaint') or p_receipt is null or p_receipt !~ '^[a-f0-9]{64}$' then return false; end if;
 perform pg_advisory_xact_lock(21974174);
 select j.email into target from zertainity_email_pilot.attempts a join zertainity_email_pilot.jobs j on j.id=a.job_id
 where a.provider=p_provider and a.receipt_hash=p_receipt and a.status='accepted';
 if not found then return false; end if;
 insert into zertainity_email_pilot.suppressions(email,reason) values(target,p_reason) on conflict(email) do nothing;
 return true;
exception when lock_not_available then return false;
end$$;
create function zertainity_email_pilot.monitor()
returns table(provider text,available boolean,hour_used bigint,day_used bigint,month_used bigint,hour_cap integer,day_cap integer,month_cap integer,accepted bigint,rejected bigint,uncertain bigint,contact_cap integer,contacts_used bigint)
language sql security definer set search_path=''
as $$select p.id,p.enabled and coalesce(p.attested_until>statement_timestamp() and p.attested_at<=statement_timestamp(),false)
 and coalesce(p.hold_until<=statement_timestamp(),true)
 and count(a.lease) filter(where a.reserved_at>statement_timestamp()-interval '1 hour')<p.quota_hour
 and count(a.lease) filter(where a.reserved_at>statement_timestamp()-interval '24 hours')<p.quota_day
 and count(a.lease)<p.quota_month,
 count(a.lease) filter(where a.reserved_at>statement_timestamp()-interval '1 hour'),
 count(a.lease) filter(where a.reserved_at>statement_timestamp()-interval '24 hours'),count(a.lease),
 p.quota_hour,p.quota_day,p.quota_month,
 count(a.lease) filter(where a.status='accepted'),count(a.lease) filter(where a.status='rejected'),
 count(a.lease) filter(where a.status in ('reserved','unknown')),
 p.quota_contacts,(select count(distinct x.email) from zertainity_email_pilot.attempts z join zertainity_email_pilot.jobs x on x.id=z.job_id where z.provider=p.id)
 from zertainity_email_pilot.providers p left join zertainity_email_pilot.attempts a on a.provider=p.id and a.reserved_at>statement_timestamp()-interval '31 days'
 group by p.id order by p.id$$;
revoke all on all functions in schema zertainity_email_pilot from public,anon,authenticated,service_role,zertainity_email_dispatch,zertainity_email_monitor,zertainity_email_receipts;
grant execute on function zertainity_email_pilot.reserve(uuid,text,text,uuid),zertainity_email_pilot.finish(uuid,text,uuid,text,text) to zertainity_email_dispatch;
grant execute on function zertainity_email_pilot.monitor() to zertainity_email_monitor;
grant execute on function zertainity_email_pilot.suppress(text,text,text) to zertainity_email_receipts;
commit;
