-- Isolated staging only. No provider credentials, account identities, public API or LOGIN roles.
begin;
create role zertainity_auth_probe nologin;
create role zertainity_auth_admission nologin;
create role zertainity_auth_monitor nologin;
grant usage on schema zertainity_auth_pilot to zertainity_auth_probe,zertainity_auth_admission,zertainity_auth_monitor;

create table zertainity_auth_pilot.admission_policy (
  provider text primary key check(provider in ('supabase','firebase','workos')),
  enabled boolean not null default false,
  attested_at timestamptz,
  attested_until timestamptz,
  check((not enabled and attested_at is null and attested_until is null)
    or (enabled and attested_at is not null and attested_until is not null
      and attested_until>attested_at and attested_until<=attested_at+interval '1 hour'))
);
insert into zertainity_auth_pilot.admission_policy(provider) values ('supabase'),('firebase'),('workos');
create table zertainity_auth_pilot.admission_health (
  provider text primary key references zertainity_auth_pilot.admission_policy(provider),
  state text not null check(state in ('healthy','degraded','down','quota-exhausted')),
  observed_at timestamptz not null,
  quota_at timestamptz not null,
  latency_ms integer not null check(latency_ms between 0 and 60000),
  quota_bps integer not null check(quota_bps between 0 and 10000)
);
create table zertainity_auth_pilot.admission_lock (id integer primary key check(id=1));
insert into zertainity_auth_pilot.admission_lock values(1);
create table zertainity_auth_pilot.admission_counts (
  scope text not null check(scope in ('global','supabase','firebase','workos')),
  period text not null check(period in ('minute','day')),
  bucket timestamptz not null,
  used integer not null check(used between 1 and 100),
  primary key(scope,period,bucket)
);
alter table zertainity_auth_pilot.admission_policy enable row level security;
alter table zertainity_auth_pilot.admission_health enable row level security;
alter table zertainity_auth_pilot.admission_lock enable row level security;
alter table zertainity_auth_pilot.admission_counts enable row level security;
revoke all on table zertainity_auth_pilot.admission_policy,zertainity_auth_pilot.admission_health,
 zertainity_auth_pilot.admission_lock,zertainity_auth_pilot.admission_counts from public,anon,authenticated,service_role,zertainity_auth_gateway,
 zertainity_auth_probe,zertainity_auth_admission,zertainity_auth_monitor;

-- Only a trusted, server-derived probe can publish these bounded anonymous values.
-- Quota is maximum measured applicable usage ratio (basis points), not local MAU.
-- Do not publish a fresh timestamp for stale provider measurements.
create function zertainity_auth_pilot.publish_admission_health(p_provider text,p_state text,p_observed timestamptz,p_quota_at timestamptz,p_latency integer,p_quota integer)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='1s' as $$
declare v_now timestamptz:=statement_timestamp();
begin
  if p_provider is null or p_provider not in ('supabase','firebase','workos') or p_state is null or p_state not in ('healthy','degraded','down','quota-exhausted')
    or p_observed is null or p_quota_at is null or p_observed>v_now or p_quota_at>v_now
    or p_observed<v_now-interval '60 seconds' or p_quota_at<v_now-interval '60 seconds'
    or p_latency is null or p_latency not between 0 and 60000 or p_quota is null or p_quota not between 0 and 10000 then return false; end if;
  insert into zertainity_auth_pilot.admission_health(provider,state,observed_at,quota_at,latency_ms,quota_bps)
    values(p_provider,p_state,p_observed,p_quota_at,p_latency,p_quota)
    on conflict(provider) do update set state=excluded.state,observed_at=excluded.observed_at,quota_at=excluded.quota_at,
      latency_ms=excluded.latency_ms,quota_bps=excluded.quota_bps
    where excluded.observed_at>admission_health.observed_at and excluded.quota_at>=admission_health.quota_at
      and (excluded.quota_at>admission_health.quota_at or excluded.quota_bps=admission_health.quota_bps);
  return found;
exception when lock_not_available then return false;
end; $$;

