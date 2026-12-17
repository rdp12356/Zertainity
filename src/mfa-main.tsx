import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { supabase } from "@/integrations/supabase/client";
import { MfaCard } from "@/components/MfaCard";
import "./index.css";

function Enrollment() {
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const admin = window.location.hostname === "admin.zertainity.in";
  useEffect(() => {
    let active = true;
    let signedOut = false;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "SIGNED_OUT") {
        signedOut = true;
        setUserId(null);
        setLoading(false);
      } else if (session) {
        setUserId((current) => current === session.user.id ? current : null);
      }
    });
    void supabase.auth.getUser().then(({ data, error }) => {
      if (active && !signedOut) setUserId(error ? null : data.user?.id ?? null);
    }).catch(() => { if (active) setUserId(null); }).finally(() => {
      if (active) setLoading(false);
    });
    const onRestore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onRestore);
    return () => {
      active = false;
      subscription.unsubscribe();
      window.removeEventListener("pageshow", onRestore);
    };
  }, []);
  return (
    <main className="min-h-screen bg-background text-foreground px-4 py-12">
      <div className="mx-auto max-w-xl space-y-6">
        <h1 className="text-2xl font-bold">Account security</h1>
        <p className="text-sm text-muted-foreground">Use your own authenticator app. Keep the setup key private and store a backup securely before depending on it.</p>
        {loading ? <p role="status">Checking your session…</p> : userId ?
          <MfaCard key={userId} /> :
          <p>Sign in to your account first. <a className="underline" href="/auth">Sign in</a></p>}
        <a className="inline-block text-sm underline" href={admin ? "/" : "/settings"}>Return to account</a>
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<StrictMode><Enrollment /></StrictMode>);
