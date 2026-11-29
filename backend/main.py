import os
import sys

# Configure GTK path programmatically on Windows before importing WeasyPrint
if sys.platform == "win32":
    gtk_bin = r"C:\Program Files\GTK3-Runtime Win64\bin"
    if os.path.exists(gtk_bin):
        os.environ["WEASYPRINT_DLL_DIRECTORIES"] = gtk_bin
        os.environ["PATH"] = gtk_bin + os.pathsep + os.environ["PATH"]
        if hasattr(os, "add_dll_directory"):
            try:
                os.add_dll_directory(gtk_bin)
            except Exception:
                pass

import asyncio
import hmac
import io
import json
import logging
import re
import time
from collections import defaultdict
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from weasyprint import HTML, CSS, default_url_fetcher
import pikepdf
import uvicorn

MAX_HTML_BYTES = 2 * 1024 * 1024        # 2 MB
MAX_CSS_BYTES = 200 * 1024              # 200 KB
MAX_REQUEST_BODY_BYTES = 2_400_000      # 2.4 MB raw JSON limit
MAX_PDF_OUTPUT_BYTES = 15 * 1024 * 1024 # 15 MB
MAX_CONCURRENT_RENDERS = int(os.environ.get("MAX_CONCURRENT_RENDERS", "3"))
RENDER_TIMEOUT_SEC = float(os.environ.get("RENDER_TIMEOUT_SEC", "25"))
RATE_LIMIT_WINDOW_SEC = 60
RATE_LIMIT_MAX_REQUESTS = 20

_rate_buckets: dict[str, list[float]] = defaultdict(list)
_render_semaphore = asyncio.Semaphore(max(1, MAX_CONCURRENT_RENDERS))
_IP_RE = re.compile(r"^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-fA-F:]{2,45}$")


def _extract_client_ip(request: Request) -> str:
    for header in ("cf-connecting-ip", "x-real-ip"):
        candidate = request.headers.get(header, "").strip()
        if candidate and _IP_RE.match(candidate):
            return candidate
    xff = request.headers.get("x-forwarded-for", "")
    if xff:
        hops = [h.strip() for h in xff.split(",") if h.strip()]
        if hops and _IP_RE.match(hops[-1]):
            return hops[-1]
    return request.client.host if request.client else "unknown"


def _is_rate_limited(client_ip: str) -> bool:
    now = time.monotonic()
    recent = [t for t in _rate_buckets[client_ip] if now - t < RATE_LIMIT_WINDOW_SEC]
    recent.append(now)
    _rate_buckets[client_ip] = recent
    if len(_rate_buckets) > 5000:
        stale = [k for k, v in _rate_buckets.items() if not v or now - v[-1] >= RATE_LIMIT_WINDOW_SEC]
        for k in stale:
            _rate_buckets.pop(k, None)
    return len(recent) > RATE_LIMIT_MAX_REQUESTS


def _safe_url_fetcher(url: str, *args, **kwargs):
    """Restrict WeasyPrint to inline data: URIs only — blocks SSRF (http/https)
    and local filesystem reads (file://)."""
    if url.startswith("data:"):
        return default_url_fetcher(url, *args, **kwargs)
    raise ValueError(f"Blocked external or filesystem URL in PDF render: {url[:64]}")


def _sanitize_html(html: str) -> str:
    """Strip active script/embed tags, link/base/refresh directives, and external/file URIs."""
    cleaned = re.sub(r"<script\b[^>]*>[\s\S]*?</script\s*>", "", html, flags=re.IGNORECASE)
    cleaned = re.sub(r"<iframe\b[^>]*>[\s\S]*?</iframe\s*>", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"<object\b[^>]*>[\s\S]*?</object\s*>", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"<embed\b[^>]*\/?>", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"<link\b[^>]*\/?>", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"<base\b[^>]*\/?>", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"<meta\b[^>]*http-equiv\s*=\s*[\"']?refresh[\"']?[^>]*\/?>", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\son[a-z]+\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+)", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(
        r"(?:href|src|poster|data|srcset)\s*=\s*(?:\"(?:javascript|vbscript|file|https?|ftp):[^\"]*\"|'(?:javascript|vbscript|file|https?|ftp):[^']*'|(?:javascript|vbscript|file|https?|ftp):[^\s>]+)",
        "",
        cleaned,
        flags=re.IGNORECASE,
    )
    return cleaned