-- Fixed small gateway-attempt caps. These are NOT provider quotas, not MAUs,
-- not a production capacity estimate. Native existing sign-ins are unaffected.
create function zertainity_auth_pilot.reserve_auth_admission(p_provider text,p_operation text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='1s' as $$
declare
  v_now timestamptz;
  v_minute timestamptz;
  v_day timestamptz;
  v_policy zertainity_auth_pilot.admission_policy%rowtype;
  v_health zertainity_auth_pilot.admission_health%rowtype;
begin
  if p_provider is null or p_provider not in ('supabase','firebase','workos')
    or p_operation is null or p_operation not in ('student-signup','institution','linked-recovery')
    or (p_operation='student-signup' and p_provider<>'firebase')
    or (p_operation='institution' and p_provider<>'workos') then return false; end if;
  -- One fixed global lock prevents concurrent reservations from overspending.
  perform id from zertainity_auth_pilot.admission_lock where id=1 for update;
  if not found then return false; end if;
  select * into v_policy from zertainity_auth_pilot.admission_policy where provider=p_provider for share;
  if not found then return false; end if;
  select * into v_health from zertainity_auth_pilot.admission_health where provider=p_provider for share;
  if not found then return false; end if;
  v_now:=clock_timestamp();
  if not v_policy.enabled or v_policy.attested_at>v_now or v_policy.attested_until<=v_now
    or v_health.observed_at>v_now or v_health.quota_at>v_now or v_health.observed_at<v_now-interval '60 seconds'
    or v_health.quota_at<v_now-interval '60 seconds' or v_health.state not in ('healthy','degraded') or v_health.quota_bps>=9000 then return false; end if;
  v_minute:=date_trunc('minute',v_now);
  v_day:=date_trunc('day',v_now at time zone 'UTC') at time zone 'UTC';
  if exists(select 1 from zertainity_auth_pilot.admission_counts c where
    (c.scope='global' and c.period='minute' and c.bucket=v_minute and c.used>=20)
    or (c.scope='global' and c.period='day' and c.bucket=v_day and c.used>=100)
    or (c.scope=p_provider and c.period='minute' and c.bucket=v_minute and c.used>=8)
    or (c.scope=p_provider and c.period='day' and c.bucket=v_day and c.used>=40)) then return false; end if;
  delete from zertainity_auth_pilot.admission_counts where (period='minute' and bucket<v_minute-interval '2 minutes')
    or (period='day' and bucket<v_day-interval '1 day');
  insert into zertainity_auth_pilot.admission_counts(scope,period,bucket,used) values
    ('global','minute',v_minute,1),('global','day',v_day,1),(p_provider,'minute',v_minute,1),(p_provider,'day',v_day,1)
  on conflict(scope,period,bucket) do update set used=admission_counts.used+1;
  return true;
exception when lock_not_available then return false;
end; $$;

-- Read-only aggregate monitoring. No emails, tokens, IPs, or user identifiers.
create function zertainity_auth_pilot.auth_admission_snapshot()
returns table(provider text,enabled boolean,state text,observed_at_ms bigint,quota_at_ms bigint,latency_ms integer,quota_bps integer,
 used_minute integer,used_day integer,global_minute integer,global_day integer)
language sql stable security definer set search_path='' as $$
  select p.provider,(p.enabled and p.attested_at<=statement_timestamp() and p.attested_until>statement_timestamp()),
    coalesce(h.state,'unknown'),floor(extract(epoch from h.observed_at)*1000)::bigint,floor(extract(epoch from h.quota_at)*1000)::bigint,
    h.latency_ms,h.quota_bps,
    coalesce((select c.used from zertainity_auth_pilot.admission_counts c where c.scope=p.provider and c.period='minute' and c.bucket=date_trunc('minute',statement_timestamp())),0),
    coalesce((select c.used from zertainity_auth_pilot.admission_counts c where c.scope=p.provider and c.period='day' and c.bucket=date_trunc('day',statement_timestamp() at time zone 'UTC') at time zone 'UTC'),0),
    coalesce((select c.used from zertainity_auth_pilot.admission_counts c where c.scope='global' and c.period='minute' and c.bucket=date_trunc('minute',statement_timestamp())),0),
    coalesce((select c.used from zertainity_auth_pilot.admission_counts c where c.scope='global' and c.period='day' and c.bucket=date_trunc('day',statement_timestamp() at time zone 'UTC') at time zone 'UTC'),0)
  from zertainity_auth_pilot.admission_policy p left join zertainity_auth_pilot.admission_health h on h.provider=p.provider order by p.provider;
$$;
revoke all on function zertainity_auth_pilot.publish_admission_health(text,text,timestamptz,timestamptz,integer,integer),
 zertainity_auth_pilot.reserve_auth_admission(text,text),zertainity_auth_pilot.auth_admission_snapshot()
 from public,anon,authenticated,service_role,zertainity_auth_gateway,zertainity_auth_probe,zertainity_auth_admission,zertainity_auth_monitor;
grant execute on function zertainity_auth_pilot.publish_admission_health(text,text,timestamptz,timestamptz,integer,integer) to zertainity_auth_probe;
grant execute on function zertainity_auth_pilot.reserve_auth_admission(text,text) to zertainity_auth_admission;
grant execute on function zertainity_auth_pilot.auth_admission_snapshot() to zertainity_auth_admission,zertainity_auth_monitor;
commit;
