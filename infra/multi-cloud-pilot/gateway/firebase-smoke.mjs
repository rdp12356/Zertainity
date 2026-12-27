// Standalone operator-run staging test. Not a web endpoint. No private key in source.
// The caller must supply a staging-only Firebase Auth Admin ADC credential,
// a Firebase staging web API key, and the staging Supabase publishable key.
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const PROJECT='zertainity-staging';
const RPC='https://ukkqhhwsshbathamszbi.supabase.co/rest/v1/rpc/zertainity_staging_auth_status';
const password=()=>randomBytes(32).toString('base64url')+'aA1!';
const notFound=e=>e?.code==='auth/user-not-found';
 // Only fixed diagnostic labels may leave this process; never log raw errors.
const safeError=e=>{
  const codes=new Set(['auth/insufficient-permission','auth/invalid-credential','auth/internal-error','auth/user-not-found','auth/operation-not-allowed','auth/invalid-email','auth/email-already-exists','auth/uid-already-exists','auth/invalid-argument','auth/id-token-revoked','app/invalid-credential','app/network-error','app/internal-error']);
  const message=typeof e?.message==='string'?e.message:'';
  const reason=/iam\.serviceAccounts\.getAccessToken/i.test(message)?'impersonation-permission-denied':
    /attribute condition|attribute_condition|unauthorized_client/i.test(message)?'federation-condition-rejected':
    /SERVICE_DISABLED|has not been used in project|API.*disabled/i.test(message)?'api-disabled':
    /firebaseauth\.users\.(create|get|update|delete)|PERMISSION_DENIED|insufficient permission/i.test(message)?'permission-denied':
    /invalid_grant|invalid credential|invalid token/i.test(message)?'credential-rejected':
    /timeout|network|ECONNRESET|ENOTFOUND/i.test(message)?'network-error':'unclassified';
  return {code:codes.has(e?.code)?e.code:'unclassified',reason};
};
const invalidPassword=r=>!r.ok&&r.status===400&&['INVALID_LOGIN_CREDENTIALS','INVALID_PASSWORD'].includes(r.data?.error?.message);
const unlinked=r=>r.ok&&r.data?.provider==='firebase'&&r.data?.linked===false&&r.data?.canonical_id===null;
const deny=r=>[401,403].includes(r.status)||(r.status===404&&r.data?.code==='PGRST202');
async function jsonRequest(fetcher,url,body,headers={}){
  const form = body instanceof URLSearchParams;
  const res=await fetcher(url,{method:'POST',body:form?body.toString():JSON.stringify(body),headers:{'content-type':form?'application/x-www-form-urlencoded':'application/json',...headers},redirect:'error',signal:AbortSignal.timeout(15000)});
  let data=null;try{data=await res.json();}catch{/* no JSON */}return {ok:res.ok,status:res.status,data};
}
export async function runFirebaseSmoke({auth,webKey,publishableKey,confirm,fetcher=fetch}){
  if(confirm!==PROJECT||auth.app.options.projectId!==PROJECT||!/^AIza[A-Za-z0-9_-]{20,80}$/.test(webKey)||!/^sb_publishable_[A-Za-z0-9_-]{20,256}$/.test(publishableKey))throw Error('Explicit staging project and publishable keys required');
  const uid='pilot-'+randomUUID(),email=uid+'@example.invalid',old=password(),next=password();
  const flags={created:false,signedIn:false,missingClaimDenied:false,claimApplied:false,newClaimVerified:false,signedJwtAccepted:false,unlinkedDenied:false,malformedTokenDenied:false,anonymousDenied:false,wrongCurrentRejected:false,passwordChanged:false,oldPasswordDenied:false,newPasswordAccepted:false,newSessionUnlinkedDenied:false,refreshRevocationRequested:false,revokedIdTokenDenied:false,revokedRefreshDenied:false,cleanupVerified:false};
  const endpoint=p=>'https://identitytoolkit.googleapis.com/v1/'+p+'?key='+encodeURIComponent(webKey);
  const signIn=p=>jsonRequest(fetcher,endpoint('accounts:signInWithPassword'),{email,password:p,returnSecureToken:true});
  const refresh=token=>jsonRequest(fetcher,
    'https://securetoken.googleapis.com/v1/token?key='+encodeURIComponent(webKey),
    new URLSearchParams({grant_type:'refresh_token',refresh_token:token}));
  const rpc=t=>jsonRequest(fetcher,RPC,{},{
    apikey:publishableKey,
    ...(t?{authorization:'Bearer '+t}:{}),
  });
  const matches=t=>t?.uid===uid&&t?.aud===PROJECT&&t?.iss==='https://securetoken.google.com/'+PROJECT&&t?.email_verified===true;
  let stage='create-user';const diagnostics={failure:null,cleanup:null};
  try{
    await auth.createUser({uid,email,password:old,emailVerified:true});
    flags.created=true;
    stage='sign-in';
    const first=await signIn(old);
    flags.signedIn=first.ok&&first.data?.localId===uid&&typeof first.data?.idToken==='string'&&typeof first.data?.refreshToken==='string';
    if(!flags.signedIn)throw Error('sign-in');
    stage='verify-initial-token';
    const initial=await auth.verifyIdToken(first.data.idToken,true);
    if(!matches(initial)||initial.role!==undefined)throw Error('unexpected initial claims');
    stage='missing-claim-check';
    const before=await rpc(first.data.idToken);
    flags.missingClaimDenied=deny(before)||(before.ok&&before.data?.provider===null&&before.data?.linked===false&&before.data?.canonical_id===null);
    if(!flags.missingClaimDenied)throw Error('missing claim not denied');
    stage='apply-claim';
    await auth.setCustomUserClaims(uid,{role:'authenticated'});
    flags.claimApplied=true;
    stage='refresh-claim';
    const fresh=await refresh(first.data.refreshToken);
    if(!fresh.ok||fresh.data?.user_id!==uid||typeof fresh.data?.id_token!=='string')throw Error('refresh');
    stage='verify-fresh-token';
    const verified=await auth.verifyIdToken(fresh.data.id_token,true);
    flags.newClaimVerified=matches(verified)&&verified.role==='authenticated';
    if(!flags.newClaimVerified)throw Error('claim');
    stage='supabase-rpc';
    const after=await rpc(fresh.data.id_token);
    flags.signedJwtAccepted=after.ok;flags.unlinkedDenied=unlinked(after);
    flags.malformedTokenDenied=deny(await rpc('malformed-token'));
    flags.anonymousDenied=deny(await rpc());
    if(!flags.unlinkedDenied||!flags.malformedTokenDenied||!flags.anonymousDenied)throw Error('registry');
    // The client must independently sign in with the current password before update.
    stage='wrong-password-check';
    flags.wrongCurrentRejected=invalidPassword(await signIn(password()));
    if(!flags.wrongCurrentRejected)throw Error('wrong current');
    stage='reauthenticate';
    const reauth=await signIn(old);
    if(!reauth.ok||reauth.data?.localId!==uid||typeof reauth.data?.idToken!=='string')throw Error('reauthentication');
    stage='password-update';
    const changed=await jsonRequest(fetcher,endpoint('accounts:update'),{idToken:reauth.data.idToken,password:next,returnSecureToken:true});
    flags.passwordChanged=changed.ok&&changed.data?.localId===uid;
    if(!flags.passwordChanged)throw Error('password update');
    stage='password-check';
    flags.oldPasswordDenied=invalidPassword(await signIn(old));
    const newSession=await signIn(next);
    flags.newPasswordAccepted=newSession.ok&&newSession.data?.localId===uid&&typeof newSession.data?.idToken==='string';
    if(!flags.oldPasswordDenied||!flags.newPasswordAccepted)throw Error('password check');
    stage='new-session-rpc';
    flags.newSessionUnlinkedDenied=unlinked(await rpc(newSession.data.idToken));
    stage='new-session-claims';
    const newClaims=await auth.verifyIdToken(newSession.data.idToken,true);
    if(!matches(newClaims)||newClaims.role!=='authenticated'||!Number.isInteger(newClaims.auth_time)
        ||typeof newSession.data.refreshToken!=='string')throw Error('new session claims');
    // Firebase compares whole seconds. Revoke after the token's sign-in second.
    const wait=(newClaims.auth_time+1)*1000-Date.now();
    if(wait>5000)throw Error('clock skew');
    if(wait>0)await delay(wait);
    stage='revoke-session';
    await auth.revokeRefreshTokens(uid);
    flags.refreshRevocationRequested=true;
    // Allow the independent Auth endpoints a short window to observe revocation.
    stage='verify-revocation';
    for(let attempt=0;attempt<5;attempt++){
      if(!flags.revokedIdTokenDenied){
        try{await auth.verifyIdToken(newSession.data.idToken,true);}
        catch(e){if(e?.code==='auth/id-token-revoked')flags.revokedIdTokenDenied=true;else throw e;}
      }
      if(!flags.revokedRefreshDenied){
        const result=await refresh(newSession.data.refreshToken);
        flags.revokedRefreshDenied=result.status===400&&['TOKEN_EXPIRED','INVALID_REFRESH_TOKEN'].includes(result.data?.error?.message);
      }
      if(flags.revokedIdTokenDenied&&flags.revokedRefreshDenied)break;
      if(attempt<4)await delay(1000);
    }
  }catch(e){diagnostics.failure={stage,...safeError(e)};}
  finally{
    // Cleanup even when creation returns ambiguously. Only remove this freshly
    // generated UID if the exact generated email matches; never delete real users.
    try{
      const user=await auth.getUser(uid);
      if(user.email===email){
        if(!flags.refreshRevocationRequested){
          try{await auth.revokeRefreshTokens(uid);}catch{/* still attempt delete */}
        }
        await auth.deleteUser(uid);
      }
    }catch(e){if(!notFound(e))diagnostics.cleanup={stage:'lookup-or-delete',...safeError(e)};}
    try{await auth.getUser(uid);}catch(e){flags.cleanupVerified=notFound(e);if(!flags.cleanupVerified)diagnostics.cleanup={stage:'verify-deletion',...safeError(e)};}
  }
  return {flags,diagnostics,passed:Object.values(flags).every(Boolean),...(flags.cleanupVerified?{}:{cleanupUid:uid,cleanupEmail:email})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.env.FIREBASE_SMOKE_CONFIRM!==PROJECT)throw Error('confirm');
    const {withStagingAuth}=await import('../firebase-admin/adc.mjs');
    const out=await withStagingAuth(auth=>runFirebaseSmoke({
      auth,
      webKey:process.env.FIREBASE_STAGING_WEB_API_KEY||'',
      publishableKey:process.env.SUPABASE_STAGING_PUBLISHABLE_KEY||'',
      confirm:process.env.FIREBASE_SMOKE_CONFIRM,
    }));
    console.log(JSON.stringify(out,null,2));
    if(!out.passed)process.exitCode=1;
  }catch{console.error('Staging test did not start or complete. Check Firebase staging ADC and configuration; do not supply a production credential.');process.exitCode=1;}
}
