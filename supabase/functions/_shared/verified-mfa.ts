// This helper must only be called AFTER auth.getUser(token) succeeds for the exact same token.
// Never use decoded JWT claims to authenticate a caller.
export function verifiedTokenHasAal2(token: string, userId: string): boolean {
  try {
    const parts=token.split(".");
    if(parts.length!==3 || parts[1].length>16384) return false;
    const claims=JSON.parse(atob(parts[1].replace(/-/g,"+").replace(/_/g,"/")));
    return claims.sub===userId && claims.aal==="aal2" && typeof claims.exp==="number" && claims.exp>Date.now()/1000;
  } catch { return false; }
}
export function mfaRequiredResponse(headers: Record<string,string>): Response {
  return new Response(JSON.stringify({error:"Authenticator verification required",code:"MFA_REQUIRED"}),{status:403,headers:{...headers,"Content-Type":"application/json","Cache-Control":"no-store"}});
}
