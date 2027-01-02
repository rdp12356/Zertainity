import { Logo } from "@/components/Logo";




import { useState, useEffect, useRef } from "react";
import { useNavigate, Link } from "react-router-dom";

import { User } from "@supabase/supabase-js";
import { Eye, EyeOff, ArrowLeft, ArrowRight, ShieldCheck, Mail, Brain, GraduationCap, Loader2, Sparkles, Compass, Apple } from "lucide-react";
import { authProviderFlags } from "@/lib/authProviderFlags";
import "./Auth.css";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { SEO } from "@/components/SEO";
import { supabase } from "@/integrations/supabase/client";

import { EmailCodeLogin } from "@/components/EmailCodeLogin";
import { useAuthCaptcha } from "@/components/AuthCaptcha";
type AuthView = "login" | "signup" | "forgot" | "verify-email" | "otp" | "otp-signup";

/** Maps raw Supabase auth errors to clear, actionable copy. */
const friendlyAuthError = (raw: string): string => {
  const m = raw.toLowerCase();
  if (m.includes("invalid login credentials")) return "Incorrect email or password.";
  if (m.includes("email not confirmed")) return "Please verify your email first — check your inbox for the confirmation link.";
  if (m.includes("already registered")) return "If you already have an account, sign in or recover access using your email.";
  if (m.includes("captcha")) return "Complete a fresh security check and try again.";
  if (m.includes("rate limit")) return "Too many attempts. Please wait a moment and try again.";
  return "Unable to complete sign-in right now. Check your details or try again.";
};

/* --- Password Strength ----------------------------------------------- */
const getPasswordStrength = (pwd: string) => {
  if (!pwd) return { score: 0, label: "", color: "" };
  let score = 0;
  if (pwd.length >= 12) score++;
  if (/[A-Z]/.test(pwd)) score++;
  if (/[0-9]/.test(pwd)) score++;
  if (/[^A-Za-z0-9]/.test(pwd)) score++;
  const map = [
    { label: "Too weak", color: "bg-red-500" },
    { label: "Weak", color: "bg-orange-400" },
    { label: "Fair", color: "bg-yellow-400" },
    { label: "Good", color: "bg-emerald-400" },
    { label: "Strong", color: "bg-green-500" },
  ];
  return { score, ...map[score] };
};

