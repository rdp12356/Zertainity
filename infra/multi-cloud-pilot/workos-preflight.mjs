// Staging-only, keyless network diagnostics. No genuine authorization code,
// identity, credential, email, key material or token is ever logged.
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const CLIENT='client_01MASPQZ98FNZNXQ5S989QH13M';
const ISSUER='https://api.workos.com/user_management/'+CLIENT;
const JWKS='https://api.workos.com/sso/jwks/'+CLIENT;
const DISCOVERY=ISSUER+'/.well-known/openid-configuration';
const EXCHANGE='https://api.workos.com/user_management/authenticate';
const records=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const b64=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]+$/.test(s);
const boundedJson=async(response)=>{
  if(!response.headers.get('content-type')?.toLowerCase().includes('application/json'))throw Error('content-type');
  if(!response.body)throw Error('body');
  const reader=response.body.getReader();let size=0;const chunks=[];
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>64*1024){void reader.cancel().catch(()=>{});throw Error('size');}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
};
async function request(fetcher,url,options={},parse=true){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10_000);
  try{
    const res=await fetcher(url,{...options,redirect:'manual',signal:controller.signal,headers:{accept:'application/json',...options.headers}});
    if(res.redirected||res.type==='opaqueredirect'||res.status>=300&&res.status<400){
      void res.body?.cancel().catch(()=>{});return {status:res.status,trusted:false,data:null};
    }
    const data=parse&&res.ok?await boundedJson(res):null;
    if(!parse||!res.ok)void res.body?.cancel().catch(()=>{});
    return {status:res.status,trusted:true,data};
  }finally{clearTimeout(timer);}
}
function rsaKeys(value){
  if(!records(value)||!Array.isArray(value.keys)||value.keys.length>32)return false;
  const seen=new Set();let usable=0;
  for(const k of value.keys){
    if(!records(k)||typeof k.kid!=='string'||!k.kid||k.kid.length>128||seen.has(k.kid))return false;
    seen.add(k.kid);
    if(['d','p','q','dp','dq','qi','oth','k'].some(field=>Object.hasOwn(k,field)))return false;
    if(k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig')&&
       b64(k.n)&&Buffer.from(k.n,'base64url').length>=256&&Buffer.from(k.n,'base64url').length<=1024&&
       b64(k.e)&&Buffer.from(k.e,'base64url').length>=1&&Buffer.from(k.e,'base64url').length<=8)usable++;
  }
  return usable>0;
}
const category=e=>e?.name==='AbortError'||e?.name==='TimeoutError'?'timeout':e?.name==='TypeError'?'network-or-runtime':'malformed-response';
export async function runWorkosPreflight({confirm,fetcher=fetch}){
  if(confirm!==CLIENT)throw Error('Explicit staging client confirmation required');
  const flags={discoveryReachable:false,issuerMatches:false,jwksMatches:false,jwksReachable:false,signingKeyAvailable:false,exchangeReachable:false,invalidCodeRejected:false};
  const diagnostics={discovery:null,jwks:null,exchange:null};
  try{
    const d=await request(fetcher,DISCOVERY);
    diagnostics.discovery={status:d.status,trusted:d.trusted};
    flags.discoveryReachable=d.trusted&&d.status===200;
    flags.issuerMatches=flags.discoveryReachable&&d.data?.issuer===ISSUER;
    flags.jwksMatches=flags.discoveryReachable&&d.data?.jwks_uri===JWKS;
  }catch(e){diagnostics.discovery={failure:category(e)};}
  // Never follow a URL from discovery; the endpoint is pinned independently.
  try{
    const j=await request(fetcher,JWKS);
    diagnostics.jwks={status:j.status,trusted:j.trusted};
    flags.jwksReachable=j.trusted&&j.status===200;
    flags.signingKeyAvailable=flags.jwksReachable&&rsaKeys(j.data);
  }catch(e){diagnostics.jwks={failure:category(e)};}
  try{
    const code='zertainity-invalid-probe-'+randomBytes(24).toString('hex');
    const verifier=randomBytes(32).toString('base64url');
    const e=await request(fetcher,EXCHANGE,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({client_id:CLIENT,grant_type:'authorization_code',code,code_verifier:verifier})},false);
    diagnostics.exchange={status:e.status,trusted:e.trusted};
    flags.exchangeReachable=e.trusted&&e.status>=200&&e.status<600;
    // This demonstrates an HTTP rejection, not that the provider accepted PKCE
    // or issued a token. Throttling, 403, 5xx, 2xx and redirects are not a pass.
    flags.invalidCodeRejected=e.trusted&&[400,401].includes(e.status);
  }catch(e){diagnostics.exchange={failure:category(e)};}
  return {flags,diagnostics,passed:Object.values(flags).every(Boolean)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const result=await runWorkosPreflight({confirm:process.env.WORKOS_PREFLIGHT_CONFIRM});
    console.log(JSON.stringify(result,null,2));
    if(!result.passed)process.exitCode=1;
  }catch{console.error('WorkOS staging preflight rejected its configuration.');process.exitCode=1;}
}
