import {test} from "node:test";
import assert from "node:assert/strict";
import {provision} from "./provision.mjs";
function fixture(fail=false){
  const sql=[],posts=[],deleted=[];
  const db={async query(q,args){
    sql.push(q);
    return {rows:args?.[0].map(rolname=>({rolname}))};
  }};
  async function api(method,path,body){
    if(method==="GET")return [];
    if(method==="DELETE")return deleted.push(path);
    posts.push(body);
    if(fail&&posts.length===2)throw Error();
    return {...body,id:String(posts.length).repeat(32)};
  }
  return {db,api,sql,posts,deleted};
}
test("preflight is read only and conflicts block writes",async()=>{
  const {db,api,sql,posts}=fixture();
  await provision(db,api);
  await assert.rejects(provision(db,async()=>[{name:"zertainity-auth-settings-staging"}],true));
  assert.equal(sql.length,1);assert.equal(posts.length,0);
});
test("separate credentials and no plaintext in SQL",async()=>{
  const {db,api,sql,posts}=fixture();
  assert.equal((await provision(db,api,true)).length,2);
  assert.equal(new Set(posts.map(p=>p.origin.password)).size,2);
  for(const p of posts)assert.ok(!sql.join("").includes(p.origin.password));
});
test("second failure disables both roles and removes first config",async()=>{
  const {db,api,sql,deleted}=fixture(true);
  await assert.rejects(provision(db,api,true));
  assert.equal(sql.filter(x=>x.includes("NOLOGIN")).length,2);
  assert.deepEqual(deleted,["/"+"1".repeat(32)]);
});
