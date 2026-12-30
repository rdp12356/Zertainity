// Operator-run staging-only PKCE smoke. No public server or persistent session.
import { createServer } from 'node:http';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const CLIENT='client_01MASPQZ98FNZNXQ5S989QH13M';
const ISSUER='https://api.workos.com/user_management/'+CLIENT;
const JWKS='https://api.workos.com/sso/jwks/'+CLIENT;
const RPC='https://ukkqhhwsshbathamszbi.supabase.co/rest/v1/rpc/zertainity_staging_auth_status';
const HOST='127.0.0.1:53682';
const ORIGIN='http://'+HOST;
const CALLBACK=ORIGIN+'/callback';
const TTL=5*60*1000;
const random=()=>randomBytes(32).toString('base64url');
const nonce=/^[A-Za-z0-9_-]{43}$/;
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&nonce.test(a)&&nonce.test(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const codePattern=/^[A-Za-z0-9._~-]{1,1024}$/;
const fixtureEmail=/^(?:johanmanoj2009|zertainity)\+zertainity-workos-p33-[a-f0-9]{12,32}@gmail\.com$/;
const responseHeaders={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",'content-type':'text/plain; charset=utf-8'};
const flags=()=>({codeExchanged:false,syntheticUserMatched:false,signedJwtVerified:false,freshAuthentication:false,supabaseAccepted:false,unlinkedDenied:false,malformedTokenDenied:false,anonymousDenied:false});
const deny=r=>r.trusted&&[401,403].includes(r.status);
function valid(config){
  return config?.confirm===CLIENT&&typeof config.userId==='string'&&/^user_[A-Za-z0-9]{1,120}$/.test(config.userId)&&
    typeof config.email==='string'&&fixtureEmail.test(config.email)&&typeof config.publishableKey==='string'&&/^sb_publishable_[A-Za-z0-9_-]{20,256}$/.test(config.publishableKey);
}
async function post(fetcher,url,body,headers={},parse=true,signal){
  if(signal?.aborted)throw Error("aborted");
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12_000);
  const abortSignal=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
  try{
    const r=await fetcher(url,{method:'POST',headers:{'content-type':'application/json',accept:'application/json',...headers},body:JSON.stringify(body),redirect:'manual',signal:abortSignal});
    const trusted=!r.redirected&&r.type!=='opaqueredirect'&&!(r.status>=300&&r.status<400);
    let data=null;
    if(r.ok&&trusted&&parse){
      if(!r.body)throw Error('body');
      const reader=r.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,text='';
      try{
        for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
          if(size>128*1024){void reader.cancel().catch(()=>{});throw Error('body-size');}text+=decoder.decode(value,{stream:true});}
        data=JSON.parse(text+decoder.decode());
      }finally{reader.releaseLock();}
    }else void r.body?.cancel().catch(()=>{});
    return {ok:r.ok&&trusted,status:r.status,trusted,data};
  }finally{clearTimeout(timer);}
}
export async function verifyLoopbackExchange(config,attempt,code,{fetcher=fetch,verifyJWT,clock=Date.now,signal}){
  const result=flags();let step='configuration';
  try{
    const initial=clock();
    if(!valid(config)||typeof attempt?.verifier!=='string'||!nonce.test(attempt.verifier)||typeof code!=='string'||!codePattern.test(code)||!Number.isFinite(attempt.started)||
      !Number.isFinite(initial)||initial<attempt.started||initial-attempt.started>TTL||signal?.aborted||typeof verifyJWT!=='function')throw Error('configuration');
    step='code-exchange';
    const r=await post(fetcher,'https://api.workos.com/user_management/authenticate',{client_id:CLIENT,grant_type:'authorization_code',code,code_verifier:attempt.verifier},{},true,signal);
    const x=r.data;
    result.codeExchanged=r.ok&&typeof x?.access_token==='string'&&x.access_token.length>0&&x.access_token.length<=16384;
    result.syntheticUserMatched=result.codeExchanged&&x?.user?.id===config.userId&&x.user.email===config.email&&x.user.email_verified===true&&x.impersonator==null;
    if(!result.syntheticUserMatched)throw Error('identity');
    if(signal?.aborted)throw Error('aborted');
    step='signature';
    const c=await verifyJWT(x.access_token,{issuer:ISSUER,clientId:CLIENT,jwksUrl:JWKS,algorithms:['RS256']});
    result.signedJwtVerified=c?.iss===ISSUER&&c.client_id===CLIENT&&c.sub===config.userId&&/^session_[A-Za-z0-9]{1,120}$/.test(c.sid)&&c.act==null&&c.impersonator==null;
    if(!result.signedJwtVerified)throw Error('claims');
    step='freshness';
    const t=clock();
    result.freshAuthentication=!signal?.aborted&&Number.isFinite(t)&&t>=attempt.started&&t-attempt.started<=TTL&&
      Number.isSafeInteger(c.auth_time)&&Number.isSafeInteger(c.iat)&&Number.isSafeInteger(c.exp)&&
      c.auth_time*1000>=attempt.started-1000&&c.auth_time<=c.iat&&c.iat*1000<=t&&c.exp>c.iat&&c.exp*1000>t&&t-c.auth_time*1000<=TTL;
    if(!result.freshAuthentication)throw Error('freshness');
    step='supabase-status';
    const headers={apikey:config.publishableKey};
    const s=await post(fetcher,RPC,{}, {...headers,authorization:'Bearer '+x.access_token},true,signal);
    result.supabaseAccepted=s.ok;
    result.unlinkedDenied=s.ok&&s.data?.provider==='workos'&&s.data?.linked===false&&s.data?.canonical_id===null;
    if(!result.unlinkedDenied)throw Error('isolation');
    step='negative-controls';
    result.malformedTokenDenied=deny(await post(fetcher,RPC,{}, {...headers,authorization:'Bearer invalid-token'},false,signal));
    result.anonymousDenied=deny(await post(fetcher,RPC,{},headers,false,signal));
    if(!result.malformedTokenDenied||!result.anonymousDenied)throw Error('controls');
    return {flags:result,passed:true};
  }catch{return {flags:result,passed:false,failure:step};}
}
// Untrusted local HTTP data is not used to construct the provider URL or select
// an identity. The launch URL and state are independent random one-use values.
export function createLoopbackAttempt(config,{clock=Date.now}={}){
  if(!valid(config))throw Error('Explicit isolated staging fixture required');
  const state=random(),verifier=random(),launch=random(),created=clock();
  let launched=false,consumed=false,started=0;
  const launchPath='/start/'+launch;
  const launchUrl=ORIGIN+launchPath;
  function handle({method,host,path}){
    if(method!=='GET'||host!==HOST||typeof path!=='string'||path.length>4096||!path.startsWith('/')||path.startsWith('//')||path.includes('#'))return {kind:'denied'};
    const now=clock();if(!Number.isFinite(now)||now<created||now-created>TTL)return {kind:'denied'};
    if(path===launchPath&&!launched&&!consumed){
      launched=true;started=now;
      const u=new URL('https://api.workos.com/user_management/authorize');
      u.search=new URLSearchParams({client_id:CLIENT,response_type:'code',provider:'authkit',redirect_uri:CALLBACK,state,
        prompt:'login',max_age:'0',code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'}).toString();
      return {kind:'authorize',location:u.href};
    }
    if(path==='/done'&&consumed)return {kind:'done'};
    if(!launched||consumed||!path.startsWith('/callback?'))return {kind:'denied'};
    const u=new URL(path,ORIGIN);
    if(u.origin!==ORIGIN||u.pathname!=='/callback'||u.searchParams.getAll('state').length!==1||!equal(u.searchParams.get('state'),state))return {kind:'denied'};
    // An exact returned state consumes the attempt even for an OAuth error.
    consumed=true;
    if(u.searchParams.size!==2||u.searchParams.getAll('code').length!==1||!codePattern.test(u.searchParams.get('code')??''))return {kind:'aborted'};
    return {kind:'exchange',code:u.searchParams.get('code'),attempt:{verifier,started}};
  }
  return {launchUrl,handle};
}
export async function runLoopbackServer(config,{verifyJWT,fetcher=fetch,clock=Date.now,onLaunch=()=>{},timeoutMs=TTL}){
  const attempt=createLoopbackAttempt(config,{clock});
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>TTL)throw Error('timeout');
  return new Promise((resolve,reject)=>{
    let finished=false,timer;const controller=new AbortController();
    const finish=(result)=>{
      if(finished)return;finished=true;clearTimeout(timer);controller.abort();
      // Leave the static /done redirect available briefly; no further exchange
      // can occur because both the attempt and the server are marked finished.
      setTimeout(()=>{server.close();server.closeAllConnections();resolve(result);},500);
    };
    const server=createServer(async(req,res)=>{
      const send=(status,body='',location)=>{
        res.writeHead(status,{...responseHeaders,...(location?{location}:{})});res.end(body);
      };
      try{
        const next=attempt.handle({method:req.method,host:req.headers.host,path:req.url});
        if(next.kind==='done')return send(200,'Callback received. Return to the local terminal and wait for the final result. You may close this tab.');
        if(finished)return send(403,'Test closed.');
        if(next.kind==='authorize')return send(303,'',next.location);
        if(next.kind==='aborted'){send(303,'','/done');return finish({flags:flags(),passed:false,failure:'callback'});}
        if(next.kind!=='exchange')return send(403,'Request denied.');
        // Remove the authorization code from the browser URL immediately.
        send(303,'','/done');
        const result=await verifyLoopbackExchange(config,next.attempt,next.code,{fetcher,verifyJWT,clock,signal:controller.signal});
        finish(result);
      }catch{if(!res.headersSent)send(403,'Request denied.');finish({flags:flags(),passed:false,failure:'local-server'});}
    });
    server.requestTimeout=15_000;server.headersTimeout=5_000;server.keepAliveTimeout=1_000;
    server.once('error',()=>{clearTimeout(timer);reject(Error('Local callback listener unavailable'));});
    server.listen(53682,'127.0.0.1',()=>{
      timer=setTimeout(()=>finish({flags:flags(),passed:false,failure:'timeout'}),timeoutMs);
      try{onLaunch(attempt.launchUrl);}catch{finish({flags:flags(),passed:false,failure:'local-launch'});}
    });
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.env.CI||!process.stdin.isTTY||!process.stdout.isTTY)throw Error('Interactive local terminal only');
    const config={confirm:process.env.WORKOS_LOOPBACK_CONFIRM,userId:process.env.WORKOS_SMOKE_USER_ID,email:process.env.WORKOS_SMOKE_EMAIL,publishableKey:process.env.SUPABASE_STAGING_PUBLISHABLE_KEY};
    if(!valid(config))throw Error('fixture');
    const {verifyStagingWorkosJwt}=await import('../workos-jwt/verify.mjs');
    const result=await runLoopbackServer(config,{verifyJWT:verifyStagingWorkosJwt,onLaunch:url=>console.log('Open this private local URL on this same device using a fresh browser profile; sign in ONLY as the disposable fixture:\n'+url)});
    console.log(JSON.stringify(result,null,2));
    console.log('Operator cleanup required: revoke all sessions for the exact synthetic UID, delete that user, and remove the temporary loopback redirect after verifying the original redirect.');
    if(!result.passed)process.exitCode=1;
  }catch{console.error('Loopback staging smoke did not run. Confirm the exact staging fixture, local terminal, approved redirect and isolated dependencies.');process.exitCode=1;}
}
