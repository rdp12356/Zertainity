import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Helmet } from "react-helmet-async";
import { AlertCircle, Loader2, RefreshCw, Wrench } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { maintenanceQueryKey, readMaintenanceStatus } from "@/lib/maintenance";
import { isMaintenanceExemptHost, publicSiteState } from "@/lib/maintenancePolicy";

function PublicGate({ children }: { children: ReactNode }) {
  const query = useQuery({
    queryKey: maintenanceQueryKey, queryFn: ({ signal }) => readMaintenanceStatus(signal),
    staleTime: 0, retry: false, networkMode: "always", refetchOnWindowFocus: true,
    refetchOnReconnect: true, refetchInterval: 60000, refetchIntervalInBackground: false,
  });
  const state = publicSiteState(query.data, query.isPending, query.isError);
  if (state === "online") return <>{children}</>;
  const maintenance = state === "maintenance";
  const checking = state === "checking";
  return (
    <main className="relative isolate flex min-h-[100dvh] items-center justify-center overflow-hidden bg-background px-5 py-12 text-foreground">
      <Helmet><title>{maintenance ? "Maintenance in progress" : checking ? "Checking availability" : "Temporarily unavailable"} | Zertainity</title></Helmet>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,hsl(var(--primary)/0.13),transparent_60%)]" />
      <section aria-live="polite" className="w-full max-w-lg rounded-3xl border border-border/70 bg-card/95 p-7 text-center shadow-lg sm:p-10">
        <div className="mx-auto mb-6 flex items-center justify-center gap-2"><Logo className="h-10 w-10" decorative /><span className="text-lg font-semibold tracking-tight">Zertainity</span></div>
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">{checking ? <Loader2 className="h-8 w-8 animate-spin" aria-hidden="true" /> : maintenance ? <Wrench className="h-8 w-8" aria-hidden="true" /> : <AlertCircle className="h-8 w-8" aria-hidden="true" />}</div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{checking ? "Checking availability" : maintenance ? "We'll be back soon" : "Zertainity is temporarily unavailable"}</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">{checking ? "Preparing your Zertainity experience." : maintenance ? "We're performing maintenance on our career guidance platform. Please check back shortly." : "We couldn't verify the platform's availability. Please try again in a moment."}</p>
        {!checking && <Button className="mt-6 rounded-full" onClick={() => { void query.refetch(); }} disabled={query.isFetching}><RefreshCw className={`mr-2 h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} /> Check again</Button>}
        {!checking && <p className="mt-4 text-xs text-muted-foreground">This page checks automatically while open.</p>}
      </section>
    </main>
  );
}
export function PublicMaintenanceGate({ children }: { children: ReactNode }) {
  if (isMaintenanceExemptHost(window.location.hostname)) return <>{children}</>;
  return <PublicGate>{children}</PublicGate>;
}
