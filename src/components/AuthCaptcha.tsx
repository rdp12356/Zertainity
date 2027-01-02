import { useCallback, useEffect, useRef, useState } from "react";
import { authProviderFlags } from "@/lib/authProviderFlags";

type Turnstile = {
  render: (container: HTMLElement, options: {
    sitekey: string;
    theme: "auto";
    size: "flexible";
    "response-field": false;
    callback: (token: string) => void;
    "expired-callback": () => void;
    "timeout-callback": () => void;
    "error-callback": () => boolean;
  }) => string;
  remove: (id: string) => void;
};
const api = () => (window as Window & { turnstile?: Turnstile }).turnstile;
let pending: Promise<Turnstile> | undefined;

function loadTurnstile(): Promise<Turnstile> {
  const existing = api();
  if (existing) return Promise.resolve(existing);
  if (pending) return pending;
  pending = new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    let settled = false;
    const fail = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      script.remove();
      reject(new Error("Security check unavailable"));
    };
    const timer = window.setTimeout(fail, 15000);
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      const client = api();
      if (!client) { fail(); return; }
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(client);
    };
    document.head.appendChild(script);
  }).catch(error => { pending = undefined; throw error; });
  return pending;
}

function CaptchaWidget({ siteKey, onToken }: { siteKey?: string; onToken: (token: string | null) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let id: string | undefined;
    let client: Turnstile | undefined;
    if (!siteKey || !/^[A-Za-z0-9_-]{10,128}$/.test(siteKey)) {
      return;
    }
    void loadTurnstile().then(value => {
      if (!active || !container.current) return;
      client = value;
      id = value.render(container.current, {
        sitekey: siteKey, theme: "auto", size: "flexible", "response-field": false,
        callback: token => { if (active) { setFailed(false); onToken(token); } },
        "expired-callback": () => { if (active) { onToken(null); setFailed(true); } },
        "timeout-callback": () => { if (active) { onToken(null); setFailed(true); } },
        "error-callback": () => {
          if (active) { onToken(null); setFailed(true); }
          return true;
        },
      });
    }).catch(() => { if (active) { onToken(null); setFailed(true); } });
    return () => {
      active = false;
      if (id !== undefined) { try { client?.remove(id); } catch { /* widget already removed */ } }
    };
  }, [siteKey, onToken, attempt]);
  if (!siteKey || !/^[A-Za-z0-9_-]{10,128}$/.test(siteKey)) {
    return <p role="alert" className="text-sm text-destructive">Security verification is temporarily unavailable. Contact support.</p>;
  }
  return <div className="min-w-0 space-y-2" aria-label="Security verification">
    <div ref={container} />
    {failed && <>
      <p role="alert" className="text-sm text-destructive">Security check failed. Please try again.</p>
      <button type="button" className="text-sm font-medium text-primary" onClick={() => {
        onToken(null); setFailed(false); setAttempt(n => n + 1);
      }}>Retry security check</button>
    </>}
  </div>;
}

/** The browser token is untrusted until Supabase verifies it server-side.
 * Consume each token once; require a fresh challenge after every protected request.
 */
export function useAuthCaptcha() {
  const required = authProviderFlags.captchaRequired === true;
  const value = useRef<{ token: string; at: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);
  const onToken = useCallback((token: string | null) => {
    value.current = typeof token === "string" && token.length > 0 && token.length <= 2048
      ? { token, at: Date.now() } : null;
    setReady(value.current !== null);
  }, []);
  function consume(): string | undefined | null {
    if (!required) return undefined;
    const previous = value.current;
    onToken(null);
    const age = previous ? Date.now() - previous.at : -1;
    return previous && age >= 0 && age < 240000 ? previous.token : null;
  }
  function reset() {
    if (!required) return;
    onToken(null);
    setRevision(n => n + 1);
  }
  return {
    required, ready: !required || ready, consume, reset,
    widget: required ? <CaptchaWidget key={revision} siteKey={authProviderFlags.captchaSiteKey} onToken={onToken} /> : null,
  };
}
