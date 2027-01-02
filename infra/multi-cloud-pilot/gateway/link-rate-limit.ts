// Staging-only composition. Never derive trustedNetwork from JSON, X-Forwarded-For,
// cookies or an arbitrary HTTP header. A reviewed ingress must supply an already
// normalized verified network identity. No raw network value is sent to storage.
type Operation="start"|"complete";
type Scope="link-start"|"link-complete";
type Limits={trustedNetwork:string;hmacKey:Uint8Array;edgeCheck:(key:string)=>Promise<boolean>;reserve:(scope:Scope,key:string)=>Promise<boolean>};
export function createLinkAdmission(deps:Limits){
  return async (operation:Operation):Promise<boolean>=>{
    if((operation!=="start"&&operation!=="complete")||typeof deps.trustedNetwork!=="string"||!deps.trustedNetwork||deps.trustedNetwork.length>128||!/^[-A-Za-z0-9:./]+$/.test(deps.trustedNetwork)||!(deps.hmacKey instanceof Uint8Array)||deps.hmacKey.byteLength!==32)return false;
    try{
      const scope:Scope=operation==="start"?"link-start":"link-complete";
      const key=await crypto.subtle.importKey("raw",Uint8Array.from(deps.hmacKey),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
      const mac=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode("zertainity-staging-link-rate-v1:"+scope+":"+deps.trustedNetwork)));
      const network=Array.from(mac,b=>b.toString(16).padStart(2,"0")).join("");
      // The edge limit is approximate and location-local. Never treat it as
      // an exact worldwide counter. The private SQL reservation is authoritative.
      if(await deps.edgeCheck(scope+":"+network)!==true)return false;
      return await deps.reserve(scope,network)===true;
    }catch{return false;}
  };
}
