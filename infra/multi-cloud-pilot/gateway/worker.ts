// Phase 4: intentionally closed. Do not expose provider or account endpoints
// before live token validation, session revocation, and callback tests pass.
export default {
  async fetch(): Promise<Response> {
    return new Response("Not found", {status:404,headers:{
      "cache-control":"no-store","content-type":"text/plain; charset=utf-8",
      "x-content-type-options":"nosniff","referrer-policy":"no-referrer"
    }});
  }
};