const Auth = () => {
  const [view, setView] = useState<AuthView>(() =>
    new URLSearchParams(window.location.search).get("view") === "forgot" ? "forgot" : "login"
  );
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [verificationNotice, setVerificationNotice] = useState("");
  const [verificationCooldown, setVerificationCooldown] = useState(0);
  const verificationLock = useRef(false);
  const [user, setUser] = useState<User | null>(null);
  const navigate = useNavigate();
  const { toast } = useToast();
  const captcha = useAuthCaptcha();
  const authLock = useRef(false);
  function takeCaptcha() {
    const token = captcha.consume();
    if (token === null) {
      captcha.reset();
      toast({ title: "Security verification required", description: "Please complete the security check and try again.", variant: "destructive" });
    }
    return token;
  }

  const isAdminPortal = window.location.hostname === "admin.zertainity.in";
  const strength = getPasswordStrength(password);


  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const redirect = async () => {
      // A valid session is not the same as authorization to enter Studio.
      if (isAdminPortal) {
        const { data: verified, error: verifyError } = await supabase.auth.getUser();
        if (cancelled) return;
        if (verifyError || !verified.user || verified.user.id !== user.id) {
          toast({ title: "Session verification failed", description: "Sign in again to continue.", variant: "destructive" });
          return;
        }
        if (!verified.user.email_confirmed_at) {
          toast({ title: "Email verification required", description: "Verify your email before opening Studio.", variant: "destructive" });
          return;
        }
        try {
          const { data: roles, error } = await supabase.from("user_roles")
            .select("role").eq("user_id", user.id).in("role", ["owner", "admin"]).limit(1);
          if (cancelled) return;
          if (error) throw error;
          if (!roles?.length) {
            await supabase.auth.signOut();
            if (!cancelled) toast({ title: "Studio access required", description: "This account does not have an administrator role.", variant: "destructive" });
            return;
          }
        } catch {
          if (!cancelled) toast({ title: "Unable to verify Studio access", description: "Please retry signing in.", variant: "destructive" });
          return;
        }
      }
      if (!cancelled) navigate(isAdminPortal ? "/" : "/dashboard", { replace: true });
    };
    void redirect();
    return () => { cancelled = true; };
  }, [user, navigate, isAdminPortal, toast]);

  useEffect(() => {
    if (!verificationCooldown) return;
    const timer = window.setTimeout(() => setVerificationCooldown(n => Math.max(0, n - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [verificationCooldown]);

  /* -- Handlers -- */
  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (view === "signup" && password.length < 12) {
      toast({ title: "Password must be at least 12 characters", variant: "destructive" });
      return;
    }
    if (loading || authLock.current) return;
    const captchaToken = takeCaptcha();
    if (captchaToken === null) return;
    authLock.current = true;
    setLoading(true);
    try {
      if (isAdminPortal && view === "signup") throw new Error("Studio access is invitation-only.");
      if (view === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password, ...(captchaToken ? { options: { captchaToken } } : {}) });
        if (error) throw error;
        if (!isAdminPortal) toast({ title: "Welcome back ✨", description: "You've successfully signed in." });
      } else {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/`,
            data: { full_name: fullName },
            ...(captchaToken ? { captchaToken } : {}),
          },
        });
        if (error) throw error;
        toast({ title: "Almost there! ✅", description: "Check your inbox for a verification link." });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "An error occurred";
      toast({ title: "Error", description: friendlyAuthError(message), variant: "destructive" });
    } finally {
      authLock.current = false;
      captcha.reset();
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || authLock.current) return;
    const captchaToken = takeCaptcha();
    if (captchaToken === null) return;
    authLock.current = true;
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
        ...(captchaToken ? { captchaToken } : {}),
      });
      if (error) throw error;
      toast({ title: "Check your email", description: "If an account exists for that address, a reset link will arrive shortly." });
      setView("login");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Password reset is temporarily unavailable";
      toast({ title: "Password reset failed", description: friendlyAuthError(message), variant: "destructive" });
    } finally {
      authLock.current = false;
      captcha.reset();
      setLoading(false);
    }
  };

  const handleResendVerification = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isAdminPortal || loading || verificationLock.current || verificationCooldown > 0 || !email.trim()) return;
    const captchaToken = takeCaptcha();
    if (captchaToken === null) return;
    verificationLock.current = true;
    setLoading(true);
    setVerificationNotice("");
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin + "/", ...(captchaToken ? { captchaToken } : {}) },
      });
      // The same copy for existing, verified, and unknown accounts prevents this
      // page from turning into an account-existence oracle. Server-side rate
      // limits are still required; the local cooldown is only a UX safeguard.
      if (error?.code === "captcha_failed") {
        setVerificationNotice("Complete a fresh security check and try again.");
      } else if (error?.status === 429) {
        setVerificationNotice("Please wait before requesting another verification email.");
      } else if (error && (!error.status || error.status >= 500)) {
        setVerificationNotice("Verification email is temporarily unavailable. Try again later.");
      } else {
        setVerificationNotice("If verification is needed, check your inbox and spam folder for an email.");
      }
      setVerificationCooldown(60);
    } catch {
      setVerificationNotice("Verification email is temporarily unavailable. Try again later.");
    } finally {
      verificationLock.current = false;
      captcha.reset();
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLoading(true);
    try {
      // No `prompt: "consent"` — returning users skip the consent screen.
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/` },
      });
      if (error) throw error;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to sign in with Google";
      toast({ title: "Error", description: friendlyAuthError(message), variant: "destructive" });
      setLoading(false);
    }
  };

  const handleGitHubSignIn = async () => {
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "github",
        options: { redirectTo: `${window.location.origin}/` },
      });
      if (error) throw error;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to sign in with GitHub";
      toast({ title: "Error", description: friendlyAuthError(message), variant: "destructive" });
      setLoading(false);
    }
  };

  // Provider buttons are not shown until the hosting environment confirms
  // that the corresponding Supabase provider is configured and tested.
  const handleAdditionalOAuth = async (provider: "azure" | "apple") => {
    if (isAdminPortal || loading) return;
    if (provider === "azure" && !authProviderFlags.microsoft) return;
    if (provider === "apple" && !authProviderFlags.apple) return;
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo: window.location.origin + "/auth", ...(provider === "azure" ? { scopes: "email" } : {}) },
      });
      if (error) throw error;
    } catch {
      toast({ title: "Sign-in unavailable", description: "Please try another sign-in method.", variant: "destructive" });
      setLoading(false);
    }
  };

  const switchView = (v: AuthView) => {
    captcha.reset();
    setView(v);
    setPassword("");
    setShowPassword(false);
  };


  const title = view === "verify-email" ? "Verify your email"
    : view === "forgot" ? "Reset your password"
    : view === "otp-signup" ? "Create a passwordless account"
    : view === "otp" ? "Sign in with email"
    : view === "signup" ? "Create your account"
    : isAdminPortal ? "Welcome to Studio" : "Welcome back";
  const description = view === "verify-email" ? "Request a fresh verification email for your Zertainity account."
    : view === "forgot" ? "We'll send a secure reset link to your email."
    : view === "otp-signup" ? "Verify your email to create your account."
    : view === "otp" ? "Use the email linked to your existing account."
    : view === "signup" ? "Start discovering the pathways that fit you."
    : isAdminPortal ? "Sign in with your verified administrator account."
    : "Pick up where you left off on your career journey.";
  const terms = (
    <p className="z-auth-terms">By creating an account, you agree to the{" "}
      <Link to="/terms-of-service">Terms of Service</Link> and acknowledge the{" "}
      <Link to="/privacy-policy">Privacy Policy</Link>.
    </p>
  );
  const features = isAdminPortal
    ? [{ icon: ShieldCheck, label: "Verified team access" }, { icon: Brain, label: "Manage career guidance" }, { icon: GraduationCap, label: "Review platform activity" }]
    : [{ icon: Compass, label: "Discover your strengths" }, { icon: Brain, label: "Explore your best-fit pathways" }, { icon: GraduationCap, label: "Plan your next step" }];

  return (
    <main className="z-auth">
      <SEO
        title={isAdminPortal ? "Admin Studio Sign In" : "Sign In"}
        description={isAdminPortal ? "Sign in with your verified Zertainity administrator account." : "Sign in or create your free Zertainity account to save your career assessment progress and revisit your personalised pathways anytime."}
        canonical="/auth"
        noindex
      />
      <aside className="z-auth-brand">
        <Link to="/" className="z-auth-logo">
          <Logo className="h-9 w-9" decorative />
          <span>Zertainity{isAdminPortal && <small>Studio</small>}</span>
        </Link>
        <div className="z-auth-art" aria-hidden="true">
          <div className="z-auth-orbit z-auth-orbit-outer" />
          <div className="z-auth-orbit z-auth-orbit-inner" />
          <div className="z-auth-orbit z-auth-orbit-cross" />
          <div className="z-auth-orbit-core"><Sparkles /></div>
          <div className="z-auth-orbit-dot z-auth-orbit-dot-one" />
          <div className="z-auth-orbit-dot z-auth-orbit-dot-two" />
        </div>
        <div className="z-auth-brand-content">
          <p className="z-auth-brand-title">
            {isAdminPortal ? <>One secure workspace for <em>your team.</em></> : <>Your future, <em>beyond guesswork</em></>}
          </p>
          <p className="z-auth-brand-description">
            {isAdminPortal ? "Manage the platform, support students and review activity in one place." : "From your marks and interests to meaningful next steps. Build a future that feels right for you."}
          </p>
          <ul className="z-auth-path">
            {features.map(({ icon: Icon, label }) => (
              <li key={label}><span className="z-auth-path-icon"><Icon aria-hidden="true" /></span><span>{label}</span></li>
            ))}
          </ul>
        </div>
        <div className="z-auth-brand-footer"><ShieldCheck aria-hidden="true" /> {isAdminPortal ? "Invitation-only access" : "Your account is yours. Your future is too."}</div>
      </aside>

      <section className="z-auth-main" aria-labelledby="auth-heading">
        <div className="z-auth-top">
          <Link to="/" className="z-auth-logo z-auth-mobile-logo">
            <Logo className="h-8 w-8" decorative />
            <span>Zertainity{isAdminPortal && <small>Studio</small>}</span>
          </Link>
          <Link to="/" className="z-auth-back"><ArrowLeft aria-hidden="true" /> <span>Back to home</span></Link>
        </div>
        {!isAdminPortal && <p className="z-auth-mobile-tagline">Your future, beyond guesswork</p>}
        <div className="z-auth-card">
          {(!isAdminPortal && (view === "login" || view === "signup")) && (
            <div className="z-auth-tabs" role="group" aria-label="Account access">
              {(["login", "signup"] as const).map((v) => (
                <button type="button" key={v} id={`auth-tab-${v}`} aria-pressed={view === v} onClick={() => switchView(v)} disabled={loading}>
                  {v === "login" ? "Sign In" : "Sign Up"}
                </button>
              ))}
            </div>
          )}
          <div key={view} className="z-auth-view" aria-busy={loading}>
            <header className="z-auth-heading">
              <h1 id="auth-heading">{title}</h1>
              <p>{description}</p>
            </header>

            {view === "verify-email" && !isAdminPortal && (
              <div className="z-auth-stack">
                <form onSubmit={handleResendVerification} className="z-auth-form">
                  <div className="z-auth-field">
                    <Label htmlFor="verify-email-address">Email address</Label>
                    <Input id="verify-email-address" type="email" placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} required disabled={loading} autoComplete="email" />
                  </div>
                  {captcha.widget}
                  <button type="submit" disabled={loading || verificationCooldown > 0 || !captcha.ready} className="z-auth-primary">
                    {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Mail aria-hidden="true" />}
                    {loading ? "Sending…" : verificationCooldown ? `Request again in ${verificationCooldown}s` : "Send verification email"}
                  </button>
                  {verificationNotice && <p role="status" className="z-auth-help-copy">{verificationNotice}</p>}
                </form>
                <button type="button" disabled={loading} onClick={() => switchView("login")} className="z-auth-text-button z-auth-return">
                  <ArrowLeft aria-hidden="true" /> Back to sign in
                </button>
              </div>
            )}

            {view === "forgot" && (
              <div className="z-auth-stack">
                <form onSubmit={handleForgotPassword} className="z-auth-form">
                  <div className="z-auth-field">
                    <Label htmlFor="reset-email">Email address</Label>
                    <Input id="reset-email" type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={loading} autoComplete="email" />
                  </div>
                  {captcha.widget}
                  <button type="submit" disabled={loading || !captcha.ready} className="z-auth-primary">
                    {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Mail aria-hidden="true" />}
                    {loading ? "Sending…" : "Send reset link"}
                  </button>
                </form>
                <button type="button" disabled={loading} onClick={() => switchView("login")} className="z-auth-text-button z-auth-return">
                  <ArrowLeft aria-hidden="true" /> Back to sign in
                </button>
              </div>
            )}

            {(view === "otp" || (view === "otp-signup" && !isAdminPortal)) && (
              <div className="z-auth-stack z-auth-code">
                {view === "otp-signup" && terms}
                <EmailCodeLogin initialEmail={email} allowSignup={view === "otp-signup" && !isAdminPortal} onBack={(address) => { setEmail(address); switchView(view === "otp-signup" ? "signup" : "login"); }} />
              </div>
            )}
            {(view === "login" || view === "signup") && (
              <div className="z-auth-stack">
                <div className="z-auth-providers" aria-label="Social sign-in options" role="group">
                  <button type="button" id="auth-google-btn" onClick={handleGoogleSignIn} disabled={loading} className="z-auth-provider z-auth-google">
                    <svg className="z-auth-provider-icon" aria-hidden="true" viewBox="0 0 24 24">
                            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                          </svg>
                    <span>Continue with Google</span>
                  </button>
                  <div className="z-auth-secondary-providers">
                    {!isAdminPortal && authProviderFlags.microsoft && (
                      <button type="button" id="auth-microsoft-btn" aria-label="Microsoft login" disabled={loading} onClick={() => void handleAdditionalOAuth("azure")} className="z-auth-provider">
                        <span className="z-auth-microsoft" aria-hidden="true"><i /><i /><i /><i /></span>
                        <span>Microsoft login</span>
                      </button>
                    )}
                    <button type="button" id="auth-github-btn" aria-label="GitHub login" onClick={handleGitHubSignIn} disabled={loading} className="z-auth-provider">
                      <svg className="z-auth-provider-icon" aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
                            <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/>
                          </svg>
                      <span>GitHub login</span>
                    </button>
                    {!isAdminPortal && authProviderFlags.apple && (
                      <button type="button" id="auth-apple-btn" aria-label="Continue with Apple" disabled={loading} onClick={() => void handleAdditionalOAuth("apple")} className="z-auth-provider">
                        <Apple className="z-auth-provider-icon" aria-hidden="true" /><span>Apple</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="z-auth-divider"><span /> <span>or continue with email</span> <span /></div>

                <form onSubmit={handleEmailAuth} className="z-auth-form" id="auth-email-form">
                  {view === "signup" && (
                    <div className="z-auth-field">
                      <Label htmlFor="full-name">Full name</Label>
                      <Input id="full-name" type="text" placeholder="Your name" value={fullName} onChange={(e) => setFullName(e.target.value)} required disabled={loading} autoComplete="name" />
                    </div>
                  )}
                  <div className="z-auth-field">
                    <Label htmlFor="auth-email">Email address</Label>
                    <Input id="auth-email" type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={loading} autoComplete="email" />
                  </div>
                  <div className="z-auth-field">
                    <div className="z-auth-field-label">
                      <Label htmlFor="auth-password">Password</Label>
                      {view === "login" && <button type="button" onClick={() => switchView("forgot")} className="z-auth-text-button" disabled={loading}>Forgot password?</button>}
                    </div>
                    <div className="z-auth-password">
                      <Input id="auth-password" type={showPassword ? "text" : "password"} placeholder={view === "signup" ? "At least 12 characters" : "Enter your password"} value={password} onChange={(e) => setPassword(e.target.value)}
                        required disabled={loading} minLength={view === "signup" ? 12 : undefined} autoComplete={view === "login" ? "current-password" : "new-password"} aria-describedby={view === "signup" ? "auth-strength" : undefined} />
                      <button type="button" id="auth-toggle-password" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} disabled={loading} onClick={() => setShowPassword(!showPassword)}>
                        {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                      </button>
                    </div>
                    {view === "signup" && (
                      <div id="auth-strength" className="z-auth-strength">
                        <div className="z-auth-strength-bars" aria-hidden="true">
                          {[1, 2, 3, 4].map((i) => <span key={i} className={i <= strength.score ? strength.color : ""} />)}
                        </div>
                        <p aria-live="polite">{password ? `Password strength: ${strength.label}. ` : ""}Use at least 12 characters.</p>
                      </div>
                    )}
                  </div>
                  {view === "signup" && terms}
                  {captcha.widget}
                  <button type="submit" disabled={loading || !captcha.ready} className="z-auth-primary">
                    {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                    {loading ? "Please wait…" : view === "login" ? "Sign In" : "Create account"}
                    {!loading && <ArrowRight aria-hidden="true" />}
                  </button>
                </form>
                <button type="button" disabled={loading} className="z-auth-email-code" onClick={() => switchView(view === "signup" ? "otp-signup" : "otp")}>
                  <Mail aria-hidden="true" /> <span>{view === "signup" ? "Create account with email code or link" : "Sign in with an email code or link"}</span> <ArrowRight aria-hidden="true" />
                </button>
                {!isAdminPortal && (
                  <details className="z-auth-help">
                    <summary>Need help accessing your account?</summary>
                    <p className="z-auth-help-copy">Use the method you originally signed up with. If you used Google, GitHub or Microsoft, recover your account with that service.</p>
                    <div className="z-auth-help-actions">
                      <button type="button" disabled={loading} className="z-auth-text-button" onClick={() => switchView("forgot")}>Request password reset</button>
                      <button type="button" disabled={loading} className="z-auth-text-button" onClick={() => switchView("verify-email")}>Resend verification email</button>
                      <Link to="/contact">Contact support</Link>
                    </div>
                  </details>
                )}
                {!isAdminPortal && authProviderFlags.pilotMethods && (
                  <details className="z-auth-help">
                    <summary>Staging authentication roadmap</summary>
                    <p className="z-auth-help-copy">These options are not yet available. Your current account continues to use its original sign-in provider.</p>
                    <ul className="z-auth-pilot-methods">
                      <li><span>Firebase student accounts</span><span>Pending verification</span></li>
                      <li><span>School or institution SSO (WorkOS)</span><span>Pending verification</span></li>
                      <li><span>Phone verification, passkeys and multifactor</span><span>Not enabled</span></li>
                    </ul>
                  </details>
                )}
              </div>
            )}
          </div>
        </div>
        <footer className="z-auth-card-footer">
          <span><ShieldCheck aria-hidden="true" /> {isAdminPortal ? "Restricted to authorized administrators" : "Secure sign-in"}</span>
          <Link to="/privacy-policy">Privacy Policy</Link>
        </footer>
      </section>
    </main>
  );
};

export default Auth;
