// Disposable real local Supabase Auth integration; no hosted project or SMTP.
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {syntheticTotp} from './staging-auth-page.ts';
class GateFailure extends Error {}
const check=(ok,label)=>{if(!ok)throw new GateFailure(label);};
check(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted','Isolated hosted CI runner required');
const status=JSON.parse(await readFile(process.argv[2],'utf8'));
const base='http://127.0.0.1:54321', mail='http://127.0.0.1:54324';
check(status.API_URL===base&&typeof status.ANON_KEY==='string'&&typeof status.SERVICE_ROLE_KEY==='string','Local Auth configuration required');
const anon=status.ANON_KEY, admin=status.SERVICE_ROLE_KEY;
const email='auth-pilot-'+Date.now()+'@example.invalid';
const password=()=> 'Z!'+randomUUID();
const initial=password(), changed=password(), recovered=password();
let id, peerId, peerSession, stage='signup';
const peerEmail='auth-pilot-'+Date.now()+'1@example.invalid',peerPassword=password();
const call=async(path,method='GET',body,token,apiKey=anon)=>{
  const response=await fetch(base+'/auth/v1'+path,{method,redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:{apikey:apiKey,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>null);
  return {ok:response.ok,status:response.status,data};
};
const login=p=>call('/token?grant_type=password','POST',{email,password:p});
const userId=r=>r.data?.user?.id??r.data?.id;
const assertSession=(r,label)=>{
  check(r.ok&&userId(r)===id&&typeof r.data?.access_token==='string'&&typeof r.data?.refresh_token==='string',label);
  return r.data;
};
const getMailLink=async(type)=>{
  // Mailpit receives local SMTP only. Never print a URL, token or message body.
  for(let attempt=0;attempt<30;attempt++){
    const listing=await fetch(mail+'/api/v1/messages',{redirect:'error',signal:AbortSignal.timeout(5000)});
    check(listing.ok,'Local mailbox unavailable');
    const messages=(await listing.json()).messages??[];
    for(const msg of messages){
      if(!Array.isArray(msg.To)||!msg.To.some(t=>t.Address===email)||typeof msg.ID!=='string')continue;
      const detail=await fetch(mail+'/api/v1/message/'+encodeURIComponent(msg.ID),{redirect:'error',signal:AbortSignal.timeout(5000)});
      if(!detail.ok)continue;
      const body=await detail.json();
      const content=String(body.HTML??'')+' '+String(body.Text??'');
      for(const match of content.matchAll(/https?:\/\/[^\s"'<>]+/g)){
        let url;
        try{url=new URL(match[0].replaceAll('&amp;','&'));}catch{continue;}
        if(url.origin===base&&url.pathname==='/auth/v1/verify'&&url.searchParams.get('type')===type&&url.searchParams.get('token'))return url;
      }
    }
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  throw new Error('Expected local email absent');
};
const follow=async(type)=>{
  const url=await getMailLink(type);
  // Verify on the local service only; never follow the redirect.
  const response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(10000)});
  check([302,303,307].includes(response.status),'Email verification redirect missing');
  const location=response.headers.get('location');
  check(typeof location==='string','Email verification result missing');
  const target=new URL(location,base);
  check(['localhost','127.0.0.1'].includes(target.hostname)&&target.protocol==='http:','Unexpected local redirect');
  const fragment=new URLSearchParams(target.hash.slice(1));
  check(!fragment.has('error')&&!target.searchParams.has('error'),'Email verification rejected');
  return fragment;
};
try{
  const signup=await call('/signup','POST',{email,password:initial});
  id=userId(signup);
  check(signup.ok&&typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id)&&!signup.data?.access_token,'Signup must require email confirmation');
  stage='unverified login denial';
  const unconfirmed=await login(initial);
  check(!unconfirmed.ok&&unconfirmed.data?.error_code==='email_not_confirmed','Unverified login must be denied');
  stage='mail verification';
  await follow('signup');
  const first=assertSession(await login(initial),'Confirmed login failed');
  console.log('PASS: native registration, confirmation email captured locally, unverified login denied');
  stage='independent account setup';
  const peer=await call('/admin/users','POST',{email:peerEmail,password:peerPassword,email_confirm:true},admin,admin);
  check(peer.ok&&peer.data?.email===peerEmail&&typeof peer.data.id==='string'&&/^[a-f0-9-]{36}$/i.test(peer.data.id)&&peer.data.id!==id,'Distinct peer required');
  peerId=peer.data.id;
  const peerLogin=()=>call('/token?grant_type=password','POST',{email:peerEmail,password:peerPassword});
  const peerResult=await peerLogin();
  check(peerResult.ok&&userId(peerResult)===peerId&&peerResult.data.refresh_token,'Peer sign-in failed');
  peerSession=peerResult.data;
  const verifyPeer=async()=>{
    const refresh=await call('/token?grant_type=refresh_token','POST',{refresh_token:peerSession.refresh_token});
    check(refresh.ok&&userId(refresh)===peerId&&refresh.data.refresh_token,'Independent refresh failed');
    peerSession=refresh.data;
    const account=await call('/user','GET',undefined,peerSession.access_token);
    check(account.ok&&userId(account)===peerId&&account.data.email===peerEmail&&!(account.data.factors??[]).length,'Peer account changed');
  };
  stage='password change';
  const change=await call('/user','PUT',{password:changed,current_password:initial},first.access_token);
  check(change.ok&&userId(change)===id,'Password update failed');
  const old=await login(initial);
  check(!old.ok&&old.data?.error_code==='invalid_credentials','Old password still accepted');
  const current=assertSession(await login(changed),'New password was rejected');
  console.log('PASS: native password change and old-password rejection');
  await verifyPeer();
  stage='recovery';
  check((await call('/recover','POST',{email})).ok,'Recovery request failed');
  const fragment=await follow('recovery');
  const recoveryToken=fragment.get('access_token');
  check(typeof recoveryToken==='string'&&recoveryToken.length>0,'Recovery session missing');
  const recoveryUser=await call('/user','GET',undefined,recoveryToken);
  check(recoveryUser.ok&&userId(recoveryUser)===id,'Wrong recovered identity');
  const reset=await call('/user','PUT',{password:recovered},recoveryToken);
  check(reset.ok&&userId(reset)===id,'Recovery password update failed');
  const stale=await login(changed);
  check(!stale.ok&&stale.data?.error_code==='invalid_credentials','Recovered old password still accepted');
  const firstNew=assertSession(await login(recovered),'Recovered password rejected');
  console.log('PASS: local recovery email, same identity, replacement password and old-password rejection');
  await verifyPeer();
  stage='session revocation';
  const other=assertSession(await login(recovered),'Second session failed');
  check(other.refresh_token!==firstNew.refresh_token,'Independent session required');
  const revoke=await call('/logout?scope=others','POST',{},firstNew.access_token);
  check(revoke.ok,'Other-session revocation failed');
  const rejected=await call('/token?grant_type=refresh_token','POST',{refresh_token:other.refresh_token});
  check(!rejected.ok&&['refresh_token_not_found','refresh_token_already_used','session_not_found'].includes(rejected.data?.error_code),'Revoked refresh not explicitly denied');
  const refreshed=assertSession(await call('/token?grant_type=refresh_token','POST',{refresh_token:firstNew.refresh_token}),'Current refresh failed');
  check((await call('/logout?scope=global','POST',{},refreshed.access_token)).ok,'Global logout failed');
  console.log('PASS: independent sessions, explicit revoked refresh denial, current refresh, global logout');
  await verifyPeer();
  stage='MFA enrollment';
  const preMfa=assertSession(await login(recovered),'MFA setup login failed');
  const aal=token=>{
    try{return JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).aal;}catch{return null;}
  };
  check(aal(preMfa.access_token)==='aal1','Initial MFA session must be AAL1');
  stage='MFA factor creation';
  const enrollment=await call('/factors','POST',{factor_type:'totp',friendly_name:'CI synthetic TOTP'},preMfa.access_token);
  const factorId=enrollment.data?.id, secret=enrollment.data?.totp?.secret;
  check(enrollment.ok&&typeof factorId==='string'&&/^[a-f0-9-]{36}$/i.test(factorId)&&typeof secret==='string','MFA enrollment failed: HTTP '+enrollment.status);
  const factorPath='/factors/'+factorId;
  const challenge=async()=>{
    const r=await call(factorPath+'/challenge','POST',{},preMfa.access_token);
    check(r.ok&&typeof r.data?.id==='string','MFA challenge failed');
    return r.data.id;
  };
  // Derive the TOTP only from this disposable local enrollment. Never log it.
  stage='MFA synthetic TOTP generation';
  const now=Date.now();
  const validCodes=new Set(await Promise.all([-2,-1,0,1,2].map(offset=>syntheticTotp(secret,now+offset*30000))));
  let wrong='000000';
  while(validCodes.has(wrong))wrong=String(Number(wrong)+1).padStart(6,'0');
  stage='MFA incorrect TOTP denial';
  const rejectedCode=await call(factorPath+'/verify','POST',{challenge_id:await challenge(),code:wrong},preMfa.access_token);
  check(!rejectedCode.ok&&[400,401,422].includes(rejectedCode.status),'Incorrect TOTP was not rejected: HTTP '+rejectedCode.status);
  stage='MFA correct TOTP verification';
  const verified=await call(factorPath+'/verify','POST',{challenge_id:await challenge(),code:await syntheticTotp(secret)},preMfa.access_token);
  const elevated=verified.data?.access_token;
  check(verified.ok&&typeof elevated==='string'&&aal(elevated)==='aal2','MFA session did not elevate: HTTP '+verified.status);
  const elevatedUser=await call('/user','GET',undefined,elevated);
  check(elevatedUser.ok&&userId(elevatedUser)===id&&elevatedUser.data?.factors?.some(f=>f.id===factorId&&f.status==='verified'),'Verified factor or identity missing');
  stage='MFA lower-assurance denial and removal';
  const low=assertSession(await login(recovered),'AAL1 login failed');
  check(aal(low.access_token)==='aal1','Password login after enrollment must be AAL1');
  const deniedRemoval=await call(factorPath,'DELETE',undefined,low.access_token);
  check(!deniedRemoval.ok&&[400,401,403,422].includes(deniedRemoval.status),'AAL1 must not remove a verified factor');
  check((await call(factorPath,'DELETE',undefined,elevated)).ok,'AAL2 factor removal failed');
  const afterMfa=await call('/user','GET',undefined,elevated);
  check(afterMfa.ok&&userId(afterMfa)===id&&!(afterMfa.data?.factors??[]).some(f=>f.id===factorId),'Removed factor remains');
  check((await call('/logout?scope=global','POST',{},elevated)).ok,'MFA global logout failed');
  console.log('PASS: native TOTP enrollment, incorrect code denied, AAL2 verified, AAL1 removal denied, AAL2 removal, global logout');
  // Retain no credentials or mailbox content in logs or artifacts.
  stage='independent account verification';
  await verifyPeer();
  const again=await peerLogin();
  check(again.ok&&userId(again)===peerId,'Original peer password failed');
  check((await call('/logout?scope=global','POST',{},again.data.access_token)).ok,'Peer logout failed');
  console.log('PASS: independent account retained its identity, password, factors and refresh access across password change, recovery, logout and MFA');
  void current;
}catch(error){console.error('FAIL: local native auth lifecycle at '+stage+(error instanceof GateFailure?' — '+error.message:''));process.exitCode=1;}
finally{
  if(peerId){
    try{
      const path='/admin/users/'+encodeURIComponent(peerId);
      const deleted=await call(path,'DELETE',undefined,admin,admin);
      const absent=await call(path,'GET',undefined,admin,admin);
      check(deleted.ok&&absent.status===404,'Peer cleanup failed');
      console.log('PASS: independent local fixture deleted and absent');
    }catch{console.error('FAIL: independent fixture cleanup');process.exitCode=1;}
  }
  if(id){
    try{
      const deleted=await call('/admin/users/'+encodeURIComponent(id),'DELETE',undefined,admin,admin);
      const absent=await call('/admin/users/'+encodeURIComponent(id),'GET',undefined,admin,admin);
      check(deleted.ok&&absent.status===404,'Fixture cleanup failed');
      console.log('PASS: exact local fixture deleted and absent');
    }catch{console.error('FAIL: fixture cleanup; unconditional stack teardown follows');process.exitCode=1;}
  }
}
