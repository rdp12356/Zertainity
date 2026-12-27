import test from 'node:test';
import assert from 'node:assert/strict';
import {runFirebaseSmoke} from './firebase-smoke.mjs';
function fixture(failure=''){
  let record=null,tokenN=0,claim=false,deleted=false,revoked=false;const tokens=new Map(),events=[];
  const auth={app:{options:{projectId:'zertainity-staging'}},
    async createUser(u){record={...u};events.push('create');if(failure==='ambiguous-create')throw Error('network')},
    async verifyIdToken(t){let v=tokens.get(t);return {uid:record.uid,aud:'zertainity-staging',iss:'https://securetoken.google.com/zertainity-staging',email_verified:true,...v}},
    async setCustomUserClaims(uid,c){assert.equal(uid,record.uid);assert.deepEqual(c,{role:'authenticated'});claim=true;events.push('claim');},
    async getUser(uid){if(!record||record.uid!==uid)throw Object.assign(Error('missing'),{code:'auth/user-not-found'});return {...record}},
    async revokeRefreshTokens(uid){assert.equal(record.uid,uid);revoked=true;events.push('revoke')},
    async deleteUser(uid){assert.equal(record.uid,uid);deleted=true;record=null;events.push('delete')}
  };
  const fetcher=async(url,options)=>{
    const b=JSON.parse(options.body);
    if(url.includes('identitytoolkit.googleapis.com')){
      if(url.includes('accounts:signInWithPassword')){
        if(b.email!==record.email||b.password!==record.password)return Response.json({error:{message:'INVALID_LOGIN_CREDENTIALS'}},{status:400});
        const idToken='token-'+(++tokenN);tokens.set(idToken,claim?{role:'authenticated'}:{});return Response.json({localId:record.uid,idToken});
      }
      if(url.includes('accounts:update')){
        assert.ok(tokens.has(b.idToken));events.push('password-client');record.password=b.password;return Response.json({localId:record.uid});
      }
    }
    assert.equal(url,'https://ukkqhhwsshbathamszbi.supabase.co/rest/v1/rpc/zertainity_staging_auth_status');
    const t=options.headers.authorization?.slice(7);
    if(!tokens.get(t)?.role)return Response.json({code:'42501'},{status:403});
    if(failure==='rpc')return Response.json({error:'unavailable'},{status:500});
    return Response.json({provider:'firebase',linked:false,canonical_id:null});
  };
  return {config:{auth,webKey:'AIza'+'a'.repeat(35),publishableKey:'sb_publishable_'+'a'.repeat(32),confirm:'zertainity-staging',fetcher},status:()=>({deleted,revoked,events,record})};
}
test('explicit staging pin rejects production or incorrect key without creating users',async()=>{
  const f=fixture();await assert.rejects(runFirebaseSmoke({...f.config,confirm:'production'}));assert.equal(f.status().record,null);
});
test('synthetic role claim, client password change and exact cleanup',async()=>{
  const f=fixture();const result=await runFirebaseSmoke(f.config);
  assert.equal(result.passed,true);assert.deepEqual(f.status().events,['create','claim','password-client','revoke','delete']);
  assert.ok(!JSON.stringify(result).includes('token-'));assert.equal(f.status().deleted,true);
});
test('a provider RPC failure cannot be reported as success; cleanup still occurs',async()=>{
  const f=fixture('rpc');const result=await runFirebaseSmoke(f.config);assert.equal(result.passed,false);assert.equal(result.flags.signedJwtAccepted,false);assert.equal(result.flags.cleanupVerified,true);
});
test('ambiguous creation is cleaned up only by exact generated UID and email',async()=>{
  const f=fixture('ambiguous-create');const result=await runFirebaseSmoke(f.config);assert.equal(result.passed,false);assert.equal(result.flags.created,false);assert.equal(result.flags.cleanupVerified,true);assert.equal(f.status().deleted,true);
});
