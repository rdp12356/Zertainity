import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { corsHeadersFor } from "../_shared/cors.ts";
import { checkRateLimit } from "../_shared/rate-limit.ts";

const MAX_HTML_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_CSS_BYTES = 200 * 1024; // 200 KB
const MAX_PDF_OUTPUT_BYTES = 15 * 1024 * 1024; // 15 MB

/** Strip active scripts, external fetches, and dangerous tags/schemes from HTML before PDF rendering. */
function sanitizeHtmlForPdf(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>/gi, "")
    .replace(/<object\b[^>]*>[\s\S]*?<\/object\s*>/gi, "")
    .replace(/<embed\b[^>]*\/?>/gi, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:href|src|poster|data|srcset)\s*=\s*(?:"(?:javascript|vbscript|file|https?|ftp):[^"]*"|'(?:javascript|vbscript|file|https?|ftp):[^']*'|(?:javascript|vbscript|file|https?|ftp):[^\s>]+)/gi, "");
}

/** Strip CSS @import rules, legacy expressions, and non-data URL fetches. */
function sanitizeCssForPdf(css: string): string {
  return css
    .replace(/@import\b[^;]*(?:;|$)/gi, "")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/url\(\s*(?!["']?data:)[^)]*\)/gi, "none");
}

function isAllowedUpstreamUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:") return true;
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    return parsed.protocol === "http:" && isLocal && Deno.env.get("ALLOW_LOCAL_PDF_URL") === "true";
  } catch {
    return false;
  }
}

serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get("origin"));
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const reqId = crypto.randomUUID().substring(0, 8);

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed. Use POST." }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return new Response(
      JSON.stringify({ error: "Authorization required" }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const supabaseAdmin = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );

  const token = authHeader.replace("Bearer ", "").trim();
  const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);
  if (authError || !user) {
    return new Response(
      JSON.stringify({ error: "Invalid authentication token" }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const rl = await checkRateLimit(supabaseAdmin, user.id, "generate-pdf", 15, 300);
  if (!rl.allowed) {
    return new Response(
      JSON.stringify({ error: rl.error ?? "Rate limit exceeded. Please try again shortly." }),
      { status: rl.statusCode, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const pdfSecret = (Deno.env.get("PDF_SERVICE_SECRET") ?? "").trim();
  if (!pdfSecret) {
    console.error(`[${reqId}] PDF_SERVICE_SECRET is not configured.`);
    return new Response(
      JSON.stringify({ error: "PDF service authentication is not configured", requestId: reqId }),
      { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const primaryUrl = (Deno.env.get("PRIMARY_PDF_SERVICE_URL") ?? "").trim();
  const fallbackUrl = (Deno.env.get("FALLBACK_PDF_SERVICE_URL") ?? "").trim();
  const upstreams = [primaryUrl, fallbackUrl].filter((u) => u && isAllowedUpstreamUrl(u));
  if (upstreams.length === 0) {
    console.error(`[${reqId}] No valid HTTPS PDF upstream URL configured.`);
    return new Response(
      JSON.stringify({ error: "PDF rendering upstream is not configured", requestId: reqId }),
      { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const upstreamHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    "x-pdf-secret": pdfSecret,
  };

  try {
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ error: "Invalid JSON request body" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { html, css, author, subject, keywords, filename } = body;

    if (typeof html !== "string" || !html.trim()) {
      return new Response(
        JSON.stringify({ error: "HTML content is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const encoder = new TextEncoder();
    if (encoder.encode(html).length > MAX_HTML_BYTES) {
      return new Response(
        JSON.stringify({ error: "HTML payload exceeds maximum allowed size" }),
        { status: 413, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const cssStr = typeof css === "string" ? css : "";
    if (encoder.encode(cssStr).length > MAX_CSS_BYTES) {
      return new Response(
        JSON.stringify({ error: "CSS payload exceeds maximum allowed size" }),
        { status: 413, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const rawName = typeof filename === "string" ? filename : "";
    const safeName =
      (rawName.replace(/[^A-Za-z0-9 ._()-]/g, "").trim().replace(/^\.+/, "").slice(0, 80) || "zertainity-results") + ".pdf";

    const payload = {
      html: sanitizeHtmlForPdf(html),
      css: sanitizeCssForPdf(cssStr),
      author: typeof author === "string" ? author.slice(0, 100) : "Zertainity",
      subject: typeof subject === "string" ? subject.slice(0, 150) : "Career Assessment Report",
      keywords: typeof keywords === "string" ? keywords.slice(0, 200) : "career, assessment, guidance, zertainity, student",
      filename: safeName,
    };

    const parsedTimeout = Number.parseInt(Deno.env.get("RENDER_TIMEOUT") || "12000", 10);
    const timeoutDuration = Number.isFinite(parsedTimeout) && parsedTimeout >= 1000 && parsedTimeout <= 60000
      ? parsedTimeout
      : 12000;

    let response: Response | undefined;
    for (const url of upstreams) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutDuration);
      try {
        const candidate = await fetch(url, {
          method: "POST",
          headers: upstreamHeaders,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (candidate.ok) {
          response = candidate;
          break;
        }
        await candidate.body?.cancel();
        console.warn(`[${reqId}] PDF service ${new URL(url).hostname} returned status ${candidate.status}`);
      } catch (err) {
        console.warn(`[${reqId}] PDF service attempt failed:`, err instanceof Error ? err.message : String(err));
      } finally {
        clearTimeout(timeoutId);
      }
    }

    if (!response) {
      return new Response(
        JSON.stringify({ error: "PDF rendering failed", requestId: reqId }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const pdfBuffer = await response.arrayBuffer();
    if (pdfBuffer.byteLength > MAX_PDF_OUTPUT_BYTES) {
      return new Response(
        JSON.stringify({ error: "Generated PDF exceeded maximum allowed size", requestId: reqId }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(pdfBuffer, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${payload.filename}"`,
      },
    });
  } catch (err) {
    console.error(`[${reqId}] Unexpected error in PDF Edge Function:`, err instanceof Error ? err.message : String(err));
    return new Response(
      JSON.stringify({ error: "Internal server error during PDF generation", requestId: reqId }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
