import test from 'node:test';
import assert from 'node:assert/strict';
import {actionCode,runFirebaseRecoverySmoke} from './firebase-recovery-smoke.mjs';

const key='AIza'+'a'.repeat(35),project='zertainity-staging';
const verifyCode='verify-'+'a'.repeat(30),resetCode='reset-'+'b'.repeat(30);
const link=(mode,code)=>'https://'+project+'.firebaseapp.com/__/auth/action?mode='+mode+'&apiKey='+key+'&oobCode='+code;
function fixture(fail=''){
  let user=null,serial=0,verifiedUsed=false,resetUsed=false;const events=[],tokens=new Map();
  const missing=()=>Object.assign(Error('missing'),{code:'auth/user-not-found'});
  const auth={app:{options:{projectId:project}},
    async createUser(u){user={...u};events.push('create');if(fail==='create')throw Error('ambiguous');},
    async getUser(uid){if(!user||user.uid!==uid)throw missing();return {...user};},
    async verifyIdToken(t,check){assert.equal(check,true);return tokens.get(t);},
    async generateEmailVerificationLink(email){assert.equal(email,user.email);events.push('verify-link');if(fail==='permission')throw Object.assign(Error('secret raw error'),{code:'auth/insufficient-permission'});return fail==='bad-host'?link('verifyEmail',verifyCode).replace(project,'other'):link('verifyEmail',verifyCode);},
    async generatePasswordResetLink(email){assert.equal(email,user.email);events.push('reset-link');return link('resetPassword',resetCode);},
    async revokeRefreshTokens(uid){assert.equal(uid,user.uid);events.push('revoke');},
    async deleteUser(uid){assert.equal(uid,user.uid);events.push('delete');if(fail==='cleanup')throw Error('failed');user=null;}
  };
  const bad=message=>Response.json({error:{message}},{status:400});
  const fetcher=async(url,opt)=>{
    const u=new URL(url),b=JSON.parse(opt.body);assert.equal(u.origin,'https://identitytoolkit.googleapis.com');assert.equal(u.searchParams.get('key'),key);assert.equal(opt.redirect,'error');
    switch(u.pathname){
      case '/v1/accounts:signInWithPassword': {
        if(b.email!==user.email||b.password!==user.password)return bad('INVALID_LOGIN_CREDENTIALS');
        const idToken='private-token-'+(++serial);
        tokens.set(idToken,{uid:user.uid,sub:user.uid,aud:project,iss:'https://securetoken.google.com/'+project,email:user.email,email_verified:user.emailVerified});
        return Response.json({localId:user.uid,idToken});
      }
      case '/v1/accounts:update':
        assert.deepEqual(b,{oobCode:verifyCode});
        if(verifiedUsed&&fail!=='verify-replay')return bad('INVALID_OOB_CODE');
        verifiedUsed=true;user.emailVerified=true;events.push('verify');return Response.json({localId:user.uid});
      case '/v1/accounts:resetPassword':
        assert.equal(b.oobCode,resetCode);
        if(resetUsed&&fail!=='reset-replay')return bad('INVALID_OOB_CODE');
        if(b.newPassword){user.password=b.newPassword;resetUsed=true;events.push('reset');}
        return Response.json({email:fail==='wrong-purpose'?'other@example.invalid':user.email,requestType:'PASSWORD_RESET'});
      default: throw Error('unexpected endpoint');
    }
  };
  return {config:{auth,webKey:key,confirm:project,fetcher},events,get user(){return user;}};
}
test('exact staging action links only; duplicate, foreign, wrong-mode and tenant links forbidden',()=>{
  const v=link('verifyEmail',verifyCode);assert.equal(actionCode(v,'verifyEmail',key),verifyCode);
  for(const bad of [v.replace(project,'production'),v.replace('/__/auth/action','/else'),v+'&oobCode='+resetCode,v+'&tenantId=foreign',v.replace('verifyEmail','resetPassword'),v.replace(key,'OtherKey'),v.replace('https:','http:'),v+'#x'])assert.throws(()=>actionCode(bad,'verifyEmail',key));
});
test('unverified identity, real action semantics, replay denial and cleanup are all mandatory',async()=>{
  const f=fixture(),r=await runFirebaseRecoverySmoke(f.config);
  assert.equal(r.passed,true);assert.ok(Object.values(r.flags).every(Boolean));assert.deepEqual(f.events,['create','verify-link','verify','reset-link','reset','revoke','delete']);assert.equal(f.user,null);
  for(const secret of [verifyCode,resetCode,'private-token-',key])assert.ok(!JSON.stringify(r).includes(secret));
});
test('production project or confirmation never creates a fixture',async()=>{
  const f=fixture();await assert.rejects(runFirebaseRecoverySmoke({...f.config,confirm:'production'}));f.config.auth.app.options.projectId='production';await assert.rejects(runFirebaseRecoverySmoke(f.config));assert.deepEqual(f.events,[]);
});
for(const [scenario,stage] of [['create','create-unverified'],['permission','verification-link'],['bad-host','verification-link'],['verify-replay','verification-replay'],['wrong-purpose','reset-purpose'],['reset-replay','reset-replay']]){
  test('failure '+scenario+' fails closed and cleans fixture',async()=>{
    const f=fixture(scenario),r=await runFirebaseRecoverySmoke(f.config);assert.equal(r.passed,false);assert.equal(r.failure.stage,stage);assert.equal(r.flags.cleanupVerified,true);assert.equal(f.user,null);assert.ok(!JSON.stringify(r).includes('secret raw error'));
    if(scenario==='wrong-purpose')assert.ok(!f.events.includes('reset'));
  });
}
test('cleanup failures must report failure and exact synthetic identifier',async()=>{
  const f=fixture('cleanup'),r=await runFirebaseRecoverySmoke(f.config);assert.equal(r.passed,false);assert.equal(r.flags.cleanupVerified,false);assert.equal(r.cleanupUid,f.user.uid);assert.equal(r.cleanupEmail,f.user.email);
});
