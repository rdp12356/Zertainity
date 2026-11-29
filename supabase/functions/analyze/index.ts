import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeadersFor } from "../_shared/cors.ts";

// Legacy stub endpoint: student academic & RIASEC analysis runs deterministically
// client-side in src/analysis_engine/engine.ts, and narrative explanations are
// served by the `explain-analysis` Edge Function.
serve(async (request) => {
  const headers = {
    ...corsHeadersFor(request.headers.get("origin")),
    "Content-Type": "application/json",
  };
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers });
  }
  return new Response(
    JSON.stringify({
      success: false,
      error: "Endpoint deprecated. Academic analysis runs client-side; use explain-analysis for AI narration.",
    }),
    { status: 410, headers }
  );
});
