import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit, getTrustedClientIp } from '../_shared/rate-limit.ts';

const MAX_ANALYSIS_BYTES = 24 * 1024; // 24 KB serialized JSON budget

serve(async (request) => {
  const headers = { ...corsHeadersFor(request.headers.get("origin")), "Content-Type": "application/json" };
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ success: false, error: "Method not allowed. Use POST." }), { status: 405, headers });
  }

  let body: { analysis?: unknown };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ success: false, error: "Invalid JSON body" }), { status: 400, headers });
  }

  if (!body?.analysis || typeof body.analysis !== "object" || Array.isArray(body.analysis)) {
    return new Response(JSON.stringify({ success: false, error: "A calculated analysis object is required." }), { status: 422, headers });
  }

  const serializedAnalysis = JSON.stringify(body.analysis);
  if (serializedAnalysis.length > MAX_ANALYSIS_BYTES) {
    return new Response(JSON.stringify({ success: false, error: "Analysis payload exceeds maximum allowed size." }), { status: 413, headers });
  }

  const supabaseAdmin = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );
  const clientIp = getTrustedClientIp(request);
  const rl = await checkRateLimit(supabaseAdmin, clientIp, "explain-analysis", 15, 60);
  if (!rl.allowed) {
    return new Response(JSON.stringify({ success: false, error: rl.error ?? "Too many requests" }), { status: rl.statusCode, headers });
  }

  const apiKey = Deno.env.get("OPENROUTER_KEY_1");
  if (!apiKey) {
    return new Response(JSON.stringify({ success: false, error: "AI narration is not configured. Calculated analysis remains available." }), { status: 503, headers });
  }

  const prompt =
    "Explain the supplied Zertainity analysis in clear, supportive language. Do not recalculate, add facts, predict outcomes, call a career guaranteed/best, or infer missing data. Refer only to the calculated fields, warnings, and methodology. Provide a concise executive summary, strengths, development focus, and why the top compatibility matches align. Analysis JSON:\n" +
    serializedAnalysis;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        messages: [
          { role: "system", content: "You are a careful educational report narrator. Calculations are already verified and must never be changed." },
          { role: "user", content: prompt },
        ],
        temperature: 0.2,
        max_tokens: 700,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return new Response(JSON.stringify({ success: false, error: "AI narration provider failed." }), { status: 502, headers });
    }
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const rawNarrative = payload.choices?.[0]?.message?.content;
    const narrative = typeof rawNarrative === "string" ? rawNarrative.trim() : "";
    if (!narrative) {
      return new Response(JSON.stringify({ success: false, error: "AI narration provider returned no content." }), { status: 502, headers });
    }
    return new Response(JSON.stringify({ success: true, narrative }), { status: 200, headers });
  } catch {
    return new Response(JSON.stringify({ success: false, error: "AI narration provider is unavailable." }), { status: 502, headers });
  } finally {
    clearTimeout(timeout);
  }
});
