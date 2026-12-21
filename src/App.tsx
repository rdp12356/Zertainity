import { clearMarksDraft } from "@/lib/assessmentDraft";
// ─── Third-party providers & utilities ───────────────────────────────────────
import { useEffect, useState, lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { supabase } from "@/integrations/supabase/client";
import { STUDIO_SECTION_IDS } from "@/lib/studioRoutes";

// ─── UI primitives ────────────────────────────────────────────────────────────
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";

// ─── App-level components ─────────────────────────────────────────────────────
import { PublicMaintenanceGate } from "@/components/PublicMaintenanceGate";
import { Footer } from "@/components/Footer";
import { CookieConsent } from "@/components/CookieConsent";
import { SupportChatProvider } from "@/contexts/SupportChatContext";
import { ThemeProvider } from "@/components/ThemeProvider";
import { FloatingThemeToggle } from "@/components/FloatingThemeToggle";

// ─── Pages (alphabetical) ─────────────────────────────────────────────────────
const SupportChatbot = lazy(() => import("./components/SupportChatbot").then((m) => ({ default: m.SupportChatbot })));
const About = lazy(() => import("./pages/About"));
const Admin = lazy(() => import("./pages/Admin"));
const Auth = lazy(() => import("./pages/Auth"));
const Careers = lazy(() => import("./pages/Careers"));
const CareerRolePage = lazy(() => import("./pages/CareerRolePage"));
const CollegeFinder = lazy(() => import("./pages/CollegeFinder"));
const CompareDegrees = lazy(() => import("./pages/CompareDegrees"));
const Contact = lazy(() => import("./pages/Contact"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Disclaimer = lazy(() => import("./pages/Disclaimer"));
const EducationLevel = lazy(() => import("./pages/EducationLevel"));
const Exams = lazy(() => import("./pages/Exams"));
const GradeSelection = lazy(() => import("./pages/GradeSelection"));
const loadHome = () => import("./pages/Index");
// Fetch the public homepage in parallel with the maintenance check.
// Rendering remains gated, and failures are retried by React.lazy.
if (window.location.hostname !== "admin.zertainity.in" && window.location.pathname === import.meta.env.BASE_URL) {
  void loadHome().catch(() => undefined);
}
const Index = lazy(loadHome);
const MarksEntry = lazy(() => import("./pages/MarksEntry"));
const Methodology = lazy(() => import("./pages/Methodology"));
const NotFound = lazy(() => import("./pages/NotFound"));
const AdminNotFound = lazy(() => import("./pages/AdminNotFound"));
const Pathways = lazy(() => import("./pages/Pathways"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const Quiz = lazy(() => import("./pages/Quiz"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Results = lazy(() => import("./pages/Results"));
const Settings = lazy(() => import("./pages/Settings"));
const SavedRoadmap = lazy(() => import("./pages/SavedRoadmap"));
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

const loadAdSense = (client: string) => {
  const scriptId = "zertainity-adsbygoogle";
  if (document.getElementById(scriptId)) return;
  const script = document.createElement("script");
  script.id = scriptId;
  script.async = true;
  script.crossOrigin = "anonymous";
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
  document.head.appendChild(script);

  try {
    (window as any).adsbygoogle = (window as any).adsbygoogle || [];
  } catch (e) {
    console.warn("AdSense initializer error", e);
  }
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

/** Loads AdSense only on content-rich allowed public pages and cleans it up completely on other routes. */
const AdSenseLoader = () => {
  const location = useLocation();
  const [trackingAllowed, setTrackingAllowed] = useState(() => {
    try { return localStorage.getItem("zertainity_optional_cookies") === "accepted"; }
    catch { return false; }
  });

  useEffect(() => {
    const onChoice = () => {
      try { setTrackingAllowed(localStorage.getItem("zertainity_optional_cookies") === "accepted"); }
      catch { setTrackingAllowed(false); }
    };
    window.addEventListener("zertainity:tracking-consent", onChoice);
    return () => window.removeEventListener("zertainity:tracking-consent", onChoice);
  }, []);

  useEffect(() => {
    if (!trackingAllowed) {
      cleanupAdSense();
      return;
    }
    const client = import.meta.env.VITE_ADSENSE_CLIENT_ID?.trim();
    if (!client || !/^ca-pub-\d{10,20}$/i.test(client)) return;

    const pathname = location.pathname;
    const isAllowed = 
      pathname === "/" ||
      pathname === "/about" ||
      pathname === "/careers" ||
      pathname.startsWith("/careers/");

    // Ads must never start on login, account, assessment or admin pages.
    // Cancel any deferred script insertion if the visitor navigates away.
    let idleId: number | undefined;
    let timeoutId: number | undefined;
    const publicPage = isAllowed && window.location.hostname !== "admin.zertainity.in";
    if (publicPage) {
      const insertIfStillAllowed = () => {
        if (window.location.pathname === pathname && window.location.hostname !== "admin.zertainity.in") {
          loadAdSense(client);
        }
      };
      if ("requestIdleCallback" in window) {
        idleId = window.requestIdleCallback(insertIfStillAllowed, { timeout: 3000 });
      } else {
        timeoutId = globalThis.window.setTimeout(insertIfStillAllowed, 1000);
      }
    } else {
      cleanupAdSense();
    }

    return () => {
      if (idleId !== undefined && "cancelIdleCallback" in window) window.cancelIdleCallback(idleId);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [location.pathname, trackingAllowed]);

  return null;
};

// Load markdown-heavy support UI after first paint so it cannot block the main route.
const DeferredSupportChatbot = () => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(() => setReady(true), { timeout: 3000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = globalThis.window.setTimeout(() => setReady(true), 1500);
    return () => window.clearTimeout(id);
  }, []);
  return ready ? <Suspense fallback={null}><SupportChatbot /></Suspense> : null;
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
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") clearMarksDraft();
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
              {/* Separate subdomain sessions: auth must happen on admin.zertainity.in. */}
              <Route path="/auth" element={<Auth />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/dashboard" element={<Navigate to="/" replace />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/" element={<Admin />} />
              <Route path="/admin" element={<Admin />} />
              {STUDIO_SECTION_IDS.map(section => <Route key={section} path={"/" + section} element={<Admin />} />)}
              <Route path="*" element={<AdminNotFound />} />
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
      <CookieConsent />
      <ScrollToTopOnNavigation />
      {!isAdminRoute && <DeferredSupportChatbot />}
      {!isAdminRoute && <FloatingThemeToggle />}

      <div className="flex-1">
        <Suspense fallback={<div className="flex h-[50vh] w-full items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-t-2 border-primary"></div></div>}>
          <Routes>
            <Route path="/" element={isAdminSubdomain ? <Admin /> : <Index />} />
            <Route path="/admin/*" element={<Admin />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/my-roadmap" element={<SavedRoadmap />} />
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
            <Route path="/colleges" element={<CollegeFinder />} />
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
    </div>
  );

};

const App = () => (
  <ThemeProvider defaultTheme="system" storageKey="zertainity-ui-theme">
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <SupportChatProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            <BrowserRouter basename={routerBasename}>
              <CurvesProvider>
                <PublicMaintenanceGate><AppShell /></PublicMaintenanceGate>
              </CurvesProvider>
            </BrowserRouter>
          </TooltipProvider>
        </SupportChatProvider>
      </QueryClientProvider>
    </HelmetProvider>
  </ThemeProvider>
);

export default App;
