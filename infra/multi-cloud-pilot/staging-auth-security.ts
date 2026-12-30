// Browser-only synthetic smoke operations. Never use an application session or production origin.
import {isStagingAuthPage,isSyntheticAuthInput} from './staging-auth-page.ts';
const STAGING='https://ukkqhhwsshbathamszbi.supabase.co';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Input={origin:string;expectedHost:string;publishableKey:string;email:string;password:string;confirmed:boolean};
type Session={access:string;refresh:string;id:string};
export type SecuritySmokeResult='passed'|'denied'|'failed'|'cleanup-required';
type Operation='password'|'sessions';
const validToken=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=16384;
const validId=(value:unknown):value is string=>typeof value==='string'&&UUID.test(value);
function object(value:unknown):Record<string,unknown>|null{
 return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
}
function session(value:unknown):Session|null{
 const d=object(value),u=object(d?.user);
 if(!validToken(d?.access_token)||!validToken(d?.refresh_token)||!validId(u?.id))return null;
 return {access:d.access_token,refresh:d.refresh_token,id:u.id};
}
function confirmedFixture(value:unknown,id:string,email:string){
 const u=object(value);
 return u?.id===id&&u.email===email&&u.is_anonymous===false&&typeof u.email_confirmed_at==='string'&&Number.isFinite(Date.parse(u.email_confirmed_at))&&
  Array.isArray(u.identities)&&u.identities.length===1&&object(u.identities[0])?.provider==='email'&&(!('factors' in u)||(Array.isArray(u.factors)&&u.factors.length===0));
}
export async function testStagingSecurity(input:Input,operation:Operation,request:typeof fetch=fetch):Promise<SecuritySmokeResult>{
 if(input.confirmed!==true||new TextEncoder().encode(input.password).length>72||!['password','sessions'].includes(operation)||!isStagingAuthPage(input.origin,input.expectedHost,input.publishableKey)||!isSyntheticAuthInput(input.email,input.password))return 'denied';
 const tokens=new Set<string>();
 const verifiedTokens=new Set<string>();
 let trusted:Session|null=null, mutation=false, result:SecuritySmokeResult='failed';
 const call=(path:string,method:'GET'|'POST'|'PUT',body?:object,access?:string)=>request(STAGING+path,{
  method,redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(10000),
  headers:{apikey:input.publishableKey,'Content-Type':'application/json',...(access?{Authorization:'Bearer '+access}:{})},...(body?{body:JSON.stringify(body)}:{}),
 });
 const login=async(password:string)=>{
  const r=await call('/auth/v1/token?grant_type=password','POST',{email:input.email,password});
  const data:unknown=await r.json();const d=object(data);
  if(validToken(d?.access_token))tokens.add(d.access_token);
  return {ok:r.ok,status:r.status,data:d,session:r.ok?session(d):null};
 };
 const verify=async(s:Session)=>{
  const r=await call('/auth/v1/user','GET',undefined,s.access);
  if(!r.ok||!confirmedFixture(await r.json(),s.id,input.email))return false;
  const st=await call('/rest/v1/rpc/zertainity_staging_auth_status','POST',{},s.access);
  if(!st.ok)return false;
  const status=object(await st.json());
  const isolated=status?.provider==='supabase'&&status.linked===false&&status.canonical_id===null;
  if(isolated)verifiedTokens.add(s.access);
  return isolated;
 };
 const refresh=async(s:Session)=>{
  const r=await call('/auth/v1/token?grant_type=refresh_token','POST',{refresh_token:s.refresh});
  const d=object(await r.json());
  if(validToken(d?.access_token))tokens.add(d.access_token);
  return {ok:r.ok,status:r.status,data:d,session:r.ok?session(d):null};
 };
 try{
  const first=await login(input.password);
  if(!first.session||!await verify(first.session)){result='denied';throw new Error('Fixture denied');}
  trusted=first.session;
  if(operation==='password'){
   // Never display or persist the replacement. The operator must delete this disposable fixture.
   // Supabase uses bcrypt with a 72-byte password maximum.
   const next='Z!'+crypto.randomUUID();
   if(next===input.password)throw new Error('Random collision');
   mutation=true;
   const changed=await call('/auth/v1/user','PUT',{password:next,current_password:input.password},trusted.access);
   if(!changed.ok||!confirmedFixture(await changed.json(),trusted.id,input.email))throw new Error('Unconfirmed update');
   const old=await login(input.password);
   if(old.ok||old.status!==400||old.data?.error_code!=='invalid_credentials')throw new Error('Old credential denial not verified');
   const replacement=await login(next);
   if(!replacement.session||replacement.session.id!==trusted.id||!await verify(replacement.session))throw new Error('Replacement not verified');
   trusted=replacement.session;result='passed';
  }else{
   const second=await login(input.password);
   if(!second.session||second.session.id!==trusted.id||second.session.refresh===trusted.refresh||!await verify(second.session))throw new Error('Second session not verified');
   mutation=true;
   const revoke=await call('/auth/v1/logout?scope=others','POST',{},trusted.access);
   if(!revoke.ok)throw new Error('Revocation unconfirmed');
   const revoked=await refresh(second.session);
   if(revoked.ok||![400,401].includes(revoked.status)||!['refresh_token_not_found','refresh_token_already_used','session_not_found'].includes(String(revoked.data?.error_code)))throw new Error('Revoked refresh denial not verified');
   const current=await refresh(trusted);
   if(!current.session||current.session.id!==trusted.id||!await verify(current.session))throw new Error('Current refresh not verified');
   trusted=current.session;result='passed';
  }
 }catch{if(result!=='denied')result=mutation?'cleanup-required':'failed';}
 finally{
  // Only a verified isolated fixture may be globally signed out. Otherwise revoke only the test-created tokens.
  try{
   if(trusted){
    const logout=await call('/auth/v1/logout?scope=global','POST',{},trusted.access);
    if(!logout.ok)result='cleanup-required';
    for(const access of tokens)if(!verifiedTokens.has(access)&&!(await call('/auth/v1/logout?scope=local','POST',{},access)).ok)result='cleanup-required';
   }else{
    for(const access of tokens)if(!(await call('/auth/v1/logout?scope=local','POST',{},access)).ok)result='cleanup-required';
   }
  }catch{result='cleanup-required';}
 }
 return result;
}
