// ─── Third-party providers & utilities ───────────────────────────────────────
import { useEffect, useState, lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { HelmetProvider } from "react-helmet-async";
import { supabase } from "@/integrations/supabase/client";

// ─── UI primitives ────────────────────────────────────────────────────────────
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";

// ─── App-level components ─────────────────────────────────────────────────────
import { Footer } from "@/components/Footer";
import { ConsentBanner } from "@/components/ConsentBanner";
import { SupportChatbot } from "@/components/SupportChatbot";
import { SupportChatProvider } from "@/contexts/SupportChatContext";
import { ConsentProvider, useConsent } from "@/contexts/ConsentContext";
import { ThemeProvider } from "@/components/ThemeProvider";
import { FloatingThemeToggle } from "@/components/FloatingThemeToggle";
import { isAdSenseEligiblePath, isPrivateOrAssessmentPath } from "@/lib/adsensePolicy";

// ─── Pages (alphabetical) ─────────────────────────────────────────────────────
const About = lazy(() => import("./pages/About"));
const Admin = lazy(() => import("./pages/Admin"));
const Auth = lazy(() => import("./pages/Auth"));
const Careers = lazy(() => import("./pages/Careers"));
const CareerRolePage = lazy(() => import("./pages/CareerRolePage"));
const CompareDegrees = lazy(() => import("./pages/CompareDegrees"));
const Contact = lazy(() => import("./pages/Contact"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Disclaimer = lazy(() => import("./pages/Disclaimer"));
const EducationLevel = lazy(() => import("./pages/EducationLevel"));
const Exams = lazy(() => import("./pages/Exams"));
const GradeSelection = lazy(() => import("./pages/GradeSelection"));
const Index = lazy(() => import("./pages/Index"));
const MarksEntry = lazy(() => import("./pages/MarksEntry"));
const Methodology = lazy(() => import("./pages/Methodology"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Pathways = lazy(() => import("./pages/Pathways"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const Quiz = lazy(() => import("./pages/Quiz"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Results = lazy(() => import("./pages/Results"));
const Settings = lazy(() => import("./pages/Settings"));
const SharedResult = lazy(() => import("./pages/SharedResult"));
const SubjectQuiz = lazy(() => import("./pages/SubjectQuiz"));
const SubjectSelection = lazy(() => import("./pages/SubjectSelection"));
const TermsOfService = lazy(() => import("./pages/TermsOfService"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      gcTime: 1000 * 60 * 30, // 30 minutes
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});
const routerBasename = import.meta.env.BASE_URL === "/" ? undefined : import.meta.env.BASE_URL;

const loadAdSense = (client: string, adPersonalization: boolean) => {
  const scriptId = "zertainity-adsbygoogle";
  try {
    const w = window as unknown as {
      adsbygoogle?: unknown[] & { requestNonPersonalizedAds?: number };
    };
    w.adsbygoogle = w.adsbygoogle || [];
    w.adsbygoogle.requestNonPersonalizedAds = adPersonalization ? 0 : 1;
  } catch (e) {
    console.warn("AdSense initializer error", e);
  }

  if (document.getElementById(scriptId)) return;
  const script = document.createElement("script");
  script.id = scriptId;
  script.async = true;
  script.crossOrigin = "anonymous";
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
  document.head.appendChild(script);
};

let analyticsInjected = false;
const loadConsentedAnalytics = () => {
  if (analyticsInjected) return;
  analyticsInjected = true;
  const gtagScript = document.createElement("script");
  gtagScript.async = true;
  gtagScript.src = "https://www.googletagmanager.com/gtag/js?id=G-255T5WRZV7";
  document.head.appendChild(gtagScript);

  const w = window as unknown as { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };
  w.dataLayer = w.dataLayer || [];
  w.gtag = w.gtag || ((...args: unknown[]) => { w.dataLayer!.push(args); });
  w.gtag("js", new Date());
  w.gtag("config", "G-255T5WRZV7", { anonymize_ip: true });
};

const cleanupAdSense = () => {
  const script = document.getElementById("zertainity-adsbygoogle");
  if (script) {
    script.remove();
  }

  const selectors = [
    ".google-auto-placed",
    "ins.adsbygoogle",
    "iframe[id^='aswift_']",
    "iframe[name^='aswift_']",
    "iframe[id^='google_ads_']",
    "iframe[name^='google_ads_']",
    ".adsbygoogle",
    "iframe[src*='googleads']"
  ];
  
  selectors.forEach(selector => {
    try {
      const elements = document.querySelectorAll(selector);
      elements.forEach(el => el.remove());
    } catch (e) {
      console.error("Error removing AdSense element:", e);
    }
  });
};

/** Loads AdSense only on approved content-rich public pages and cleans it up completely on private/assessment routes. */
const AdSenseLoader = () => {
  const location = useLocation();
  const { prefs } = useConsent();

  useEffect(() => {
    // Load analytics strictly with explicit consent on non-private/non-assessment public routes
    if (prefs.analytics && !isPrivateOrAssessmentPath(location.pathname)) {
      loadConsentedAnalytics();
    }

    const client = import.meta.env.VITE_ADSENSE_CLIENT_ID?.trim();
    if (!client || !/^ca-pub-\d{10,20}$/i.test(client)) return;

    if (isAdSenseEligiblePath(location.pathname)) {
      let cancelled = false;
      let timerId: number | undefined;
      let idleId: number | undefined;
      if ("requestIdleCallback" in window) {
        idleId = window.requestIdleCallback(
          () => {
            if (!cancelled) loadAdSense(client, prefs.adPersonalization);
          },
          { timeout: 3000 }
        );
      } else {
        timerId = window.setTimeout(() => {
          if (!cancelled) loadAdSense(client, prefs.adPersonalization);
        }, 1000);
      }
      return () => {
        cancelled = true;
        if (idleId !== undefined && "cancelIdleCallback" in window) {
          window.cancelIdleCallback(idleId);
        }
        if (timerId !== undefined) {
          window.clearTimeout(timerId);
        }
      };
    } else {
      cleanupAdSense();
    }
  }, [location.pathname, prefs.analytics, prefs.adPersonalization]);

  return null;
};

const ScrollToTopOnNavigation = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return null;
};

import { CurvesProvider, useCurves } from "./components/CurvesContext";
import DecorativeCurves from "./components/DecorativeCurves";

const AppShell = () => {
  const location = useLocation();
  const curves = useCurves();

  const [isCurrentUserAdmin, setIsCurrentUserAdmin] = useState(false);
  const [impersonatedEmail, setImpersonatedEmail] = useState<string | null>(null);
  const [impersonatedUserId, setImpersonatedUserId] = useState<string | null>(null);

  useEffect(() => {
    const checkUserRoleAndImpersonation = async () => {
      const impId = localStorage.getItem('z_impersonate_user_id');
      const impEmail = localStorage.getItem('z_impersonate_user_email');
      setImpersonatedUserId(impId);
      setImpersonatedEmail(impEmail);

      if (!impId) {
        setIsCurrentUserAdmin(false);
        return;
      }

      // We have an impersonation active. Check if current logged-in user is admin/owner
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) {
        setIsCurrentUserAdmin(false);
        return;
      }

      const { data: roles } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', session.user.id)
        .in('role', ['admin', 'owner']);

      setIsCurrentUserAdmin(!!(roles && roles.length > 0));
    };

    checkUserRoleAndImpersonation();

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      checkUserRoleAndImpersonation();
    });

    const handleStorage = () => {
      checkUserRoleAndImpersonation();
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const handleStopImpersonation = () => {
    localStorage.removeItem('z_impersonate_user_id');
    localStorage.removeItem('z_impersonate_user_email');
    localStorage.removeItem('z_impersonate_profile');
    window.location.reload();
  };

  const isAdminSubdomain = window.location.hostname.startsWith("admin.");
  const isAdminRoute = location.pathname.startsWith("/admin");

  if (isAdminSubdomain) {
    return (
      <div className="relative flex min-h-screen flex-col overflow-hidden bg-background">
        <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden>
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,hsl(var(--primary)/0.08),transparent_32%),radial-gradient(circle_at_top_right,hsl(var(--curve-accent)/0.08),transparent_24%)]" />
        </div>
        <FloatingThemeToggle />
        <div className="flex-1 animate-fade-in">
          <Suspense fallback={<div className="flex h-[50vh] w-full items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-t-2 border-primary"></div></div>}>
            <Routes>
              <Route path="/" element={<Admin />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-background">
      {isCurrentUserAdmin && impersonatedUserId && (
        <div className="sticky top-0 z-[100] flex items-center justify-between bg-amber-500 px-6 py-2.5 text-white shadow-md dark:bg-amber-600">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <span className="animate-pulse inline-block h-2.5 w-2.5 rounded-full bg-red-500 border border-white" />
            <span>Impersonating Student: {impersonatedEmail || impersonatedUserId}</span>
          </div>
          <button
            onClick={handleStopImpersonation}
            className="rounded bg-white/20 px-3 py-1 text-xs font-bold uppercase transition hover:bg-white/30 active:scale-95"
          >
            Stop Impersonating
          </button>
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden>
        <DecorativeCurves curves={curves} />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,hsl(var(--primary)/0.06),transparent_34%),radial-gradient(circle_at_top_right,hsl(var(--curve-accent)/0.08),transparent_26%),radial-gradient(circle_at_bottom_left,hsl(var(--primary)/0.04),transparent_28%)] dark:bg-[radial-gradient(circle_at_top_left,hsl(var(--primary)/0.08),transparent_32%),radial-gradient(circle_at_top_right,hsl(var(--curve-accent)/0.08),transparent_24%),radial-gradient(circle_at_bottom_left,hsl(var(--primary)/0.05),transparent_30%)]" />
      </div>
      <AdSenseLoader />
      <ScrollToTopOnNavigation />
      {!isAdminRoute && <SupportChatbot />}
      {!isAdminRoute && <FloatingThemeToggle />}
      <SpeedInsights />

      <div className="flex-1">
        <Suspense fallback={<div className="flex h-[50vh] w-full items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-t-2 border-primary"></div></div>}>
          <Routes>
            <Route path="/" element={isAdminSubdomain ? <Admin /> : <Index />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/education-level" element={<EducationLevel />} />
            <Route path="/exams" element={<Exams />} />
            <Route path="/grade-selection" element={<GradeSelection />} />
            <Route path="/subject-selection" element={<SubjectSelection />} />
            <Route path="/subject-quiz" element={<SubjectQuiz />} />
            <Route path="/marks-entry" element={<MarksEntry />} />
            <Route path="/quiz" element={<Quiz />} />
            <Route path="/results" element={<Results />} />
            <Route path="/pathways" element={<Pathways />} />
            <Route path="/careers/:slug" element={<CareerRolePage />} />
            <Route path="/careers" element={<Careers />} />
            <Route path="/compare" element={<CompareDegrees />} />
            <Route path="/methodology" element={<Methodology />} />
            <Route path="/auth" element={<Auth />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/privacy-policy" element={<PrivacyPolicy />} />
            <Route path="/terms-of-service" element={<TermsOfService />} />
            <Route path="/disclaimer" element={<Disclaimer />} />
            <Route path="/about" element={<About />} />
            <Route path="/platform" element={<About />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/r/:slug" element={<SharedResult />} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </div>
      <Footer />
      <ConsentBanner />
    </div>
  );

};

const App = () => (
  <ThemeProvider defaultTheme="system" storageKey="zertainity-ui-theme">
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <SupportChatProvider>
          <ConsentProvider>
            <TooltipProvider>
              <Toaster />
              <Sonner />
              <BrowserRouter basename={routerBasename}>
                <CurvesProvider>
                  <AppShell />
                </CurvesProvider>
              </BrowserRouter>
            </TooltipProvider>
          </ConsentProvider>
        </SupportChatProvider>
      </QueryClientProvider>
    </HelmetProvider>
  </ThemeProvider>
);

export default App;
