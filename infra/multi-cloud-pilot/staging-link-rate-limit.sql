-- ISOLATED STAGING ONLY: ukkqhhwsshbathamszbi. No production grants or login.
-- Strict, shared per-minute link admission across both external providers.
-- Edge-local throttles must run first; this is NOT a public DoS shield.
begin;
create table zertainity_auth_pilot.link_rate_windows (
  scope text not null check(scope in ('link-start','link-complete')),
  bucket timestamptz not null,
  key_hash text not null check(key_hash='global' or key_hash ~ '^[a-f0-9]{64}$'),
  used integer not null check(used between 0 and 60),
  primary key(scope,bucket,key_hash)
);
alter table zertainity_auth_pilot.link_rate_windows enable row level security;
revoke all on table zertainity_auth_pilot.link_rate_windows from public,anon,authenticated,service_role,zertainity_auth_gateway;
create function zertainity_auth_pilot.gateway_rate_limit(p_scope text,p_network text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='1s'
as $$
declare
  v_bucket timestamptz := date_trunc('minute',statement_timestamp());
  v_global integer;
  v_network integer;
  v_global_max integer;
  v_network_max integer;
begin
  if p_scope is null or p_scope not in ('link-start','link-complete') or p_network is null or p_network !~ '^[a-f0-9]{64}$' then return false; end if;
  -- Low staging budgets, not production capacity estimates. Both providers share
  -- the same windows. New key cardinality is bounded by successful admission.
  v_global_max := case p_scope when 'link-start' then 30 else 60 end;
  v_network_max := case p_scope when 'link-start' then 6 else 10 end;
  insert into zertainity_auth_pilot.link_rate_windows(scope,bucket,key_hash,used)
    values(p_scope,v_bucket,'global',0) on conflict do nothing;
  select used into v_global from zertainity_auth_pilot.link_rate_windows
    where scope=p_scope and bucket=v_bucket and key_hash='global' for update;
  if not found or v_global>=v_global_max then return false; end if;
  -- Retain the current and two preceding buckets only on active scopes. A
  -- dormant scope retains bounded HMAC-only counters until next use/operator cleanup.
  delete from zertainity_auth_pilot.link_rate_windows where scope=p_scope and bucket<v_bucket-interval '2 minutes';
  select used into v_network from zertainity_auth_pilot.link_rate_windows
    where scope=p_scope and bucket=v_bucket and key_hash=p_network;
  if coalesce(v_network,0)>=v_network_max then return false; end if;
  insert into zertainity_auth_pilot.link_rate_windows(scope,bucket,key_hash,used)
    values(p_scope,v_bucket,p_network,1)
    on conflict(scope,bucket,key_hash) do update set used=link_rate_windows.used+1;
  update zertainity_auth_pilot.link_rate_windows set used=used+1
    where scope=p_scope and bucket=v_bucket and key_hash='global';
  return true;
exception when lock_not_available then return false;
end;
$$;
revoke all on function zertainity_auth_pilot.gateway_rate_limit(text,text) from public,anon,authenticated,service_role;
grant execute on function zertainity_auth_pilot.gateway_rate_limit(text,text) to zertainity_auth_gateway;
commit;
