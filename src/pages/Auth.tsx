import { Logo } from "@/components/Logo";




import { useState, useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";

import { User } from "@supabase/supabase-js";
import { Eye, EyeOff, ArrowLeft, ShieldCheck, Mail, Brain, GraduationCap, Loader2 } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { SEO } from "@/components/SEO";
import { supabase } from "@/integrations/supabase/client";

import { EmailCodeLogin } from "@/components/EmailCodeLogin";
type AuthView = "login" | "signup" | "forgot" | "otp" | "otp-signup";

/** Maps raw Supabase auth errors to clear, actionable copy. */
const friendlyAuthError = (raw: string): string => {
  const m = raw.toLowerCase();
  if (m.includes("invalid login credentials")) return "Incorrect email or password.";
  if (m.includes("email not confirmed")) return "Please verify your email first — check your inbox for the confirmation link.";
  if (m.includes("already registered")) return "An account with this email already exists. Try signing in instead.";
  if (m.includes("rate limit")) return "Too many attempts. Please wait a moment and try again.";
  return raw;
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
  const [user, setUser] = useState<User | null>(null);
  const navigate = useNavigate();
  const { toast } = useToast();

  const isAdminPortal = window.location.hostname === "admin.zertainity.in";
  const strength = getPasswordStrength(password);

  const features = isAdminPortal ? [
    { icon: ShieldCheck, label: "Verified team-member accounts only" },
    { icon: Brain, label: "Manage platform content and guidance" },
    { icon: GraduationCap, label: "Review platform activity and data" },
  ] : [
    { icon: Brain, label: "Career discovery" },
    { icon: GraduationCap, label: "Personalised pathways" },
    { icon: ShieldCheck, label: "Secure & private by design" },
  ];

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

  /* -- Handlers -- */
  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (view === "signup" && password.length < 12) {
      toast({ title: "Password must be at least 12 characters", variant: "destructive" });
      return;
    }
    setLoading(true);
    try {
      if (isAdminPortal && view === "signup") throw new Error("Studio access is invitation-only.");
      if (view === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        if (!isAdminPortal) toast({ title: "Welcome back ✨", description: "You've successfully signed in." });
      } else {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/`,
            data: { full_name: fullName },
          },
        });
        if (error) throw error;
        toast({ title: "Almost there! ✅", description: "Check your inbox for a verification link." });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "An error occurred";
      toast({ title: "Error", description: friendlyAuthError(message), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      toast({ title: "Check your email", description: "If an account exists for that address, a reset link will arrive shortly." });
      setView("login");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Password reset is temporarily unavailable";
      toast({ title: "Password reset failed", description: friendlyAuthError(message), variant: "destructive" });
    } finally {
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
    if (provider === "azure" && import.meta.env.VITE_AUTH_MICROSOFT_ENABLED !== "true") return;
    if (provider === "apple" && import.meta.env.VITE_AUTH_APPLE_ENABLED !== "true") return;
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
    setView(v);
    setPassword("");
    setShowPassword(false);
  };

  /* --------------------------- RENDER ------------------------------- */
  return (
    <div className="min-h-screen flex bg-background/50 backdrop-blur-3xl">
      <SEO
        title={isAdminPortal ? "Admin Studio Sign In" : "Sign In"}
        description={isAdminPortal ? "Sign in with your verified Zertainity administrator account." : "Sign in or create your free Zertainity account to save your career assessment progress and revisit your personalised pathways anytime."}
        canonical="/auth"
        noindex
      />

      {/* -- Left Panel -- */}
      <div className="hidden lg:flex lg:w-1/2 relative flex-col items-center justify-center p-12 overflow-hidden border-r border-border/40">
        {/* Dynamic Background */}
        <div className="absolute inset-0 bg-background" />
        <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-primary/5 rounded-full mix-blend-screen filter blur-[100px] opacity-30" />
        <div className="absolute -bottom-32 left-20 w-[500px] h-[500px] bg-primary/10 rounded-full mix-blend-screen filter blur-[100px] opacity-30" />
        <div className="absolute inset-0 bg-background/60 backdrop-blur-[1px]" />

        <div className="max-w-md w-full relative z-10 space-y-10">
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: "easeOut" }}
          >
            <Link to="/" className="inline-flex items-center gap-2">
              <Logo className="h-10 w-10" decorative />
              <span className="text-sm font-semibold tracking-[0.15em] uppercase" style={{ color: 'var(--z-ink)' }}>
                Zertainity
              </span>
            </Link>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.2, ease: "easeOut" }}
            className="space-y-4"
          >
            <h1 className="text-[28px] font-light tracking-[-0.6px] leading-[1.2]" style={{ fontFamily: 'var(--font-serif)', color: 'var(--z-ink)' }}>
              {isAdminPortal ? "One secure workspace for the Zertainity team" : "Career guidance based on your subjects and interests"}
            </h1>
            <p className="text-[16px] font-light leading-relaxed" style={{ color: 'var(--z-ink-muted)' }}>
              {isAdminPortal ? "Manage your catalog, student accounts and operational reports from an authorized dashboard." : "Enter your marks, answer a few questions, and get personalised recommendations."}
            </p>
          </motion.div>

          <motion.div 
            className="space-y-4"
            initial="hidden"
            animate="visible"
            variants={{
              hidden: { opacity: 0 },
              visible: { opacity: 1, transition: { staggerChildren: 0.1, delayChildren: 0.4 } }
            }}
          >
            {features.map(({ icon: Icon, label }) => (
              <motion.div 
                key={label} 
                variants={{
                  hidden: { opacity: 0, x: -20 },
                  visible: { opacity: 1, x: 0, transition: { type: "spring", stiffness: 100 } }
                }}
                whileHover={{ scale: 1.02, x: 5 }}
                className="group flex items-center gap-4 p-4 rounded-2xl bg-card/40 hover:bg-card/60 border border-border/40 hover:border-primary/30 backdrop-blur-md shadow-sm hover:shadow-md transition-all duration-300 cursor-default"
              >
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary/20 to-primary/5 group-hover:from-primary/30 group-hover:to-primary/10 flex items-center justify-center flex-shrink-0 transition-colors shadow-inner">
                  <Icon className="w-5 h-5 text-primary drop-shadow-sm" />
                </div>
                <span className="text-[15px] font-medium text-foreground/90 group-hover:text-foreground transition-colors">{label}</span>
              </motion.div>
            ))}
          </motion.div>
        <div className="absolute bottom-8 left-12 z-10">
          <p className="text-xs text-muted-foreground/60 font-medium tracking-wide">
            © {new Date().getFullYear()} Zertainity
          </p>
        </div>
        </div>
      </div>
      {/* -- Right Form Panel -- */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700 ease-out">

          <Link to="/" className="lg:hidden inline-flex items-center gap-2 text-sm font-semibold tracking-[0.15em] uppercase">
            <Logo className="h-10 w-10" decorative />
            <span>Zertainity</span>
          </Link>

          {/* Back to home */}
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors group"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
            Back to home
          </Link>

          <motion.div 
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="space-y-2"
          >
            <h2 className="text-[28px] font-light tracking-[-0.4px]" style={{ fontFamily: 'var(--font-serif)', color: 'var(--z-ink)' }}>
              {view === "forgot"
                ? "Reset password"
                : view === "otp-signup" ? "Create an account without a password" : view === "otp" ? "Sign in with a code or link"
                : view === "login"
                ? isAdminPortal ? "Welcome to Zertainity Studio" : "Welcome back"
                : "Create account"}
            </h2>
            <p className="text-[16px] font-light leading-relaxed" style={{ color: 'var(--z-ink-muted)' }}>
              {view === "forgot"
                ? "Enter your email to receive a reset link"
                : view === "otp-signup" ? "Verify your email to create your account." : view === "otp" ? "Use the email linked to your existing account."
                : view === "login"
                ? isAdminPortal ? "Use your verified administrator account to continue." : "Sign in to continue your journey"
                : "Start your personalised career discovery"}
            </p>
          </motion.div>

          {/* Tab switcher (login / signup) */}
          {view !== "forgot" && view !== "otp" && view !== "otp-signup" && !isAdminPortal && (
            <div className="flex bg-muted/30 backdrop-blur-md rounded-xl p-1.5 border border-border/50 shadow-inner">
              {(["login", "signup"] as const).map((v) => (
                <button
                  key={v}
                  id={`auth-tab-${v}`}
                  onClick={() => switchView(v)}
                  disabled={loading}
                  className={`flex-1 py-2.5 text-sm font-semibold rounded-lg transition-all duration-300 ${
                    view === v
                      ? "bg-background text-foreground shadow-sm border border-border/40 scale-[1.02]"
                      : "text-muted-foreground/70 hover:text-foreground hover:bg-muted/50"
                  }`}
                >
                  {v === "login" ? "Sign In" : "Sign Up"}
                </button>
              ))}
            </div>
          )}

          {/* -- Forms Container -- */}
          <div className="relative overflow-x-hidden pb-4">
            <AnimatePresence mode="wait">
              <motion.div
                key={view}
                initial={{ opacity: 0, x: view === "login" ? -20 : 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: view === "login" ? 20 : -20 }}
                transition={{ duration: 0.3, ease: "anticipate" }}
              >
                {view === "forgot" && (
                  <div className="space-y-4">
                    <form onSubmit={handleForgotPassword} className="space-y-4">
                      <div className="space-y-1.5">
                        <Label htmlFor="reset-email" className="text-sm font-medium">Email address</Label>
                        <Input
                          id="reset-email"
                          type="email"
                          placeholder="name@example.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                          disabled={loading}
                          className="h-11 bg-muted/30 border-border/60 focus:border-primary transition-colors"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full flex items-center justify-center gap-2 bg-primary text-primary-foreground hover:bg-primary/90 h-10 rounded-lg text-sm font-medium transition-all duration-200 active:scale-[0.98] disabled:opacity-60"
                      >
                        {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                        Send reset link
                      </button>
                    </form>
                    <button
                      onClick={() => switchView("login")}
                      className="w-full flex items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign in
                    </button>
                  </div>
                )}

                {/* -- Login / Sign Up Form -- */}
                {(view === "otp" || (view === "otp-signup" && !isAdminPortal)) && (
                  <>
                    {view === "otp-signup" && <p className="text-xs text-muted-foreground">By creating an account you agree to the <Link to="/terms-of-service" className="text-primary underline">Terms of Service</Link> and acknowledge the <Link to="/privacy-policy" className="text-primary underline">Privacy Policy</Link>.</p>}
                    <EmailCodeLogin initialEmail={email} allowSignup={view === "otp-signup" && !isAdminPortal} onBack={(address) => { setEmail(address); switchView("login"); }} />
                  </>
                )}
                {(view === "login" || view === "signup") && (
                  <div className="space-y-4">
                    {/* OAuth buttons */}
                    <div className="grid grid-cols-2 gap-4">
                      <button
                        id="auth-google-btn"
                        onClick={handleGoogleSignIn}
                        disabled={loading}
                        className="h-12 rounded-xl border border-border/50 bg-background/50 hover:bg-muted/30 backdrop-blur-sm text-sm font-medium flex items-center justify-center gap-3 transition-all duration-300 hover:shadow-md hover:border-primary/30 group active:scale-[0.98] disabled:opacity-60"
                      >
                        <div className="bg-white p-1 rounded-full group-hover:scale-110 transition-transform">
                          <svg className="h-4 w-4 flex-shrink-0" viewBox="0 0 24 24">
                            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                          </svg>
                        </div>
                        Google
                      </button>
                      <button
                        id="auth-github-btn"
                        onClick={handleGitHubSignIn}
                        disabled={loading}
                        className="h-12 rounded-xl border border-border/50 bg-background/50 hover:bg-muted/30 backdrop-blur-sm text-sm font-medium flex items-center justify-center gap-3 transition-all duration-300 hover:shadow-md hover:border-primary/30 group active:scale-[0.98] disabled:opacity-60"
                      >
                        <div className="bg-foreground text-background p-1 rounded-full group-hover:scale-110 transition-transform">
                          <svg className="h-4 w-4 flex-shrink-0" fill="currentColor" viewBox="0 0 24 24">
                            <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/>
                          </svg>
                        </div>
                        GitHub
                      </button>
                    </div>

                    {!isAdminPortal && (import.meta.env.VITE_AUTH_MICROSOFT_ENABLED === "true" || import.meta.env.VITE_AUTH_APPLE_ENABLED === "true") && (
                      <div className="space-y-2">
                        {import.meta.env.VITE_AUTH_MICROSOFT_ENABLED === "true" && <button type="button" disabled={loading} onClick={() => void handleAdditionalOAuth("azure")} className="h-12 w-full rounded-xl border border-border font-medium text-sm hover:bg-muted/40 disabled:opacity-60">Continue with Microsoft</button>}
                        {import.meta.env.VITE_AUTH_APPLE_ENABLED === "true" && <button type="button" disabled={loading} onClick={() => void handleAdditionalOAuth("apple")} className="h-12 w-full rounded-xl border border-border font-medium text-sm hover:bg-muted/40 disabled:opacity-60">Continue with Apple</button>}
                      </div>
                    )}
                    {view === "signup" && !isAdminPortal && <button type="button" disabled={loading} onClick={() => switchView("otp-signup")} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-border bg-background/50 text-sm font-medium hover:bg-muted/50 disabled:opacity-60"><Mail className="h-4 w-4" aria-hidden="true" /> Create account with email code or link</button>}
                    {view === "login" && (
                      <button type="button" disabled={loading} onClick={() => switchView("otp")}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-border bg-background/50 text-sm font-medium hover:bg-muted/50 disabled:opacity-60">
                        <Mail className="h-4 w-4" aria-hidden="true" /> Sign in with an email code or link
                      </button>
                    )}
                    {/* Divider */}
                    <div className="relative flex items-center gap-3">
                      <div className="flex-1 border-t border-border/40" />
                      <span className="text-xs text-muted-foreground uppercase tracking-wider">or</span>
                      <div className="flex-1 border-t border-border/40" />
                    </div>

                    {/* Email form */}
                    <form onSubmit={handleEmailAuth} className="space-y-4" id="auth-email-form">
                      {/* Full Name - signup only */}
                      {view === "signup" && (
                        <div className="space-y-2">
                          <Label htmlFor="full-name" className="text-[13px] font-semibold tracking-wide uppercase text-muted-foreground">Full name</Label>
                          <Input
                            id="full-name"
                            type="text"
                            placeholder="e.g. Arjun Sharma"
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            required
                            disabled={loading}
                            autoComplete="name"
                            className="h-12 bg-muted/20 border-border/50 focus:border-primary focus:ring-1 focus:ring-primary/30 transition-all shadow-sm rounded-xl"
                          />
                        </div>
                      )}

                      {/* Email */}
                      <div className="space-y-2">
                        <Label htmlFor="auth-email" className="text-[13px] font-semibold tracking-wide uppercase text-muted-foreground">Email address</Label>
                        <Input
                          id="auth-email"
                          type="email"
                          placeholder="name@example.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                          disabled={loading}
                          autoComplete="email"
                          className="h-12 bg-muted/20 border-border/50 focus:border-primary focus:ring-1 focus:ring-primary/30 transition-all shadow-sm rounded-xl"
                        />
                      </div>

                      {/* Password */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <Label htmlFor="auth-password" className="text-[13px] font-semibold tracking-wide uppercase text-muted-foreground">Password</Label>
                          {view === "login" && (
                            <button
                              type="button"
                              onClick={() => switchView("forgot")}
                              className="text-[13px] text-primary hover:text-primary/80 transition-colors font-medium"
                              disabled={loading}
                            >
                              Forgot password?
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <Input
                            id="auth-password"
                            type={showPassword ? "text" : "password"}
                            placeholder="••••••••"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                            disabled={loading}
                            minLength={view === "signup" ? 12 : undefined}
                            autoComplete={view === "login" ? "current-password" : "new-password"}
                            className="h-12 pr-12 bg-muted/20 border-border/50 focus:border-primary focus:ring-1 focus:ring-primary/30 transition-all shadow-sm rounded-xl text-lg tracking-widest placeholder:tracking-normal placeholder:text-sm"
                          />
                          <button
                            type="button"
                            id="auth-toggle-password"
                            onClick={() => setShowPassword(!showPassword)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-md text-muted-foreground hover:bg-muted/50 hover:text-foreground transition-all"
                            tabIndex={-1}
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                        {/* Password strength indicator - signup only */}
                        {view === "signup" && password.length > 0 && (
                          <div className="space-y-1.5 pt-1">
                            <div className="flex gap-1">
                              {[1, 2, 3, 4].map((i) => (
                                <div
                                  key={i}
                                  className={`h-1 flex-1 rounded-full transition-all duration-300 ${
                                    i <= strength.score ? strength.color : "bg-border"
                                  }`}
                                />
                              ))}
                            </div>
                            <p className="text-xs text-muted-foreground">
                              Password strength: <span className={`font-medium ${
                                strength.score <= 1 ? "text-red-500" :
                                strength.score === 2 ? "text-yellow-500" :
                                strength.score === 3 ? "text-emerald-500" : "text-green-500"
                              }`}>{strength.label}</span>
                            </p>
                          </div>
                        )}
                      </div>
                      {/* Terms - signup only */}
                      {view === "signup" && (
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          By creating an account you agree to our{" "}
                          <Link to="/terms-of-service" className="text-primary hover:underline underline-offset-4">Terms of Service</Link>
                          {" "}and{" "}
                          <Link to="/privacy-policy" className="text-primary hover:underline underline-offset-4">Privacy Policy</Link>.
                        </p>
                      )}
                      {/* Submit */}
                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full flex items-center justify-center gap-2 bg-primary text-primary-foreground hover:bg-primary/90 h-11 rounded-lg text-sm font-medium transition-all duration-200 active:scale-[0.98] disabled:opacity-60 shadow-sm mt-2"
                      >
                        {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                        {view === "login"
                          ? "Sign In"
                          : "Create account"}
                      </button>
                    </form>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Auth;

