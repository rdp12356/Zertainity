import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeadersFor } from '../_shared/cors.ts';


serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get("origin"));
  // Handle CORS preflight request
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const reqId = crypto.randomUUID().substring(0, 8);
  console.log(`[${reqId}] PDF Generator Edge Function triggered.`);

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed. Use POST." }),
      {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }

  // The PDF_SERVICE_SECRET is server-to-server only, never sent by browsers.
  // JWT verification is enabled for this function in supabase/config.toml.
  const reply = (error: string, status: number) => new Response(JSON.stringify({error}), {status, headers:{...corsHeaders,"Content-Type":"application/json","Cache-Control":"no-store"}});
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply("Authentication required", 401);
  const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  const { data: { user }, error: authError } = await db.auth.getUser(authorization.slice(7));
  if (authError || !user) return reply("Invalid session", 401);
  const {data: permitted, error: quotaError} = await db.rpc("consume_ai_quota", {p_key:user.id,p_endpoint:"generate-pdf",p_limit:12,p_window_seconds:3600});
  if (quotaError) return reply("Renderer unavailable", 503);
  if (!permitted) return reply("Usage limit reached", 429);
  if (Number(req.headers.get("content-length") || "0") > 400000) return reply("PDF request too large", 413);
  const pdfSecret = (Deno.env.get("PDF_SERVICE_SECRET") ?? "").trim();
  if (pdfSecret.length < 32) return reply("Renderer unavailable", 503);
  const upstreamHeaders: Record<string, string> = { "Content-Type": "application/json" };
  if (pdfSecret) upstreamHeaders["x-pdf-secret"] = pdfSecret;

  try {
    let body;
    try {
      body = await req.json();
    } catch (e) {
      console.error(`[${reqId}] Failed to parse JSON body:`, e);
      return new Response(
        JSON.stringify({ error: "Invalid JSON request body" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return new Response(JSON.stringify({error:"Expected a PDF request object"}), {status:400,headers:{...corsHeaders,"Content-Type":"application/json"}});
    }
    const { html, css, author, subject, keywords, filename } = body;
    const claimedLength = Number(req.headers.get("content-length") || "0");
    if (claimedLength > 400000 || typeof html !== "string" || html.length > 300000 ||
        (css != null && (typeof css !== "string" || css.length > 60000))) {
      return new Response(JSON.stringify({error:"PDF request too large"}), {status:413,headers:{...corsHeaders,"Content-Type":"application/json"}});
    }

    if (!html) {
      console.warn(`[${reqId}] Rejected request: Missing HTML content.`);
      return new Response(
        JSON.stringify({ error: "HTML content is required" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // Dynamic resolution of PDF rendering endpoints
    const primaryUrl = Deno.env.get("PRIMARY_PDF_SERVICE_URL") || "";
    const fallbackUrl = Deno.env.get("FALLBACK_PDF_SERVICE_URL") || "";
    if (![primaryUrl, fallbackUrl].some(Boolean) || ![primaryUrl, fallbackUrl].filter(Boolean).every(url => { try { const parsed = new URL(url); return parsed.protocol === "https:" && !parsed.username && !parsed.password; } catch { return false; } })) return reply("Renderer unavailable", 503);

    // Sanitize the download filename: strip path separators and control
    // characters so it can never smuggle headers or paths into responses.
    const rawName = typeof filename === "string" ? filename : "";
    const safeName =
      (rawName.replace(/[^A-Za-z0-9 ._()-]/g, "").trim().replace(/^\.+/, "").slice(0, 80) || "zertainity-results") + ".pdf";

    const payload = {
      html,
      css: css || "",
      author: author || "Zertainity",
      subject: subject || "Career Assessment Report",
      keywords: keywords || "career, assessment, guidance, zertainity, student",
      filename: safeName,
    };

    console.log(`[${reqId}] Attempting PDF generation via primary service: ${primaryUrl}`);

    // Try Primary PDF Service
    let response;
    let primarySuccess = false;
    let errorDetails = "";

    try {
      const controller = new AbortController();
      // Fail fast to the fallback renderer instead of hanging on a cold/slow primary
      const timeoutDuration = parseInt(Deno.env.get("RENDER_TIMEOUT") || "12000", 10);
      const timeoutId = setTimeout(() => controller.abort(), timeoutDuration);

      response = await fetch(primaryUrl, {
        method: "POST",
        headers: upstreamHeaders,
        body: JSON.stringify(payload),
        signal: controller.signal,
          redirect: "error",
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        primarySuccess = true;
        console.log(`[${reqId}] PDF successfully generated by primary service.`);
      } else {
        errorDetails = `Status ${response.status}`;
        console.warn(`[${reqId}] Primary PDF service returned non-OK status: ${errorDetails}`);
      }
    } catch (primaryErr) {
      errorDetails = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      console.warn(`[${reqId}] Primary PDF service connection failed: ${errorDetails}`);
    }

    // Fallback PDF Service if primary failed
    if (!primarySuccess) {
      console.log(`[${reqId}] Falling back to secondary PDF service: ${fallbackUrl}`);
      try {
        const controller = new AbortController();
        const timeoutDuration = parseInt(Deno.env.get("RENDER_TIMEOUT") || "12000", 10);
        const timeoutId = setTimeout(() => controller.abort(), timeoutDuration);

        response = await fetch(fallbackUrl, {
          method: "POST",
          headers: upstreamHeaders,
          body: JSON.stringify(payload),
          signal: controller.signal,
          redirect: "error",
        });

        clearTimeout(timeoutId);

        if (response.ok) {
          console.log(`[${reqId}] PDF successfully generated by fallback service.`);
        } else {
          console.error(`[${reqId}] Fallback service failed with HTTP ${response.status}`);
          throw new Error(`Fallback renderer status ${response.status}`);
        }
      } catch (fallbackErr) {
        const fallbackMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
        console.error(`[${reqId}] Fallback service connection failed: ${fallbackMsg}`);
        return new Response(
          JSON.stringify({
            error: "Both PDF rendering services failed.",
            requestId: reqId,
          }),
          {
            status: 502,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }
    }

    // Return the PDF response from whichever service succeeded
    if (!response) {
      throw new Error("No response received from any PDF service");
    }

    if (!response.headers.get("content-type")?.toLowerCase().startsWith("application/pdf")) return reply("Invalid renderer response", 502);
    const pdfBuffer = await response.arrayBuffer();
    if (new TextDecoder().decode(pdfBuffer.slice(0, 5)) !== "%PDF-") return reply("Invalid renderer response", 502);
    if (pdfBuffer.byteLength > 9_000_000) {
      return new Response(JSON.stringify({error:"PDF response too large"}), {status:502,headers:{...corsHeaders,"Content-Type":"application/json"}});
    }
    console.log(`[${reqId}] Returning generated PDF of size ${pdfBuffer.byteLength} bytes.`);

    return new Response(pdfBuffer, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/pdf",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename="${payload.filename}"`,
      },
    });

  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[${reqId}] Unexpected error in PDF Edge Function:`, errorMsg);
    return new Response(
      JSON.stringify({ error: "Internal server error during PDF generation", requestId: reqId }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
