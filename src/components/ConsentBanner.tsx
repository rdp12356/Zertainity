import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Shield, SlidersHorizontal } from "lucide-react";
import { useConsent } from "@/contexts/ConsentContext";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

const HIDDEN_ON_PREFIXES = ["/admin", "/auth", "/reset-password"];

export function ConsentBanner() {
  const { prefs, bannerOpen, acceptAll, acceptEssentialOnly, savePreferences, closePreferences } =
    useConsent();
  const location = useLocation();
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [draft, setDraft] = useState<{
    baseAnalytics: boolean;
    baseAd: boolean;
    analytics: boolean;
    adPersonalization: boolean;
  } | null>(null);

  const activeDraft =
    draft && draft.baseAnalytics === prefs.analytics && draft.baseAd === prefs.adPersonalization
      ? draft
      : null;
  const analytics = activeDraft ? activeDraft.analytics : prefs.analytics;
  const adPersonalization = activeDraft ? activeDraft.adPersonalization : prefs.adPersonalization;

  const updateDraft = (patch: Partial<{ analytics: boolean; adPersonalization: boolean }>) => {
    setDraft({
      baseAnalytics: prefs.analytics,
      baseAd: prefs.adPersonalization,
      analytics: patch.analytics ?? analytics,
      adPersonalization: patch.adPersonalization ?? adPersonalization,
    });
  };

  if (!bannerOpen) return null;
  if (HIDDEN_ON_PREFIXES.some((p) => location.pathname.startsWith(p))) return null;

  return (
    <aside
      aria-label="Privacy and cookie preferences"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-3xl rounded-2xl border border-border bg-card/95 p-4 sm:p-5 shadow-lg backdrop-blur-xl"
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Shield className="h-4 w-4" />
          </div>
          <div className="space-y-1 text-xs sm:text-sm">
            <p className="font-semibold text-foreground">Your privacy &amp; cookie choices</p>
            <p className="text-muted-foreground leading-relaxed">
              Zertainity uses essential cookies for sign-in and security. With your permission, we
              also use analytics and Google AdSense cookies to keep career guides free.{" "}
              <strong>Student marks and assessment answers are never used for ad targeting.</strong>{" "}
              See our{" "}
              <Link to="/privacy-policy" className="text-primary underline underline-offset-2">
                Privacy Policy
              </Link>
              .
            </p>
          </div>
        </div>

        {customizeOpen && (
          <div className="grid gap-3 rounded-xl border border-border/70 bg-muted/30 p-3 text-xs">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-foreground">Essential Cookies (Always Active)</p>
                <p className="text-muted-foreground">Authentication, session security, and preferences.</p>
              </div>
              <Switch checked disabled aria-label="Essential cookies always active" />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-foreground">Usage Analytics</p>
                <p className="text-muted-foreground">Aggregated traffic insights to improve guides.</p>
              </div>
              <Switch
                checked={analytics}
                onCheckedChange={(checked) => updateDraft({ analytics: checked })}
                aria-label="Toggle usage analytics"
              />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-foreground">Personalized Advertising</p>
                <p className="text-muted-foreground">
                  Off by default. When off, only non-personalized ads may be shown on public guides.
                </p>
              </div>
              <Switch
                checked={adPersonalization}
                onCheckedChange={(checked) => updateDraft({ adPersonalization: checked })}
                aria-label="Toggle personalized advertising"
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setDraft(null);
              setCustomizeOpen((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            {customizeOpen ? "Hide options" : "Manage preferences"}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {prefs.decided && (
              <Button type="button" variant="ghost" size="sm" onClick={closePreferences}>
                Cancel
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={acceptEssentialOnly}>
              Essential Only
            </Button>
            {customizeOpen ? (
              <Button
                type="button"
                size="sm"
                onClick={() => savePreferences({ analytics, adPersonalization })}
              >
                Save Choices
              </Button>
            ) : (
              <Button type="button" size="sm" onClick={acceptAll}>
                Accept All
              </Button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
