-- Fixture-only regression; no credentials, permanent rows or runtime roles.
begin;
set local role postgres;
do $$begin
  if exists(select 1 from zertainity_auth_pilot.link_rate_windows) then raise exception 'Expected empty staging rate fixture table'; end if;
  if has_function_privilege('anon','zertainity_auth_pilot.gateway_rate_limit(text,text)','EXECUTE')
    or has_function_privilege('authenticated','zertainity_auth_pilot.gateway_rate_limit(text,text)','EXECUTE')
    or has_function_privilege('service_role','zertainity_auth_pilot.gateway_rate_limit(text,text)','EXECUTE')
    or has_table_privilege('zertainity_auth_gateway','zertainity_auth_pilot.link_rate_windows','SELECT')
    or has_table_privilege('zertainity_auth_gateway','zertainity_auth_pilot.link_rate_windows','INSERT')
    or not has_function_privilege('zertainity_auth_gateway','zertainity_auth_pilot.gateway_rate_limit(text,text)','EXECUTE')
    then raise exception 'Rate limiter permissions not least privilege'; end if;
end$$;
grant zertainity_auth_gateway to postgres with set true;
-- Seed an expired HMAC-only fixture; the first current call prunes it.
insert into zertainity_auth_pilot.link_rate_windows values('link-start',date_trunc('minute',clock_timestamp())-interval '10 minutes',repeat('d',64),1);
set local role zertainity_auth_gateway;
do $$declare i integer; begin
  if zertainity_auth_pilot.gateway_rate_limit('unknown',repeat('a',64)) or zertainity_auth_pilot.gateway_rate_limit('link-start','global') or zertainity_auth_pilot.gateway_rate_limit('link-start',null) then raise exception 'Malformed input admitted'; end if;
  for i in 1..6 loop if not zertainity_auth_pilot.gateway_rate_limit('link-start',repeat('a',64)) then raise exception 'Legitimate start refused'; end if; end loop;
  if zertainity_auth_pilot.gateway_rate_limit('link-start',repeat('a',64)) then raise exception 'Network start cap exceeded'; end if;
  for i in 1..24 loop if not zertainity_auth_pilot.gateway_rate_limit('link-start',lpad(to_hex(i),64,'0')) then raise exception 'Legitimate distinct network refused'; end if; end loop;
  if zertainity_auth_pilot.gateway_rate_limit('link-start',repeat('b',64)) then raise exception 'Global start cap exceeded'; end if;
  for i in 1..10 loop if not zertainity_auth_pilot.gateway_rate_limit('link-complete',repeat('a',64)) then raise exception 'Legitimate complete refused'; end if; end loop;
  if zertainity_auth_pilot.gateway_rate_limit('link-complete',repeat('a',64)) then raise exception 'Network complete cap exceeded'; end if;
end$$;
reset role;
do $$begin
  if exists(select 1 from zertainity_auth_pilot.link_rate_windows where key_hash=repeat('d',64)) or (select count(*) from zertainity_auth_pilot.link_rate_windows where scope='link-start')<>26 or (select count(*) from zertainity_auth_pilot.link_rate_windows where scope='link-complete')<>2 then raise exception 'Counter pruning/cardinality incorrect'; end if;
end$$;
rollback;
