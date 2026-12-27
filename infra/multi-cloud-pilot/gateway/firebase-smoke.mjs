// Standalone operator-run staging test. Not a web endpoint. No private key in source.
// The caller must supply a staging-only Firebase Auth Admin ADC credential,
// a Firebase staging web API key, and the staging Supabase publishable key.
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const PROJECT='zertainity-staging';
const RPC='https://ukkqhhwsshbathamszbi.supabase.co/rest/v1/rpc/zertainity_staging_auth_status';
const password=()=>randomBytes(32).toString('base64url')+'aA1!';
const notFound=e=>e?.code==='auth/user-not-found';
const invalidPassword=r=>!r.ok&&r.status===400&&['INVALID_LOGIN_CREDENTIALS','INVALID_PASSWORD'].includes(r.data?.error?.message);
const unlinked=r=>r.ok&&r.data?.provider==='firebase'&&r.data?.linked===false&&r.data?.canonical_id===null;
const deny=r=>[401,403].includes(r.status)||(r.status===404&&r.data?.code==='PGRST202');
async function jsonRequest(fetcher,url,body,headers={}){
  const res=await fetcher(url,{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json',...headers},redirect:'error',signal:AbortSignal.timeout(15000)});
  let data=null;try{data=await res.json();}catch{/* no JSON */}return {ok:res.ok,status:res.status,data};
}
export async function runFirebaseSmoke({auth,webKey,publishableKey,confirm,fetcher=fetch}){
  if(confirm!==PROJECT||auth.app.options.projectId!==PROJECT||!/^AIza[A-Za-z0-9_-]{20,80}$/.test(webKey)||!/^sb_publishable_[A-Za-z0-9_-]{20,256}$/.test(publishableKey))throw Error('Explicit staging project and publishable keys required');
  const uid='pilot-'+randomUUID(),email=uid+'@example.invalid',old=password(),next=password();
  const flags={created:false,signedIn:false,missingClaimDenied:false,claimApplied:false,newClaimVerified:false,signedJwtAccepted:false,unlinkedDenied:false,malformedTokenDenied:false,wrongCurrentRejected:false,passwordChanged:false,oldPasswordDenied:false,newPasswordAccepted:false,newSessionUnlinkedDenied:false,refreshRevocationRequested:false,cleanupVerified:false};
  const endpoint=p=>'https://identitytoolkit.googleapis.com/v1/'+p+'?key='+encodeURIComponent(webKey);
  const signIn=p=>jsonRequest(fetcher,endpoint('accounts:signInWithPassword'),{email,password:p,returnSecureToken:true});
  const rpc=t=>jsonRequest(fetcher,RPC,{},{apikey:publishableKey,authorization:'Bearer '+t});
  const matches=t=>t?.uid===uid&&t?.aud===PROJECT&&t?.iss==='https://securetoken.google.com/'+PROJECT&&t?.email_verified===true;
  try{
    await auth.createUser({uid,email,password:old,emailVerified:true});
    flags.created=true;
    const first=await signIn(old);
    flags.signedIn=first.ok&&first.data?.localId===uid&&typeof first.data?.idToken==='string';
    if(!flags.signedIn)throw Error('sign-in');
    const initial=await auth.verifyIdToken(first.data.idToken,true);
    if(!matches(initial)||initial.role!==undefined)throw Error('unexpected initial claims');
    const before=await rpc(first.data.idToken);
    flags.missingClaimDenied=deny(before)||(before.ok&&before.data?.linked===false&&before.data?.canonical_id===null);
    if(!flags.missingClaimDenied)throw Error('missing claim not denied');
    await auth.setCustomUserClaims(uid,{role:'authenticated'});
    flags.claimApplied=true;
    const fresh=await signIn(old);
    if(!fresh.ok||fresh.data?.localId!==uid||typeof fresh.data?.idToken!=='string')throw Error('fresh login');
    const verified=await auth.verifyIdToken(fresh.data.idToken,true);
    flags.newClaimVerified=matches(verified)&&verified.role==='authenticated';
    if(!flags.newClaimVerified)throw Error('claim');
    const after=await rpc(fresh.data.idToken);
    flags.signedJwtAccepted=after.ok;flags.unlinkedDenied=unlinked(after);
    flags.malformedTokenDenied=deny(await rpc('malformed-token'));
    if(!flags.unlinkedDenied||!flags.malformedTokenDenied)throw Error('registry');
    // The client must independently sign in with the current password before update.
    flags.wrongCurrentRejected=invalidPassword(await signIn(password()));
    if(!flags.wrongCurrentRejected)throw Error('wrong current');
    const reauth=await signIn(old);
    if(!reauth.ok||reauth.data?.localId!==uid||typeof reauth.data?.idToken!=='string')throw Error('reauthentication');
    const changed=await jsonRequest(fetcher,endpoint('accounts:update'),{idToken:reauth.data.idToken,password:next,returnSecureToken:true});
    flags.passwordChanged=changed.ok&&changed.data?.localId===uid;
    if(!flags.passwordChanged)throw Error('password update');
    flags.oldPasswordDenied=invalidPassword(await signIn(old));
    const newSession=await signIn(next);
    flags.newPasswordAccepted=newSession.ok&&newSession.data?.localId===uid&&typeof newSession.data?.idToken==='string';
    if(!flags.oldPasswordDenied||!flags.newPasswordAccepted)throw Error('password check');
    flags.newSessionUnlinkedDenied=unlinked(await rpc(newSession.data.idToken));
  }catch{/* never return raw provider errors, keys, session tokens or passwords */}
  finally{
    // Cleanup even when creation returns ambiguously. Only remove this freshly
    // generated UID if the exact generated email matches; never delete real users.
    try{
      const user=await auth.getUser(uid);
      if(user.email===email){
        try{await auth.revokeRefreshTokens(uid);flags.refreshRevocationRequested=true;}catch{/* still attempt delete */}
        await auth.deleteUser(uid);
      }
    }catch{/* verify independently below */}
    try{await auth.getUser(uid);}catch(e){flags.cleanupVerified=notFound(e);}
  }
  return {flags,passed:Object.values(flags).every(Boolean),...(flags.cleanupVerified?{}:{cleanupUid:uid,cleanupEmail:email})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const {initializeApp,applicationDefault,deleteApp}=await import('firebase-admin/app');
    const {getAuth}=await import('firebase-admin/auth');
    if(process.env.FIREBASE_SMOKE_CONFIRM!==PROJECT)throw Error('confirm');
    const app=initializeApp({projectId:PROJECT,credential:applicationDefault()},'zertainity-staging-smoke');
    try{
      const out=await runFirebaseSmoke({auth:getAuth(app),webKey:process.env.FIREBASE_STAGING_WEB_API_KEY||'',publishableKey:process.env.SUPABASE_STAGING_PUBLISHABLE_KEY||'',confirm:process.env.FIREBASE_SMOKE_CONFIRM});
      console.log(JSON.stringify(out,null,2));if(!out.passed)process.exitCode=1;
    }finally{await deleteApp(app);}
  }catch{console.error('Staging test did not start or complete. Check Firebase staging ADC and configuration; do not supply a production credential.');process.exitCode=1;}
}
