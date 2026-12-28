// Server-only composition. Caller must atomically consume browser-bound state
// and recheck the canonical Supabase session before invoking this function.
// Intentionally unused by the closed application gateway until live gates pass.
import { exchangeFreshWorkos } from "../workos-fresh.ts";
import { verifyStagingWorkosJwt } from "./verify.mjs";

export function exchangeStagingWorkos(config, state, browserBinding, code) {
  return exchangeFreshWorkos(config, state, browserBinding, code, Date.now(), verifyStagingWorkosJwt);
}
