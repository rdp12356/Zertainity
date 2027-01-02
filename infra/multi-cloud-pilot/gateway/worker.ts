// Live Cloudflare Worker remains dark until all three-provider release gates are
// met. No environment/config flag, client header, or public URL can open it.
// The staged route composition is independently tested in pilot-router.ts.
import {closedResponse} from "./pilot-router.ts";
export default {
  async fetch(): Promise<Response> { return closedResponse(); }
};
