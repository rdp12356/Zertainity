import {Client} from "pg";

// Hyperdrive supplies ephemeral connection strings. Verify the actual database
// role on each new connection before allowing a query through the adapter.
const check = "SELECT current_user AS active_role, session_user AS login_role, current_database() AS db, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolinherit, rolreplication, EXISTS (SELECT FROM pg_auth_members WHERE member=pg_roles.oid) AS membership FROM pg_roles WHERE rolname=current_user";
export function stagingConnections(gateway, settings, Driver=Client){
  if(!gateway?.connectionString || !settings?.connectionString ||
    gateway.connectionString===settings.connectionString) throw Error("Distinct staging bindings required");
  function factory(binding,role){
    return ()=>{
      const client=new Driver({connectionString:binding.connectionString,connectionTimeoutMillis:4000,query_timeout:5000});
      let ready=false;
      return {
        async connect(){
          ready=false;
          await client.connect();
          const {rows}=await client.query(check);
          const r=rows[0];
          if(rows.length!==1||r.active_role!==role||r.login_role!==role||r.db!=="postgres"||
            [r.rolsuper,r.rolbypassrls,r.rolcreaterole,r.rolcreatedb,r.rolinherit,r.rolreplication,r.membership].some(x=>x!==false))
            throw Error("Unexpected staging database identity");
          ready=true;
        },
        async query(sql,args=[]){
          if(!ready)throw Error("Database unavailable");
          return client.query(sql,args);
        },
        async end(){ready=false;await client.end();}
      };
    };
  }
  return {connectGateway:factory(gateway,"zertainity_auth_gateway"),connectSettings:factory(settings,"zertainity_auth_settings")};
}
