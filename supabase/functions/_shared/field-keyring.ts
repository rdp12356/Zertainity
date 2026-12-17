// Server-side field encryption primitive. Requires externally managed keys.
// Do not call until the owning row has been authorized by a trusted server.
const MAX_BYTES=1024*1024;
const encoder=new TextEncoder();
const hex=(b:Uint8Array)=>Array.from(b,n=>n.toString(16).padStart(2,"0")).join("");
function bytes(s:unknown, expected?:number):Uint8Array<ArrayBuffer>{
  if(typeof s!=="string"||s.length%2!==0||s.length>(MAX_BYTES+16)*2||!s.length||!/^[a-f0-9]+$/.test(s)||(expected!==undefined&&s.length!==expected*2))throw new Error("Invalid encrypted data");
  const b=new Uint8Array(s.length/2);
  for(let i=0;i<b.length;i++)b[i]=parseInt(s.slice(i*2,i*2+2),16);
  return b;
}
type Context={table:string;recordId:string;field:string;ownerId:string};
export type EncryptedField={v:1;kid:string;iv:string;ct:string};
function aad(context:Context,kid:string):Uint8Array<ArrayBuffer>{
  const parts=[context.table,context.recordId,context.field,context.ownerId,kid];
  if(parts.some(p=>typeof p!=="string"||!p.length||p.length>256))throw new Error("Invalid encryption context");
  return encoder.encode(JSON.stringify(["zertainity-field",1,...parts]));
}
function validKid(k:string){return /^[a-zA-Z0-9_-]{1,64}$/.test(k);}
export async function createFieldKeyring(activeId:string, keyMaterial:Readonly<Record<string,string>>) {
  if(!validKid(activeId)||!Object.hasOwn(keyMaterial,activeId)||Object.keys(keyMaterial).length>16)throw new Error("Invalid key configuration");
  const keys=new Map<string,CryptoKey>();
  for(const [kid,value] of Object.entries(keyMaterial)){
    if(!validKid(kid))throw new Error("Invalid key version");
    const raw=bytes(value,32);
    try{keys.set(kid,await crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt","decrypt"]));}
    finally{raw.fill(0);}
  }
  async function encrypt(value:unknown,context:Context):Promise<EncryptedField>{
    const raw=encoder.encode(JSON.stringify(value));
    try {
      if(raw.length>MAX_BYTES)throw new Error("Field too large");
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const ct=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad(context,activeId),tagLength:128},keys.get(activeId)!,raw);
      return {v:1,kid:activeId,iv:hex(iv),ct:hex(new Uint8Array(ct))};
    }finally{raw.fill(0);}
  }
  async function decrypt(envelope:EncryptedField,context:Context):Promise<unknown>{
    if(!envelope||envelope.v!==1||!validKid(envelope.kid))throw new Error("Unsupported encrypted field");
    const key=keys.get(envelope.kid);
    if(!key)throw new Error("Unknown encryption key version");
    const iv=bytes(envelope.iv,12),ct=bytes(envelope.ct);
    if(ct.length<16)throw new Error("Invalid encrypted field");
    const plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:aad(context,envelope.kid),tagLength:128},key,ct));
    try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(plain));}finally{plain.fill(0);}
  }
  async function rotate(envelope:EncryptedField,context:Context):Promise<EncryptedField>{
    // Authenticate even current-version envelopes before returning them.
    const value=await decrypt(envelope,context);
    return envelope.kid===activeId?envelope:encrypt(value,context);
  }
  return {encrypt,decrypt,rotate};
}
