import * as Sentry from "@sentry/react";

const SENSITIVE_QUERY_PARAMS = ["access_token", "refresh_token", "token", "code", "apikey", "password", "secret"];
const SENSITIVE_HEADERS = new Set(["authorization", "apikey", "x-pdf-secret", "cookie", "set-cookie"]);

function scrubUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    for (const key of SENSITIVE_QUERY_PARAMS) {
      if (parsed.searchParams.has(key)) {
        parsed.searchParams.set(key, "[REDACTED]");
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Initialize Sentry error monitoring when VITE_SENTRY_DSN is configured.
 * Scrubs PII, auth tokens, API keys, and sensitive headers before transmission.
 */
export function initSentry(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN?.trim();
  if (!dsn || import.meta.env.MODE === "test") return;

  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE?.trim() || "zertainity@1.0.0",
    sendDefaultPii: false,
    tracesSampleRate: import.meta.env.PROD ? 0.1 : 0,
    beforeSend(event) {
      if (event.user) {
        delete event.user.email;
        delete event.user.ip_address;
        delete event.user.username;
      }
      if (event.request) {
        event.request.url = scrubUrl(event.request.url);
        if (event.request.headers) {
          for (const key of Object.keys(event.request.headers)) {
            if (SENSITIVE_HEADERS.has(key.toLowerCase())) {
              event.request.headers[key] = "[REDACTED]";
            }
          }
        }
        delete event.request.cookies;
      }
      return event;
    },
    beforeBreadcrumb(breadcrumb) {
      if (breadcrumb.data?.url && typeof breadcrumb.data.url === "string") {
        breadcrumb.data.url = scrubUrl(breadcrumb.data.url);
      }
      return breadcrumb;
    },
  });
}

export { Sentry };
