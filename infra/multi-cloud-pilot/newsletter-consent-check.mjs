import test from "node:test";
import assert from "node:assert/strict";
import {requestNewsletterConsent,applyNewsletterAction,deriveNewsletterUnsubscribeToken,createNewsletterStore} from "./newsletter-consent.ts";
const key=new Uint8Array(32).fill(7);
const email="newsletter-fixture@example.invalid";
test("explicit consent produces independent hashed confirmation and unsubscribe tokens, never auto subscribes",async()=>{
 const calls=[];let message;let generated;
 const store={request:async(...args)=>{calls.push(args);generated=args[1];return true;},confirm:async hash=>{calls.push(hash);return true;},withdraw:async hash=>{calls.push(hash);return true;}};
 assert.equal(await requestNewsletterConsent({email,consent:true},store,key,async m=>{message=m;}),"received");
 assert.equal(message.email,email);assert.notEqual(calls[0][2],message.confirmationToken);assert.notEqual(calls[0][3],message.unsubscribeToken);
 assert.equal(await deriveNewsletterUnsubscribeToken(key,generated),message.unsubscribeToken);
 await applyNewsletterAction(store,"confirm",message.confirmationToken);await applyNewsletterAction(store,"unsubscribe",message.unsubscribeToken);
 assert.equal(calls[1],calls[0][2]);assert.equal(calls[2],calls[0][3]);
});
test("no consent, real address and rejected duplicate never send",async()=>{
 let requests=0,sends=0;
 const store={request:async()=>{requests++;return false;},confirm:async()=>true,withdraw:async()=>true};
 const deliver=async()=>{sends++;};
 for(const input of [{email,consent:false},{email:"student@example.com",consent:true},{email,consent:true}])assert.equal(await requestNewsletterConsent(input,store,key,deliver),"received");
 assert.equal(requests,1);assert.equal(sends,0);
});
test("unknown/invalid token and provider errors never expose contact existence",async()=>{
 let n=0;const store={request:async()=>{throw Error("private info");},confirm:async()=>{n++;throw Error("private info");},withdraw:async()=>{n++;return false;}};
 await applyNewsletterAction(store,"confirm","invalid");assert.equal(n,0);
 assert.equal(await applyNewsletterAction(store,"confirm","a".repeat(64)),"processed");
 assert.equal(await applyNewsletterAction(store,"unsubscribe","b".repeat(64)),"processed");assert.equal(n,2);
 assert.equal(await requestNewsletterConsent({email,consent:true},store,key,async()=>{throw Error("unexpected");}),"received");
});
test("database inputs are parameterized and connections close",async()=>{
 const calls=[];let closed=0;
 const store=createNewsletterStore(()=>({connect:async()=>{},query:async(sql,args)=>{calls.push({sql,args});return {rows:[{ok:true}]};},end:async()=>{closed++;}}));
 assert.equal(await store.request(email,"00000000-0000-4000-8000-000000000411","a".repeat(64),"b".repeat(64)),true);
 await store.confirm("a".repeat(64));await store.withdraw("b".repeat(64));
 assert.equal(closed,3);assert.equal(calls[0].args[0],email);assert.ok(calls.every(c=>!c.sql.includes(email)));
});
