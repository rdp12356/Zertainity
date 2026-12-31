// Sandbox payload validation only. Never dispatches a real message.
import {pathToFileURL} from 'node:url';
import {buildProviderRequest,validateEmail} from './email-providers.mjs';
import {mailjetPreflight} from './mailjet-preflight.mjs';
const fixture=Object.freeze({jobId:'00000000-0000-4000-8000-000000003201',to:'router@example.invalid',
 kind:'transactional',subject:'[TEST] Zertainity Mailjet sandbox',text:'Synthetic fixture only',html:'<p>Synthetic fixture only</p>'});
export async function mailjetSandbox({key,secret,transport}={}){
 try{
  const preflight=await mailjetPreflight({key,secret,transport});
  if(preflight.auth!=='verified'||preflight.domain!=='record-found'||!preflight.spf||!preflight.dkim)return 'preflight-blocked';
  const request=buildProviderRequest('mailjet',validateEmail(fixture),{key,secret});
  if(!request||request.url!=='https://api.mailjet.com/v3.1/send')return 'denied';
  // Hard-coded true at the last possible point. No input or env flag can turn it off.
  const body=JSON.stringify({...JSON.parse(request.body),SandboxMode:true});
  const response=await transport(request.url,{method:'POST',headers:request.headers,body,redirect:'error',signal:AbortSignal.timeout(8000)});
  if(response.status!==200||!response.body){if(response.body)await response.body.cancel().catch(()=>undefined);return 'rejected-or-unavailable';}
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,raw='';
  try{
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;if(size>16384)return 'unexpected-response';
    raw+=decoder.decode(value,{stream:true});
   }
   raw+=decoder.decode();
  }finally{void reader.cancel().catch(()=>undefined);}
  const parsed=JSON.parse(raw),m=parsed.Messages?.[0],recipient=m?.To?.[0];
  if(parsed.Messages?.length!==1||m?.Status!=='success'||m.To?.length!==1||recipient?.Email!==fixture.to||
   (m.Cc&&(!Array.isArray(m.Cc)||m.Cc.length))||(m.Bcc&&(!Array.isArray(m.Bcc)||m.Bcc.length))||
   ![undefined,''].includes(recipient.MessageUUID)||![undefined,0,'0'].includes(recipient.MessageID))return 'unexpected-response';
  return 'sandbox-validated';
 }catch{return 'unavailable';}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await mailjetSandbox({key:process.env.ZERTAINITY_STAGING_EMAIL_MAILJET_TRANSACTIONAL_KEY,
  secret:process.env.ZERTAINITY_STAGING_EMAIL_MAILJET_TRANSACTIONAL_SECRET,transport:fetch});
 console.log(JSON.stringify({mailjetSandbox:result}));
 if(result!=='sandbox-validated')process.exitCode=1;
}
