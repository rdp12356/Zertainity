import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";

export interface ConsentPreferences {
  essential: true;
  analytics: boolean;
  adPersonalization: boolean;
  decided: boolean;
  updatedAt?: string;
}

const STORAGE_KEY = "zertainity_privacy_consent_v1";

const DEFAULT_PREFS: ConsentPreferences = {
  essential: true,
  analytics: false,
  adPersonalization: false,
  decided: false,
};

interface ConsentContextValue {
  prefs: ConsentPreferences;
  bannerOpen: boolean;
  openPreferences: () => void;
  closePreferences: () => void;
  acceptAll: () => void;
  acceptEssentialOnly: () => void;
  savePreferences: (next: { analytics: boolean; adPersonalization: boolean }) => void;
}

const ConsentContext = createContext<ConsentContextValue | undefined>(undefined);

function readStoredConsent(): ConsentPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ConsentPreferences>;
    return {
      essential: true,
      analytics: Boolean(parsed.analytics),
      adPersonalization: Boolean(parsed.adPersonalization),
      decided: Boolean(parsed.decided),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : undefined,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function syncGoogleSignals(prefs: ConsentPreferences) {
  if (typeof window === "undefined") return;
  const w = window as unknown as {
    gtag?: (...args: unknown[]) => void;
    adsbygoogle?: unknown[] & { requestNonPersonalizedAds?: number };
  };

  // Enforce non-personalized ads whenever explicit ad personalization consent is not granted.
  // Student academic marks and assessment responses are never shared with AdSense.
  try {
    w.adsbygoogle = w.adsbygoogle || [];
    w.adsbygoogle.requestNonPersonalizedAds = prefs.adPersonalization ? 0 : 1;
  } catch {
    // ignore
  }

  if (typeof w.gtag === "function") {
    w.gtag("consent", "update", {
      analytics_storage: prefs.analytics ? "granted" : "denied",
      ad_storage: prefs.adPersonalization ? "granted" : "denied",
      ad_user_data: prefs.adPersonalization ? "granted" : "denied",
      ad_personalization: prefs.adPersonalization ? "granted" : "denied",
    });
  }
}

export function ConsentProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<ConsentPreferences>(() => readStoredConsent());
  const [bannerOpen, setBannerOpen] = useState<boolean>(() => !readStoredConsent().decided);

  useEffect(() => {
    syncGoogleSignals(prefs);
  }, [prefs]);

  const persist = useCallback((next: ConsentPreferences) => {
    setPrefs(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    syncGoogleSignals(next);
    setBannerOpen(false);
  }, []);

  const acceptAll = useCallback(() => {
    persist({
      essential: true,
      analytics: true,
      adPersonalization: true,
      decided: true,
      updatedAt: new Date().toISOString(),
    });
  }, [persist]);

  const acceptEssentialOnly = useCallback(() => {
    persist({
      essential: true,
      analytics: false,
      adPersonalization: false,
      decided: true,
      updatedAt: new Date().toISOString(),
    });
  }, [persist]);

  const savePreferences = useCallback(
    (next: { analytics: boolean; adPersonalization: boolean }) => {
      persist({
        essential: true,
        analytics: next.analytics,
        adPersonalization: next.adPersonalization,
        decided: true,
        updatedAt: new Date().toISOString(),
      });
    },
    [persist]
  );

  return (
    <ConsentContext.Provider
      value={{
        prefs,
        bannerOpen,
        openPreferences: () => setBannerOpen(true),
        closePreferences: () => setBannerOpen(false),
        acceptAll,
        acceptEssentialOnly,
        savePreferences,
      }}
    >
      {children}
    </ConsentContext.Provider>
  );
}

export function useConsent() {
  const ctx = useContext(ConsentContext);
  if (!ctx) {
    throw new Error("useConsent must be used within a ConsentProvider");
  }
  return ctx;
}
