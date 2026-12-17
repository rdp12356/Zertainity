import test from "node:test";
import assert from "node:assert/strict";
import { readBoundedJson, RequestBodyError } from "../supabase/functions/_shared/bounded-json.ts";
import { newImpersonationToken, hashImpersonationToken } from "../supabase/functions/_shared/impersonation-token.ts";

const request = (body, headers={}) => new Request("https://example.invalid", {method:"POST",body,headers});
const rejectsStatus = (promise,status) => assert.rejects(promise, e=>e instanceof RequestBodyError && e.status===status);
test("valid JSON",async()=>assert.deepEqual(await readBoundedJson(request('{"ok":true}'),20),{ok:true}));
test("reject malformed and empty JSON",async()=>{
  await rejectsStatus(readBoundedJson(request("{"),10),400);
  await rejectsStatus(readBoundedJson(request(""),10),400);
});
test("reject oversized declared and actual bytes",async()=>{
  await rejectsStatus(readBoundedJson(request("{}",{"content-length":"100"}),10),413);
  await rejectsStatus(readBoundedJson(request('"😀"'),5),413);
});
test("reject invalid length",async()=>rejectsStatus(readBoundedJson(request("{}",{"content-length":"-1"}),10),400));
test("chunked UTF-8 and cancellation at byte cap",async()=>{
  const bytes=new TextEncoder().encode('"😀"');
  let i=0;
  const chunks=new ReadableStream({pull(c){if(i<bytes.length)c.enqueue(bytes.slice(i,i+1));else c.close();i++;}});
  const req=new Request("https://example.invalid",{method:"POST",body:chunks,duplex:"half"});
  assert.equal(await readBoundedJson(req,6),"😀");
  let cancelled=false;
  const big=new ReadableStream({pull(c){c.enqueue(new Uint8Array(8));},cancel(){cancelled=true;}});
  await rejectsStatus(readBoundedJson(new Request("https://example.invalid",{method:"POST",body:big,duplex:"half"}),10),413);
  assert.equal(cancelled,true);
});
test("impersonation tokens are random, formatted and hashed",async()=>{
  const a=newImpersonationToken(),b=newImpersonationToken();
  assert.match(a,/^[a-f0-9]{64}$/);assert.notEqual(a,b);
  assert.match(await hashImpersonationToken(a),/^[a-f0-9]{64}$/);
  assert.notEqual(await hashImpersonationToken(a),a);
  assert.equal(await hashImpersonationToken("abc"),"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

import { encryptExport, decryptExport } from "../src/lib/encryptedExport.ts";
const passphrase="local-test-only sufficiently long passphrase";
test("AES-256-GCM export round trip and independent random salt/IV",async()=>{
  const data={student:{name:"Synthetic student",marks:[89,92]},unicode:"സുരക്ഷ"};
  const a=await encryptExport(data,passphrase), b=await encryptExport(data,passphrase);
  const x=JSON.parse(a),y=JSON.parse(b);
  assert.equal(x.algorithm,"AES-256-GCM");assert.equal(x.salt.length,32);assert.equal(x.iv.length,24);
  assert.notEqual(x.salt,y.salt);assert.notEqual(x.iv,y.iv);assert.notEqual(x.ciphertext,y.ciphertext);
  assert.ok(!a.includes("Synthetic student"));assert.deepEqual(await decryptExport(a,passphrase),data);
});
test("AES-GCM rejects wrong passphrase and tampered authentication tag",async()=>{
  const data=await encryptExport({synthetic:true},passphrase);
  await assert.rejects(decryptExport(data,"different long passphrase"));
  const altered=JSON.parse(data);altered.ciphertext=altered.ciphertext.slice(0,-1)+(altered.ciphertext.endsWith("0")?"1":"0");
  await assert.rejects(decryptExport(JSON.stringify(altered),passphrase));
});
test("encrypted export rejects unsupported parameters and weak passphrase",async()=>{
  await assert.rejects(encryptExport({},"short"));
  const data=JSON.parse(await encryptExport({},passphrase));data.iterations=1;
  await assert.rejects(decryptExport(JSON.stringify(data),passphrase));
});
test("AES-256-GCM Web Crypto known answer vector, empty plaintext",async()=>{
  const key=await crypto.subtle.importKey("raw",new Uint8Array(32),"AES-GCM",false,["encrypt"]);
  const tag=await crypto.subtle.encrypt({name:"AES-GCM",iv:new Uint8Array(12),tagLength:128},key,new Uint8Array());
  assert.equal(Buffer.from(tag).toString("hex"),"530f8afbc74536b9a963b4f1c4cb738b");
});

import { verifiedTokenHasAal2 } from "../supabase/functions/_shared/verified-mfa.ts";
test("verified-token MFA claims fail closed for wrong user, AAL1, expired and malformed tokens",()=>{
  const claims={sub:"synthetic-user",aal:"aal2",exp:Math.floor(Date.now()/1000)+60};
  const token=(c)=>"header."+Buffer.from(JSON.stringify(c)).toString("base64url")+".signature";
  assert.equal(verifiedTokenHasAal2(token(claims),claims.sub),true);
  assert.equal(verifiedTokenHasAal2(token({...claims,aal:"aal1"}),claims.sub),false);
  assert.equal(verifiedTokenHasAal2(token(claims),"different-user"),false);
  assert.equal(verifiedTokenHasAal2(token({...claims,exp:1}),claims.sub),false);
  assert.equal(verifiedTokenHasAal2("malformed",claims.sub),false);
});

import { createFieldKeyring } from "../supabase/functions/_shared/field-keyring.ts";
test("field encryption authenticates the record and rotates old key versions",async()=>{
 const a=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
 const b=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
 const context={table:"synthetic",recordId:"record-1",field:"private-data",ownerId:"student-1"};
 const old=await createFieldKeyring("v1",{v1:a});
 const value={marks:[75,90],text:"synthetic"};
 const encrypted=await old.encrypt(value,context);
 const keyring=await createFieldKeyring("v2",{v1:a,v2:b});
 assert.deepEqual(await keyring.decrypt(encrypted,context),value);
 await assert.rejects(keyring.decrypt(encrypted,{...context,ownerId:"student-2"}));
 await assert.rejects(keyring.decrypt(encrypted,{...context,recordId:"record-2"}));
 const rotated=await keyring.rotate(encrypted,context);
 assert.equal(rotated.kid,"v2");assert.notEqual(rotated.iv,encrypted.iv);
 const current=await createFieldKeyring("v2",{v2:b});
 assert.deepEqual(await current.decrypt(rotated,context),value);
 await assert.rejects(current.decrypt(encrypted,context));
 await assert.rejects(createFieldKeyring("v1",{v1:"0000"}));
});