def _sanitize_css(css: str) -> str:
    cleaned = re.sub(r"@import\b[^;]*(?:;|$)", "", css, flags=re.IGNORECASE)
    cleaned = re.sub(r"url\(\s*(?![\"']?data:)[^)]*\)", "none", cleaned, flags=re.IGNORECASE)
    return cleaned


def _render_blocking(html_content: str, css_string: str) -> bytes:
    """WeasyPrint render with restricted url_fetcher (no SSRF or local file access)."""
    css_obj = CSS(string=css_string, url_fetcher=_safe_url_fetcher) if css_string else None
    return HTML(string=html_content, url_fetcher=_safe_url_fetcher).write_pdf(
        stylesheets=[css_obj] if css_obj else None,
        hinting=False,
    )


def _postprocess_blocking(raw_pdf_bytes: bytes, meta_author: str, meta_subject: str, meta_keywords: str, meta_producer: str) -> bytes:
    pdf = pikepdf.Pdf.open(io.BytesIO(raw_pdf_bytes))
    with pdf.open_metadata() as meta:
        meta["dc:creator"] = [meta_author]
        meta["dc:title"] = "Zertainity Career Assessment Report"
        meta["dc:description"] = meta_subject
        meta["dc:subject"] = [kw.strip() for kw in meta_keywords.split(",") if kw.strip()]
        meta["pdf:Producer"] = meta_producer
        meta["xmp:CreatorTool"] = "Zertainity Assessment Engine"
    pdf.docinfo["/Author"] = meta_author
    pdf.docinfo["/Title"] = "Zertainity Career Assessment Report"
    pdf.docinfo["/Subject"] = meta_subject
    pdf.docinfo["/Keywords"] = meta_keywords
    pdf.docinfo["/Producer"] = meta_producer
    pdf.docinfo["/Creator"] = "Zertainity Assessment Engine"
    out_buf = io.BytesIO()
    if os.environ.get("PDF_LINEARIZE", "").strip().lower() in ("1", "true", "yes"):
        pdf.save(out_buf, linearize=True, min_version="1.7")
    else:
        pdf.save(out_buf)
    pdf.close()
    return out_buf.getvalue()


def sanitize_filename(name: str, default: str = "zertainity-results.pdf") -> str:
    """Strip path separators / control characters so the value is safe inside a quoted Content-Disposition header."""
    cleaned = re.sub(r"[^A-Za-z0-9 ._()-]", "", str(name)).strip().lstrip(".")
    if not cleaned:
        return default
    if not cleaned.lower().endswith(".pdf"):
        cleaned = cleaned[:86] + ".pdf"
    return cleaned[:90]


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)],
)
logger = logging.getLogger("weasyprint_pdf_service")

app = FastAPI(title="Zertainity PDF Service", version="1.2.0")

# Strict CORS allow-list (never wildcard in production)
cors_origins_env = os.environ.get("CORS_ORIGINS", "https://www.zertainity.in,https://zertainity.in")
allow_origins = [origin.strip() for origin in cors_origins_env.split(",") if origin.strip() and origin.strip() != "*"]
if not allow_origins:
    allow_origins = ["https://www.zertainity.in", "https://zertainity.in"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "x-pdf-secret"],
)


@app.get("/")
async def root():
    return {"ok": True, "service": "Zertainity PDF Service"}


