// Private staging HTTP boundary. The actual Worker entrypoint has no runtime
// credentials and must not construct this composition until the live release gates pass.
import { createFirebaseLinkHandler, type FirebaseLinkDependencies } from "./firebase-link-handler.ts";
import { createWorkosLinkHandler, type WorkosLinkDependencies } from "./workos-link-handler.ts";
import { createDisconnectHandler } from "./disconnect-handler.ts";
import { createSecurityOverview } from "./security-overview.ts";

export const PILOT_ORIGIN = "https://zertainity-auth-pilot.johanmanoj2009.workers.dev";
type Provider = "firebase" | "workos";
type Route = { provider: Provider | "supabase"; method: "GET" | "POST"; path: string; action: "firebase" | "workos" | "disconnect" | "overview" };
const ROUTES: readonly Route[] = [
  {provider:"firebase",method:"POST",path:"/link/firebase/start",action:"firebase"},
  {provider:"firebase",method:"POST",path:"/link/firebase/complete",action:"firebase"},
  {provider:"workos",method:"POST",path:"/link/workos/start",action:"workos"},
  {provider:"workos",method:"POST",path:"/link/workos/complete",action:"workos"},
  {provider:"workos",method:"GET",path:"/workos/callback",action:"workos"},
  {provider:"firebase",method:"POST",path:"/link/firebase/disconnect",action:"disconnect"},
  {provider:"workos",method:"POST",path:"/link/workos/disconnect",action:"disconnect"},
  {provider:"supabase",method:"POST",path:"/security/overview",action:"overview"},
];
type Gate = {
  environment: "staging";
  approvedAtMs: number;
  expiresAtMs: number;
  native: boolean;
  firebase: boolean;
  workos: boolean;
  disconnect: boolean;
  overview: boolean;
};
type Deps = {
  // Trusted server-side release attestation ONLY. No body, header, URL, or
  // browser flag can authorize a staged route. Read afresh for every request.
  gate: () => Promise<Gate | null>;
  // Edge-local trusted ingress limiter must run before any database/network work.
  allowIngress: () => Promise<boolean>;
  databaseProbe: () => Promise<boolean>;
  firebase: FirebaseLinkDependencies;
  workos: WorkosLinkDependencies;
  disconnect: Parameters<typeof createDisconnectHandler>[0];
  overview: Parameters<typeof createSecurityOverview>[0];
  now?: () => number;
};
export function closedResponse(): Response {
  return new Response("Not found",{status:404,headers:{
    "cache-control":"private, no-store","content-type":"text/plain; charset=utf-8",
    "x-content-type-options":"nosniff","referrer-policy":"no-referrer","x-frame-options":"DENY",
    "cross-origin-resource-policy":"same-origin","x-robots-tag":"noindex, nofollow"
  }});
}
function overviewResponse(status:number,data:object):Response {
  return new Response(JSON.stringify(data),{status,headers:{
    "content-type":"application/json; charset=utf-8","cache-control":"private, no-store",
    "x-content-type-options":"nosniff","referrer-policy":"no-referrer","x-frame-options":"DENY",
    "cross-origin-resource-policy":"same-origin","x-robots-tag":"noindex, nofollow"
  }});
}
function active(g:Gate|null, now:number):g is Gate {
  return g!==null&&g.environment==="staging"&&g.native===true&&Number.isSafeInteger(now)&&
    Number.isSafeInteger(g.approvedAtMs)&&Number.isSafeInteger(g.expiresAtMs)&&
    g.approvedAtMs<=now&&now<g.expiresAtMs&&g.expiresAtMs-g.approvedAtMs<=900_000;
}
export function createPilotRouter(deps:Deps) {
  const firebase=createFirebaseLinkHandler(deps.firebase);
  const workos=createWorkosLinkHandler(deps.workos);
  const disconnect=createDisconnectHandler(deps.disconnect);
  const overview=createSecurityOverview(deps.overview);
  return async (request:Request):Promise<Response>=>{
    try {
      const url=new URL(request.url);
      if(url.origin!==PILOT_ORIGIN||url.username||url.password||url.hash)return closedResponse();
      const route=ROUTES.find(x=>x.path===url.pathname&&x.method===request.method);
      if(!route||route.method==="POST"&&(url.search||request.headers.get("origin")!==PILOT_ORIGIN||
        request.headers.has("sec-fetch-site")&&request.headers.get("sec-fetch-site")!=="same-origin"))return closedResponse();
      if(route.method==="POST"&&(!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(request.headers.get("authorization")??"")||
        (request.headers.get("authorization")??"").length>16_391||(route.action==="overview"&&request.body!==null)))return closedResponse();
      if(await deps.allowIngress()!==true)return closedResponse();
      const now=deps.now??Date.now;
      const gate=await deps.gate();
      if(!active(gate,now())||(route.provider!=="supabase"&&gate[route.provider]!==true)||
        (route.action==="disconnect"&&gate.disconnect!==true)||(route.action==="overview"&&gate.overview!==true))return closedResponse();
      // The callback is a static relay, never performs a write or identity exchange.
      // All other routes require a verified least-privilege database connection.
      if(route.method==="POST"){
        if(await deps.databaseProbe()!==true||!active(gate,now()))return closedResponse();
      }
      if(route.action==="firebase")return await firebase(request);
      if(route.action==="workos")return await workos(request);
      if(route.action==="disconnect")return await disconnect(request);
      const result=await overview((request.headers.get("authorization")??"").slice(7));
      return result?overviewResponse(200,{providers:result}):overviewResponse(403,{status:"denied"});
    }catch{return closedResponse();}
  };
}
