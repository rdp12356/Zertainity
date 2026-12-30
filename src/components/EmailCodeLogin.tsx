import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuthCaptcha } from "@/components/AuthCaptcha";

export function EmailCodeLogin({ initialEmail, onBack, allowSignup = false }: { initialEmail: string; onBack: (email: string) => void; allowSignup?: boolean }) {
  const [email, setEmail] = useState(initialEmail);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const lock = useRef(false);
  const captcha = useAuthCaptcha();
  const address = email.trim();
  const valid = /^\d{6,10}$/.test(code);

  useEffect(() => {
    if (!remaining) return;
    const timer = window.setTimeout(() => setRemaining(n => Math.max(0, n - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [remaining]);

  async function submit(verify: boolean) {
    if (lock.current || !address || (verify ? !valid : remaining > 0)) return;
    const captchaToken = verify ? undefined : captcha.consume();
    if (captchaToken === null) { captcha.reset(); setError("Complete a fresh security check and try again."); return; }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (verify) {
        const result = await supabase.auth.verifyOtp({ email: address, token: code, type: "email" });
        if (result.error || !result.data.session) {
          setError(result.error?.status === 429 ? "Too many attempts. Please wait before trying again." : "That code is invalid or expired. Try the newest code or request another.");
        }
        // Auth.tsx handles the session and checks Studio access before redirecting.
      } else {
        const result = await supabase.auth.signInWithOtp({
          email: address, options: { shouldCreateUser: allowSignup && window.location.hostname !== "admin.zertainity.in", emailRedirectTo: window.location.origin + "/auth", ...(captchaToken ? { captchaToken } : {}) },
        });
        if (result.error?.status === 429) {
          setRemaining(60);
          setError("Too many requests. Please wait before trying again.");
          return;
        }
        if (result.error && result.error.code !== "otp_disabled" && result.error.code !== "user_not_found" && result.error.code !== "signup_disabled") {
          setError("We couldn't send a code. Check your connection and try again later.");
          return;
        }
        setEmail(address);
        setCode("");
        setSent(true);
        setRemaining(60);
      }
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      if (!verify) captcha.reset();
      lock.current = false;
      setBusy(false);
    }
  }

  return <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(sent); }}>
    {sent ? <>
      <p role="status" className="break-words text-sm text-muted-foreground">
        {allowSignup ? "To verify your email, check your inbox and spam folder for a code or secure link sent to " : "If an account exists, check your inbox and spam folder for a code or secure link sent to "}<strong className="text-foreground">{address}</strong>.
      </p>
      <div className="space-y-2">
        <Label htmlFor="login-code">One-time code</Label>
        <Input id="login-code" key="code" autoFocus required type="text" inputMode="numeric" autoComplete="one-time-code"
          maxLength={10} pattern="[0-9]{6,10}" disabled={busy} value={code}
          onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 10))}
          className="h-12 text-center text-xl tracking-[0.2em] tabular-nums" />
      </div>
    </> : <div className="space-y-2">
      <Label htmlFor="code-email">Email address</Label>
      <Input id="code-email" key="address" autoFocus required type="email" autoComplete="email" placeholder="you@example.com"
        value={email} disabled={busy} onChange={event => setEmail(event.target.value)} className="h-12" />
    </div>}
    {(!sent || remaining === 0) && captcha.widget}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <button type="submit" disabled={busy || (sent ? !valid : !address || remaining > 0 || !captcha.ready)}
      className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60">
      {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {sent ? "Verify and sign in" : remaining ? `Send again in ${remaining}s` : allowSignup ? "Create account with email" : "Send code or link"}
    </button>
    {sent && <div className="flex justify-between gap-2 text-sm">
      <button type="button" className="font-medium text-primary disabled:text-muted-foreground" disabled={busy || remaining > 0 || !captcha.ready}
        onClick={() => void submit(false)}>{remaining ? `Resend in ${remaining}s` : "Resend code"}</button>
      <button type="button" disabled={busy} onClick={() => { captcha.reset(); setSent(false); setCode(""); setError(""); setRemaining(0); }}>Change email</button>
    </div>}
    <button type="button" disabled={busy} className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground" onClick={() => onBack(address)}>
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {allowSignup ? "Back to sign up" : "Back to sign in"}
    </button>
  </form>;
}
