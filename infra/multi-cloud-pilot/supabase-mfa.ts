// Isolated staging native TOTP. Bind to the dedicated Supabase client only.
// No auth session creation, factor reset by Admin, or secret persistence.
const STAGING="https://ukkqhhwsshbathamszbi.supabase.co";
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Reply<T>={data:T|null;error:unknown};
type Factor={id:string;factor_type:string;status:string};
type Auth={
  projectUrl:string;
  getUser:()=>Promise<Reply<{user:{id:string;is_anonymous?:boolean;email_confirmed_at?:string}|null}>>;
  listFactors:()=>Promise<Reply<{all:Factor[]}>>;
  getAuthenticatorAssuranceLevel:()=>Promise<Reply<{currentLevel:string|null}>>;
  enroll: (input:{factorType:"totp";friendlyName:string})=>Promise<Reply<{id:string;type:string;totp:{qr_code:string;secret:string;uri:string}}>>;
  challengeAndVerify:(input:{factorId:string;code:string})=>Promise<Reply<unknown>>;
  unenroll:(input:{factorId:string})=>Promise<Reply<unknown>>;
};
async function owner(auth:Auth,subject:string){
  if(auth.projectUrl!==STAGING||typeof subject!=="string"||!ID.test(subject))return false;
  const r=await auth.getUser();const user=r.data?.user;
  return !r.error&&user?.id===subject&&user.is_anonymous===false&&typeof user.email_confirmed_at==="string"&&Number.isFinite(Date.parse(user.email_confirmed_at));
}
async function factors(auth:Auth){
  const r=await auth.listFactors();
  if(r.error||!Array.isArray(r.data?.all))return null;
  return r.data.all;
}
async function aal2(auth:Auth){
  const r=await auth.getAuthenticatorAssuranceLevel();
  return !r.error&&r.data?.currentLevel==="aal2";
}
// subject must be the independently resolved canonical identity. Use official
// SDK getUser and Auth MFA operations; provider/backend enforce step-up.
// The enrollment secret is returned only to the same signed-in user to scan
// with an authenticator, never placed in shared storage or server logs.
export async function beginStagingTotp(auth:Auth,subject:string,confirmed:boolean):Promise<{factorId:string;secret:string;uri:string}|null>{
  try{
    if(confirmed!==true||!await owner(auth,subject))return null;
    const list=await factors(auth);
    if(!list||list.some(f=>f.factor_type==="totp"&&f.status==="unverified"))return null;
    if(list.some(f=>f.status==="verified")&&!await aal2(auth))return null;
    const r=await auth.enroll({factorType:"totp",friendlyName:"Zertainity Authenticator"});
    const d=r.data;
    if(r.error||!d||d.type!=="totp"||!ID.test(d.id)||typeof d.totp?.secret!=="string"||
      !/^[A-Z2-7]{16,128}={0,6}$/.test(d.totp.secret)||typeof d.totp.uri!=="string"||!d.totp.uri.startsWith("otpauth://totp/")||!await owner(auth,subject))return null;
    return {factorId:d.id,secret:d.totp.secret,uri:d.totp.uri};
  }catch{return null;}
}
// Factor ownership is confirmed through the native list. Auth itself validates
// the OTP and updates assurance; we do not treat a returned auth_time as MFA.
export async function verifyStagingTotp(auth:Auth,subject:string,factorId:string,code:string):Promise<boolean>{
  try{
    if(typeof factorId!=="string"||!ID.test(factorId)||typeof code!=="string"||!/^\d{6}$/.test(code)||!await owner(auth,subject))return false;
    const list=await factors(auth);
    if(!list||list.filter(f=>f.id===factorId&&f.factor_type==="totp"&&["verified","unverified"].includes(f.status)).length!==1||!await owner(auth,subject))return false;
    const result=await auth.challengeAndVerify({factorId,code});
    return !result.error&&await owner(auth,subject)&&await aal2(auth);
  }catch{return false;}
}
export async function removeStagingTotp(auth:Auth,subject:string,factorId:string,confirmed:boolean):Promise<boolean>{
  try{
    if(confirmed!==true||typeof factorId!=="string"||!ID.test(factorId)||!await owner(auth,subject)||!await aal2(auth))return false;
    const list=await factors(auth);
    if(!list||list.filter(f=>f.id===factorId&&f.factor_type==="totp").length!==1||!await owner(auth,subject)||!await aal2(auth))return false;
    const r=await auth.unenroll({factorId});
    return !r.error;
  }catch{return false;}
}
