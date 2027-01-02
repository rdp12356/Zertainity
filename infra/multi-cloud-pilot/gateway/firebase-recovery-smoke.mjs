// Operator-only staging smoke. Generates action codes without sending email.
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const PROJECT='zertainity-staging';
const HOST=PROJECT+'.firebaseapp.com';
const password=()=>randomBytes(32).toString('base64url')+'aA1!';
const notFound=e=>e?.code==='auth/user-not-found';
const rejectedCode=r=>r.status===400&&['INVALID_OOB_CODE','EXPIRED_OOB_CODE'].includes(r.data?.error?.message);
const rejectedPassword=r=>r.status===400&&['INVALID_LOGIN_CREDENTIALS','INVALID_PASSWORD'].includes(r.data?.error?.message);

export function actionCode(link,mode,key){
  if(typeof link!=='string'||link.length>4096)throw Error('action-link');
  const u=new URL(link);
  if(u.origin!=='https://'+HOST||u.pathname!=='/__/auth/action'||u.username||u.password||u.hash||
     u.searchParams.getAll('mode').length!==1||u.searchParams.get('mode')!==mode||
     u.searchParams.getAll('apiKey').length!==1||u.searchParams.get('apiKey')!==key||
     u.searchParams.has('tenantId')||u.searchParams.getAll('oobCode').length!==1)throw Error('action-link');
  const code=u.searchParams.get('oobCode');
  if(!/^[A-Za-z0-9_-]{16,512}$/.test(code))throw Error('action-code');
  return code;
}

export async function runFirebaseRecoverySmoke({auth,webKey,confirm,fetcher=fetch}){
  if(confirm!==PROJECT||auth.app.options.projectId!==PROJECT||!/^AIza[A-Za-z0-9_-]{20,80}$/.test(webKey))throw Error('Explicit staging project and web key required');
  const uid='pilot-recovery-'+randomUUID(),email=uid+'@example.invalid',old=password(),next=password();
  const flags={createdUnverified:false,unverifiedTokenConfirmed:false,verificationApplied:false,verificationReplayDenied:false,verifiedTokenConfirmed:false,resetPurposeConfirmed:false,passwordReset:false,resetReplayDenied:false,oldPasswordDenied:false,newPasswordAccepted:false,cleanupVerified:false};
  let stage='create-unverified',failure=null;
  const request=async(path,body)=>{
    const r=await fetcher('https://identitytoolkit.googleapis.com/v1/'+path+'?key='+encodeURIComponent(webKey),{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)
    });
    let data=null;try{data=await r.json();}catch{/* fail closed */}
    return {ok:r.ok,status:r.status,data};
  };
  const signIn=p=>request('accounts:signInWithPassword',{email,password:p,returnSecureToken:true});
  const checkedToken=async(r,verified)=>{
    if(!r.ok||r.data?.localId!==uid||typeof r.data?.idToken!=='string')return false;
    const t=await auth.verifyIdToken(r.data.idToken,true);
    return t.uid===uid&&t.sub===uid&&t.aud===PROJECT&&t.iss==='https://securetoken.google.com/'+PROJECT&&t.email===email&&t.email_verified===verified;
  };
  const exactRecord=async(verified)=>{
    const u=await auth.getUser(uid);
    return u.uid===uid&&u.email===email&&u.emailVerified===verified;
  };
  try{
    await auth.createUser({uid,email,password:old,emailVerified:false});
    if(!(flags.createdUnverified=await exactRecord(false)))throw Error('fixture mismatch');
    stage='unverified-sign-in';
    if(!(flags.unverifiedTokenConfirmed=await checkedToken(await signIn(old),false)))throw Error('unverified token');
    stage='verification-link';
    const verify=actionCode(await auth.generateEmailVerificationLink(email),'verifyEmail',webKey);
    stage='apply-verification';
    const applied=await request('accounts:update',{oobCode:verify});
    if(!(flags.verificationApplied=applied.ok&&await exactRecord(true)))throw Error('verification');
    stage='verification-replay';
    if(!(flags.verificationReplayDenied=rejectedCode(await request('accounts:update',{oobCode:verify}))))throw Error('verification replay');
    stage='verified-sign-in';
    if(!(flags.verifiedTokenConfirmed=await checkedToken(await signIn(old),true)))throw Error('verified token');
    stage='reset-link';
    const reset=actionCode(await auth.generatePasswordResetLink(email),'resetPassword',webKey);
    stage='reset-purpose';
    const purpose=await request('accounts:resetPassword',{oobCode:reset});
    if(!(flags.resetPurposeConfirmed=purpose.ok&&purpose.data?.email===email&&purpose.data?.requestType==='PASSWORD_RESET'))throw Error('reset purpose');
    stage='apply-reset';
    const appliedReset=await request('accounts:resetPassword',{oobCode:reset,newPassword:next});
    if(!(flags.passwordReset=appliedReset.ok&&appliedReset.data?.email===email&&appliedReset.data?.requestType==='PASSWORD_RESET'))throw Error('password reset');
    stage='reset-replay';
    if(!(flags.resetReplayDenied=rejectedCode(await request('accounts:resetPassword',{oobCode:reset,newPassword:old}))))throw Error('reset replay');
    stage='password-check';
    flags.oldPasswordDenied=rejectedPassword(await signIn(old));
    flags.newPasswordAccepted=await checkedToken(await signIn(next),true);
    if(!flags.oldPasswordDenied||!flags.newPasswordAccepted)throw Error('password check');
  }catch(e){
    // Only known labels leave the process, never raw errors, links or tokens.
    failure={stage,reason:e?.code==='auth/insufficient-permission'?'permission-denied':'failed'};
  }finally{
    try{
      const u=await auth.getUser(uid);
      if(u.uid===uid&&u.email===email){
        try{await auth.revokeRefreshTokens(uid);}catch{/* still delete exact fixture */}
        await auth.deleteUser(uid);
      }
    }catch{/* independently verify cleanup */}
    try{await auth.getUser(uid);}catch(e){flags.cleanupVerified=notFound(e);}
  }
  return {flags,failure,passed:Object.values(flags).every(Boolean)&&!failure,...(flags.cleanupVerified?{}:{cleanupUid:uid,cleanupEmail:email})};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.env.FIREBASE_RECOVERY_SMOKE_CONFIRM!==PROJECT)throw Error('confirm');
    const {withStagingAuth}=await import('../firebase-admin/adc.mjs');
    const result=await withStagingAuth(auth=>runFirebaseRecoverySmoke({auth,webKey:process.env.FIREBASE_STAGING_WEB_API_KEY||'',confirm:process.env.FIREBASE_RECOVERY_SMOKE_CONFIRM}));
    console.log(JSON.stringify(result,null,2));
    if(!result.passed)process.exitCode=1;
  }catch{console.error('Staging recovery smoke did not start or complete. Verify staging ADC and the explicit recovery opt-in.');process.exitCode=1;}
}
