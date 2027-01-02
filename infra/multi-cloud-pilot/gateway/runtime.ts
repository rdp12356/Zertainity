// Construct per request from trusted server-side adapters. No client-supplied
// network identity, provider URL, database connection or release flags.
import {createPilotRouter,closedResponse,PILOT_ORIGIN} from "./pilot-router.ts";
import {makeDatabase,type Connect} from "./database.ts";
import {createStagingSupabaseVerifier} from "./supabase-verifier.ts";
import {createLinkAdmission} from "./link-rate-limit.ts";
import {makeSecurityOverviewDatabase} from "./security-overview.ts";

type Router = Parameters<typeof createPilotRouter>[0];
type Runtime = {
  connectGateway: Connect;
  connectSettings: Connect;
  publishableKey: string;
  network: string;
  networkKey: Uint8Array;
  pkceKey: Uint8Array;
  ingress: Router["allowIngress"];
  edgeCheck: (key:string)=>Promise<boolean>;
  release: Router["gate"];
  firebaseAdmin: Router["firebase"]["firebaseAdmin"];
  verifyWorkos: Router["workos"]["verifyJWT"];
};

export async function runStagingGateway(request:Request, runtime:Runtime):Promise<Response>{
  try {
    const {networkKey,pkceKey}=runtime;
    if(!(networkKey instanceof Uint8Array)||!(pkceKey instanceof Uint8Array)||
      networkKey.length!==32||pkceKey.length!==32||!networkKey.some(Boolean)||!pkceKey.some(Boolean)||
      networkKey.every((x,i)=>x===pkceKey[i])||runtime.connectGateway===runtime.connectSettings||
      typeof runtime.firebaseAdmin?.verifyIdToken!=="function"||typeof runtime.verifyWorkos!=="function")return closedResponse();
    const db=makeDatabase(runtime.connectGateway);
    const verifyLegacy=createStagingSupabaseVerifier(runtime.publishableKey,db.lookupSession);
    const allowRequest=createLinkAdmission({trustedNetwork:runtime.network,hmacKey:networkKey,
      edgeCheck:runtime.edgeCheck,reserve:db.reserveLinkRate});
    const common={verifyLegacy,allowRequest,challenges:db.challenges,writeApprovedLink:db.link};
    const route=createPilotRouter({
      gate:runtime.release,allowIngress:runtime.ingress,databaseProbe:db.probe,
      firebase:{...common,firebaseAdmin:runtime.firebaseAdmin},
      workos:{...common,config:{callback:PILOT_ORIGIN+"/workos/callback",pkceKey},verifyJWT:runtime.verifyWorkos},
      disconnect:{verifyLegacy,allowRequest,disconnect:db.disconnect},
      overview:{verifyLegacy,allowRequest:()=>allowRequest("complete"),read:makeSecurityOverviewDatabase(runtime.connectSettings)}
    });
    return await route(request);
  } catch {return closedResponse();}
}
