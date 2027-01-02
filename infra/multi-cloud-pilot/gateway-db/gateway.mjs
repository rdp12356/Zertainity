import {stagingConnections} from "./connect.mjs";
import {verifyStagingWorkosJwt} from "../workos-jwt/verify.mjs";
import {runStagingGateway} from "../gateway/runtime.ts";
import {closedResponse} from "../gateway/pilot-router.ts";

// Called only by the trusted staging entry with request-scoped server adapters.
export async function handleBoundGateway(request,bindings,adapters){
  try{
    const connections=stagingConnections(bindings.AUTH_GATEWAY_DB,bindings.AUTH_SETTINGS_DB);
    return await runStagingGateway(request,{...adapters,...connections,verifyWorkos:verifyStagingWorkosJwt});
  }catch{return closedResponse();}
}