@app.post("/generate-pdf")
async def generate_pdf(request: Request):
    # Fail-closed shared-secret authentication using constant-time comparison
    pdf_secret = os.environ.get("PDF_SERVICE_SECRET", "").strip()
    if not pdf_secret:
        logger.error("PDF_SERVICE_SECRET is not configured; failing closed.")
        raise HTTPException(status_code=503, detail="Service authentication not configured")

    provided_secret = request.headers.get("x-pdf-secret", "")
    if not hmac.compare_digest(provided_secret.encode("utf-8"), pdf_secret.encode("utf-8")):
        logger.warning("Rejected request: missing or invalid x-pdf-secret header.")
        raise HTTPException(status_code=403, detail="Forbidden")

    client_ip = _extract_client_ip(request)
    if _is_rate_limited(client_ip):
        raise HTTPException(status_code=429, detail="Rate limit exceeded")

    cl_header = request.headers.get("content-length")
    if cl_header:
        try:
            if int(cl_header) > MAX_REQUEST_BODY_BYTES:
                raise HTTPException(status_code=413, detail="Request payload too large")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid Content-Length header")

    raw_bytes = bytearray()
    async for chunk in request.stream():
        raw_bytes.extend(chunk)
        if len(raw_bytes) > MAX_REQUEST_BODY_BYTES:
            raise HTTPException(status_code=413, detail="Request payload too large")

    try:
        body = json.loads(raw_bytes.decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Invalid request payload")

    html_content = body.get("html")
    if not isinstance(html_content, str) or not html_content.strip():
        raise HTTPException(status_code=400, detail="HTML content is required")
    if len(html_content.encode("utf-8")) > MAX_HTML_BYTES:
        raise HTTPException(status_code=413, detail="HTML payload too large")

    css_string = body.get("css") if body.get("css") is not None else ""
    if not isinstance(css_string, str):
        raise HTTPException(status_code=400, detail="Invalid CSS format")
    if len(css_string.encode("utf-8")) > MAX_CSS_BYTES:
        raise HTTPException(status_code=413, detail="CSS payload too large")

    meta_author = str(body.get("author") or "Zertainity")[:100]
    meta_subject = str(body.get("subject") or "Career Assessment Report")[:150]
    meta_keywords = str(body.get("keywords") or "career, assessment, guidance, zertainity, student")[:200]
    meta_producer = str(body.get("producer") or "Zertainity PDF Engine v1.2")[:100]
    meta_filename = sanitize_filename(str(body.get("filename") or "zertainity-results.pdf"))

    safe_html = _sanitize_html(html_content)
    safe_css = _sanitize_css(css_string)

    try:
        async with _render_semaphore:
            raw_pdf_bytes = await asyncio.wait_for(
                run_in_threadpool(_render_blocking, safe_html, safe_css),
                timeout=RENDER_TIMEOUT_SEC,
            )
            if len(raw_pdf_bytes) > MAX_PDF_OUTPUT_BYTES:
                raise HTTPException(status_code=413, detail="Generated PDF exceeds maximum allowed output size")
            final_pdf_bytes = await asyncio.wait_for(
                run_in_threadpool(
                    _postprocess_blocking,
                    raw_pdf_bytes,
                    meta_author,
                    meta_subject,
                    meta_keywords,
                    meta_producer,
                ),
                timeout=10.0,
            )
        if len(final_pdf_bytes) > MAX_PDF_OUTPUT_BYTES:
            raise HTTPException(status_code=413, detail="Generated PDF exceeds maximum allowed output size")
        return Response(
            content=final_pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{meta_filename}"'},
        )
    except HTTPException:
        raise
    except asyncio.TimeoutError:
        logger.error("PDF generation timed out")
        raise HTTPException(status_code=504, detail="PDF generation timed out")
    except Exception:
        logger.exception("PDF generation failed")
        raise HTTPException(status_code=500, detail="PDF generation failed")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run(app, host="0.0.0.0", port=port)
