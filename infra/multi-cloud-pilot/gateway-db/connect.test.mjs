import {test} from "node:test";
import assert from "node:assert/strict";
import {stagingConnections} from "./connect.mjs";
const g={connectionString:"fixture-gateway"},s={connectionString:"fixture-settings"};
function driver(patch={}){
 return class{
 constructor(opts){this.role=opts.connectionString===g.connectionString?"zertainity_auth_gateway":"zertainity_auth_settings";}
 async connect(){}
 async query(sql,args){return sql.startsWith("SELECT current_user")?{rows:[{active_role:this.role,login_role:this.role,db:"postgres",rolsuper:false,rolbypassrls:false,rolcreaterole:false,rolinherit:false,rolreplication:false,membership:false,rolcreatedb:false,...patch}]}:{rows:args};}
 async end(){}
 };
}
test("separate role connections with parameter forwarding and teardown",async()=>{
 for(const factory of Object.values(stagingConnections(g,s,driver()))){
  const c=factory();await assert.rejects(c.query("select 1"));await c.connect();
  assert.deepEqual((await c.query("select $1",["fixture"])).rows,["fixture"]);
  await c.end();await assert.rejects(c.query("select 1"));
 }
});
test("missing or shared bindings rejected",()=>{
 for(const pair of [[g,g],[null,s],[g,{}]])assert.throws(()=>stagingConnections(...pair));
});
test("privileged, switched and unknown roles cannot query",async()=>{
 for(const patch of [{rolinherit:true},{rolreplication:true},{membership:true},{rolsuper:true},{rolbypassrls:true},{rolcreatedb:true},{rolcreaterole:true},{active_role:"postgres"},{login_role:"other"},{db:"other"}]){
  const c=stagingConnections(g,s,driver(patch)).connectGateway();
  await assert.rejects(c.connect());await assert.rejects(c.query("select 1"));await c.end();
 }
});
