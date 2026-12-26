-- Run as postgres in the isolated staging database, with no synthetic data.
do $test$
declare
  r text;
  g constant text := 'zertainity_workos_gateway';
begin
  if exists (select 1 from pg_roles where rolname=g and
    (rolcanlogin or rolinherit or rolbypassrls or rolcreaterole or rolcreatedb or rolsuper or rolreplication)) then
    raise exception 'Unsafe gateway role';
  end if;
  if not has_function_privilege(g,'zertainity_identity.gateway_link(text,uuid)','EXECUTE')
     or has_function_privilege(g,'zertainity_identity.link_approved_account(text,text,uuid)','EXECUTE')
     or has_table_privilege(g,'zertainity_identity.identity_links','SELECT')
     or has_table_privilege(g,'zertainity_identity.identity_links','INSERT')
     or has_table_privilege(g,'zertainity_identity.approved_accounts','SELECT')
     or has_schema_privilege(g,'zertainity_identity','CREATE')
     or has_schema_privilege(g,'auth','USAGE')
     or has_schema_privilege(g,'storage','USAGE') then
    raise exception 'Gateway has incorrect grants';
  end if;
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(r,'zertainity_identity.gateway_link(text,uuid)','EXECUTE') then
      raise exception 'Unsafe API role: %',r;
    end if;
  end loop;
  if not exists (select 1 from pg_proc p join pg_roles r on r.oid=p.proowner
      where p.oid='zertainity_identity.gateway_link(text,uuid)'::regprocedure
      and r.rolname='zertainity_workos_bridge' and p.prosecdef) then
    raise exception 'Unsafe gateway function owner';
  end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','auth','storage') and c.relkind in ('r','v','m','p')
      and (has_table_privilege(g,c.oid,'SELECT') or has_table_privilege(g,c.oid,'INSERT')
        or has_table_privilege(g,c.oid,'UPDATE') or has_table_privilege(g,c.oid,'DELETE'))) then
    raise exception 'Gateway can access unrelated data';
  end if;
  begin
    execute 'grant zertainity_workos_gateway to postgres with set true';
    execute 'set local role zertainity_workos_gateway';
    if zertainity_identity.gateway_link('user_syntheticdenied','00000000-0000-4000-8000-000000000301') then
      raise exception 'Unapproved identity accepted';
    end if;
    raise exception using errcode='ZT003', message='Rollback successful gateway test';
  exception when sqlstate 'ZT003' then null;
  end;
end;
$test$;
