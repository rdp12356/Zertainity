// Staging-only request builders. No default network transport or secret source.
// All endpoints are fixed; caller data cannot select a host, sender, or recipient list.
export const PROVIDERS = Object.freeze([
  {id:'sendpulse',day:400,month:12000,hour:50,newsletter:false},
  {id:'brevo',day:300,month:9000,hour:300,newsletter:false},
  {id:'mailjet',day:200,month:6000,hour:200,newsletter:false,contacts:1000},
  {id:'mailtrap',day:150,month:4000,hour:150,newsletter:true},
  {id:'resend',day:100,month:3000,hour:100,newsletter:false},
  {id:'mailgun',day:100,month:3000,hour:100,newsletter:false},
  {id:'smtp2go',day:200,month:1000,hour:25,newsletter:false},
  {id:'plunk',day:100,month:1000,hour:100,newsletter:false},
  {id:'mailersend',day:100,month:500,hour:100,newsletter:false},
  {id:'postmark',day:100,month:100,hour:100,newsletter:true},
  {id:'elasticemail',day:100,month:3000,hour:100,newsletter:true,contacts:1000},
  {id:'loops',day:200,month:4000,hour:100,newsletter:false,contacts:1000},
  {id:'onesignal',day:400,month:10000,hour:100,newsletter:true,newsletterOnly:true},
].map(Object.freeze));
const fixture=/^[a-z0-9][a-z0-9._+-]{0,100}@example\.invalid$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const token=/^[A-Za-z0-9._~+\/-]{1,1024}={0,2}$/;
const clean=(s,max)=>typeof s==='string'&&s.length>0&&s.length<=max&&!/[\x00-\x1f\x7f]/.test(s);
const secret=s=>typeof s==='string'&&token.test(s);
const b64=s=>btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const basic=(a,b)=>'Basic '+b64(a+':'+b);
const json=(url,headers,payload)=>({url,headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(payload)});
const bearer=k=>({Authorization:'Bearer '+k});
const id=s=>typeof s==='string'&&s.length>0&&s.length<=512&&!/[\x00-\x20\x7f]/.test(s)?s:null;
export function validateEmail(input){
  if(!input||typeof input.jobId!=='string'||typeof input.to!=='string'||!uuid.test(input.jobId)||!fixture.test(input.to)||!['transactional','newsletter'].includes(input.kind)||
    !clean(input.subject,120)||!input.subject.startsWith('[TEST] Zertainity')||
    typeof input.text!=='string'||!input.text.trim()||input.text.length>6000||input.text.includes('\x00')||
    typeof input.html!=='string'||input.html.length>12000||input.html.includes('\x00')) return null;
  // No arbitrary user-supplied URLs, headers or real OTPs; these are synthetic test samples.
  if(!input.text.includes('Synthetic fixture only')||!input.html.includes('Synthetic fixture only'))return null;
  const unsubscribe=input.kind==='newsletter'?'https://example.invalid/unsubscribe/'+input.jobId:null;
  // Central unsubscribe is a stub for test fixtures only. Existing consent-generation
  // token flow remains authoritative; real newsletter wiring is intentionally blocked.
  return Object.freeze({jobId:input.jobId,to:input.to,kind:input.kind,subject:input.subject,
    text:input.text+(unsubscribe?'\nUnsubscribe: '+unsubscribe:''),html:input.html+(unsubscribe?'<p>Unsubscribe: '+unsubscribe+'</p>':''),unsubscribe});
}
export async function messageDigest(m){
  const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([m.jobId,m.to,m.kind,m.subject,m.text,m.html])));
  return Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
}
export function buildProviderRequest(provider,m,c){
  const p=PROVIDERS.find(x=>x.id===provider);
  if(!p||!m||!fixture.test(m.to)||!uuid.test(m.jobId)||!['transactional','newsletter'].includes(m.kind)||
    !clean(m.subject,120)||!m.subject.startsWith('[TEST] Zertainity')||typeof m.text!=='string'||typeof m.html!=='string'||
    m.text.length>6300||m.html.length>12300||!m.text.includes('Synthetic fixture only')||!m.html.includes('Synthetic fixture only')||
    (m.kind==='newsletter'&&(!p.newsletter||m.unsubscribe!=='https://example.invalid/unsubscribe/'+m.jobId))||
    (m.kind==='transactional'&&(m.unsubscribe!==null||p.newsletterOnly))||!c||!secret(c.key))return null;
  const {to,subject,text,html,kind,jobId}=m;
  const email=kind==='newsletter'?'newsletter@zertainity.in':'noreply@zertainity.in';
  const name=kind==='newsletter'?'Zertainity Updates':'Zertainity';
  const from=name+' <'+email+'>';
  const unsub=kind==='newsletter'?{'List-Unsubscribe':'<'+m.unsubscribe+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}:{};
  const address={email,name},recipient={email:to};
  switch(provider){
    case 'sendpulse':return json('https://api.sendpulse.com/smtp/emails',bearer(c.key),{email:{html:b64(html),text,subject,from:address,to:[recipient]}});
    case 'brevo':return json('https://api.brevo.com/v3/smtp/email',{'api-key':c.key},{sender:address,to:[recipient],subject,textContent:text,htmlContent:html});
    case 'mailjet':return secret(c.secret)?json('https://api.mailjet.com/v3.1/send',{Authorization:basic(c.key,c.secret)},{Messages:[{From:{Email:email,Name:name},To:[{Email:to}],Subject:subject,TextPart:text,HTMLPart:html,TrackOpens:'disabled',TrackClicks:'disabled',CustomID:jobId}]}):null;
    case 'mailtrap':return json(kind==='newsletter'?'https://bulk.api.mailtrap.io/api/send':'https://send.api.mailtrap.io/api/send',bearer(c.key),{from:address,to:[recipient],subject,text,html,...(kind==='newsletter'?{headers:unsub}:{})});
    case 'resend':return json('https://api.resend.com/emails',{...bearer(c.key),'Idempotency-Key':'zertainity-pilot-'+jobId},{from,to:[to],subject,text,html});
    case 'mailgun':{
      if(!['zertainity.in','mail.zertainity.in','staging-mail.zertainity.in'].includes(c.domain)||!['us','eu'].includes(c.region))return null;
      const body=new FormData();for(const [k,v] of Object.entries({from,to,subject,text,html,'o:tracking':'no','o:tracking-clicks':'no','o:tracking-opens':'no'}))body.append(k,v);
      return {url:'https://'+(c.region==='eu'?'api.eu.mailgun.net':'api.mailgun.net')+'/v3/'+c.domain+'/messages',headers:{Authorization:basic('api',c.key)},body};
    }
    case 'smtp2go':return json('https://api.smtp2go.com/v3/email/send',{'X-Smtp2go-Api-Key':c.key},{sender:from,to:[to],subject,text_body:text,html_body:html});
    case 'plunk':return json('https://next-api.useplunk.com/v1/send',bearer(c.key),{from:email,to,subject,body:html,name});
    case 'mailersend':return json('https://api.mailersend.com/v1/email',bearer(c.key),{from:address,to:[recipient],subject,text,html});
    case 'postmark':return json('https://api.postmarkapp.com/email',{'X-Postmark-Server-Token':c.key},{From:from,To:to,Subject:subject,TextBody:text+(kind==='newsletter'?'\n{{{ pm:unsubscribe }}}':''),HtmlBody:html+(kind==='newsletter'?'<p>{{{ pm:unsubscribe }}}</p>':''),TrackOpens:false,TrackLinks:'None',MessageStream:kind==='newsletter'?'broadcast':'outbound',Headers:Object.entries(unsub).map(([Name,Value])=>({Name,Value}))});
    case 'elasticemail':return json('https://api.elasticemail.com/v5/emails'+(kind==='transactional'?'/transactional':''),{'X-Auth-Token':c.key,'Idempotency-Key':jobId},{Recipients:kind==='transactional'?{To:[to]}:[{Email:to}],Content:{From:from,Subject:subject,Body:[{ContentType:'Html',Content:html},{ContentType:'PlainText',Content:text}],Headers:Object.entries(unsub).map(([Name,Value])=>({Name,Value}))},Options:{TrackOpens:false,TrackClicks:false}});
    // Only a pre-reviewed staging transactional template; never add auth recipients to a marketing audience.
    case 'loops':return typeof c.template==='string'&&/^[a-z0-9]{16,64}$/.test(c.template)?json('https://app.loops.so/api/v1/transactional',{...bearer(c.key),'Idempotency-Key':jobId},{email:to,transactionalId:c.template,addToAudience:false,dataVariables:{subject,bodyText:text,sender:email}}):null;
    // Direct targeting creates a subscription, so only consent-checked newsletter jobs may use this route.
    case 'onesignal':return typeof c.appId==='string'&&uuid.test(c.appId)?json('https://api.onesignal.com/notifications?c=email',{Authorization:'Key '+c.key},{app_id:c.appId,email_to:[to],target_channel:'email',email_subject:subject,email_body:html+'<p><a href="[unsubscribe_url]">Unsubscribe</a></p>',email_from_name:name,email_from_address:email,include_unsubscribed:false,disable_email_click_tracking:true,idempotency_key:jobId}):null;
    default:return null;
  }
}
// Only explicit transport authentication rejection is eligible for cross-provider
// failover. Rate limit, 5xx, malformed success, timeout and recipient errors are
// all ambiguous/terminal for this job. Never return raw provider errors.
export async function sendPrepared(provider,request,transport){
  if(!request||typeof transport!=='function')return {status:'unknown'};
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  try{
    const r=await transport(request.url,{method:'POST',headers:request.headers,body:request.body,redirect:'manual',signal:controller.signal});
    if(r.status===401)return {status:'rejected'};
    if(!r.ok)return {status:'unknown'};
    let receipt=null;
    if(provider==='mailersend'){
      if(r.status===202)receipt=id(r.headers.get('x-message-id'));
    }else{
      const raw=await r.text();if(raw.length>32768)return {status:'unknown'};
      const j=JSON.parse(raw);
      switch(provider){
        case 'sendpulse':receipt=j.result===true?id(j.id):null;break;
        case 'brevo':receipt=id(j.messageId);break;
        case 'mailjet':receipt=j.Messages?.length===1&&j.Messages[0].Status==='success'&&j.Messages[0].To?.length===1?id(j.Messages[0].To[0].MessageUUID):null;break;
        case 'mailtrap':receipt=j.success===true&&j.message_ids?.length===1?id(j.message_ids[0]):null;break;
        case 'resend':case 'mailgun':receipt=id(j.id);break;
        case 'smtp2go':receipt=j.data?.succeeded===1&&j.data?.failed===0?id(j.data.email_id):null;break;
        case 'plunk':receipt=j.success===true&&j.data?.emails?.length===1&&j.data.emails[0].status==='queued'?id(j.data.emails[0].email):null;break;
        case 'postmark':receipt=j.ErrorCode===0?id(j.MessageID):null;break;
        case 'elasticemail':receipt=j.state==='Pending'?id(j.data?.TransactionId):null;break;
        case 'loops':receipt=j.success===true?id(j.emailId):null;break;
        case 'onesignal':receipt=!j.errors&&!j.warnings?id(j.id):null;break;
      }
    }
    return receipt?{status:'accepted',receipt}:{status:'unknown'};
  }catch{return {status:'unknown'};}finally{clearTimeout(timer);}
}
