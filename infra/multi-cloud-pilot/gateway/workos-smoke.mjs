// Temporary isolated staging test only. No service role, API secret or production access.
// Configure the exact callback, publishable key, test user and gated start via bindings.
// Do not deploy to production or retain an enabled route after testing.
const ORIGIN = 'https://zertainity-workos-smoke.johanmanoj2009.workers.dev';
const CLIENT = 'client_01MASPQZ98FNZNXQ5S989QH13M';
const CALLBACK = ORIGIN + '/callback';
const SUPABASE = 'https://ukkqhhwsshbathamszbi.supabase.co/rest/v1/rpc/zertainity_staging_auth_status';
const cookiePrefix = '__Host-workos-smoke-';
const headers = {'cache-control':'no-store','referrer-policy':'same-origin','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const digest = s => crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const valid = s=>typeof s==='string'&&/^[A-Za-z0-9_-]{43}$/.test(s);
const cookie = (name,value,maxAge=300)=>cookiePrefix+name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+maxAge;
const getCookie = (r,name)=>r.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookiePrefix+name+'='))?.split('=')[1];
function result(flags,status=200){
  const h=new Headers({...headers,'content-type':'application/json; charset=utf-8'});
  h.append('set-cookie',cookie('state','',0));h.append('set-cookie',cookie('verifier','',0));
  return new Response(JSON.stringify(flags,null,2),{status,headers:h});
}
// Use a portable timeout and reject redirects without ever following them.
async function post(url,body,extra={},parse=false){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  try{
    const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json',...extra},body:JSON.stringify(body),redirect:'manual',signal:controller.signal});
    const trusted=!res.redirected&&res.type!=='opaqueredirect';
    const ok=res.ok&&trusted;
    const data=ok&&parse?await res.json():null;
    if(!ok||!parse)void res.body?.cancel().catch(()=>undefined);
    return {ok,status:res.status,data,trusted};
  }finally{clearTimeout(timer);}
}
function failureKind(error){
  if(error?.name==='AbortError'||error?.name==='TimeoutError')return 'timeout';
  if(error?.name==='SyntaxError')return 'invalid-json';
  if(error?.name==='TypeError')return 'network-or-runtime';
  return 'other';
}
export default {async fetch(req,env){
  const url=new URL(req.url);
  const expires=Number(env.EXPIRES_AT);
  if(!Number.isFinite(expires)||Date.now()>=expires||expires-Date.now()>30*60*1000)return result({denied:true,expired:true},403);
  if(url.origin!==ORIGIN) return result({denied:true},403);
  if(url.pathname==='/'&&req.method==='GET'){
    return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>WorkOS staging smoke test</title><h1>WorkOS staging smoke test</h1><p>Only the temporary synthetic test user may be used. Do not enter real credentials on this page.</p><form method="post" action="/start"><label>Temporary test gate <input name="gate" required type="password" autocomplete="off"></label><button>Start WorkOS sign-in</button></form></html>',{headers:{...headers,'content-type':'text/html; charset=utf-8'}});
  }
  if(url.pathname==='/start'&&req.method==='POST'){
    if(req.headers.get('origin')!==ORIGIN||!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')||Number(req.headers.get('content-length')||0)>1024)return result({denied:true},403);
    try {
      const reader=req.body?.getReader();if(!reader)return result({denied:true},403);
      let body='';
      try{for(;;){const chunk=await reader.read();if(chunk.done)break;body+=new TextDecoder().decode(chunk.value);if(body.length>1024){await reader.cancel();return result({denied:true},403);}}}finally{reader.releaseLock();}
      const gate=new URLSearchParams(body).get('gate');
      if(!valid(gate)||!valid(env.GATE_HASH))return result({denied:true},403);
      const hash=b64url(await digest(gate));
      // Cloudflare supports constant-time digest comparison.
      if(!crypto.subtle.timingSafeEqual(new TextEncoder().encode(hash),new TextEncoder().encode(env.GATE_HASH)))return result({denied:true},403);
      const state=random(),verifier=random();
      const auth=new URL('https://api.workos.com/user_management/authorize');
      for(const [k,v] of Object.entries({client_id:CLIENT,response_type:'code',provider:'authkit',redirect_uri:CALLBACK,state,code_challenge:b64url(await digest(verifier)),code_challenge_method:'S256',prompt:'login'}))auth.searchParams.set(k,v);
      const h=new Headers({...headers,'content-type':'text/html; charset=utf-8','referrer-policy':'no-referrer'});h.append('set-cookie',cookie('state',state));h.append('set-cookie',cookie('verifier',verifier));
      // An explicit link avoids propagating form-action 'self' through an OAuth redirect.
      const href=auth.href.replace(/&/g,'&amp;').replace(/"/g,'&quot;');
      return new Response('<!doctype html><html lang="en"><title>Continue to WorkOS</title><h1>Test gate accepted</h1><a rel="noreferrer" href="'+href+'">Continue to WorkOS sign-in</a></html>',{headers:h});
    }catch{return result({denied:true},403);}
  }
  if(url.pathname==='/callback'&&req.method==='GET'){
    const state=getCookie(req,'state'),verifier=getCookie(req,'verifier'),returned=url.searchParams.get('state'),code=url.searchParams.get('code');
    if(!valid(state)||!valid(verifier)||!valid(returned)||!crypto.subtle.timingSafeEqual(new TextEncoder().encode(state),new TextEncoder().encode(returned))||!code||code.length>2048||url.searchParams.has('error'))return result({stateVerified:false,denied:true},403);
    const flags={stateVerified:true,codeExchanged:false,syntheticUserMatched:false,signedJwtAccepted:false,unlinkedDenied:false,malformedTokenDenied:false};
    let step='exchange-request';
    try{
      const auth=await post('https://api.workos.com/user_management/authenticate',{client_id:CLIENT,grant_type:'authorization_code',code,code_verifier:verifier},{},true);
      if(!auth.ok)return result({...flags,step,exchangeStatus:auth.status},502);
      step='exchange-response';
      const token=auth.data;
      flags.codeExchanged=typeof token?.access_token==='string'&&token.access_token.length>0&&token.access_token.length<16384;
      flags.syntheticUserMatched=token?.user?.id===env.TEST_USER_ID&&token.user?.email===env.TEST_EMAIL&&token.user?.email_verified===true&&token.impersonator==null;
      if(!flags.codeExchanged||!flags.syntheticUserMatched)return result({...flags,step},403);
      const apiHeaders={apikey:env.SUPABASE_PUBLISHABLE_KEY,authorization:'Bearer '+token.access_token};
      step='supabase-verified-rpc';
      const s=await post(SUPABASE,{},apiHeaders,true);
      flags.signedJwtAccepted=s.ok;
      if(s.ok){const d=s.data;flags.unlinkedDenied=d?.provider==='workos'&&d?.linked===false&&d?.canonical_id===null;}
      step='supabase-malformed-rpc';
      const bad=await post(SUPABASE,{},{apikey:env.SUPABASE_PUBLISHABLE_KEY,authorization:'Bearer invalid-token'});
      flags.malformedTokenDenied=bad.trusted&&[401,403].includes(bad.status);
      if(flags.signedJwtAccepted&&flags.unlinkedDenied&&flags.malformedTokenDenied)return result(flags);
      return result({...flags,step,supabaseStatus:s.status,malformedStatus:bad.status},502);
    }catch(e){return result({...flags,step,failure:failureKind(e)},502);}
  }
  return result({denied:true},404);
}};
