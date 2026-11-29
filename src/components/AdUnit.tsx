import { useEffect, useRef } from "react";

interface AdUnitProps {
  type?: "display" | "in-feed" | "in-article";
  slot: string;
  format?: "auto" | "fluid";
  className?: string;
  "data-full-width-responsive"?: string;
}

const VALID_CLIENT_RE = /^ca-pub-\d{10,20}$/i;
const VALID_SLOT_RE = /^\d{8,14}$/;
const PLACEHOLDER_SLOTS = new Set(["1111111111", "0000000000"]);

export const AdUnit = ({
  type = "display",
  slot,
  format = "auto",
  className = "",
  "data-full-width-responsive": responsive = "true",
}: AdUnitProps) => {
  const client = import.meta.env.VITE_ADSENSE_CLIENT_ID?.trim() || "";
  const isUnconfigured =
    !VALID_CLIENT_RE.test(client) ||
    !VALID_SLOT_RE.test(slot) ||
    PLACEHOLDER_SLOTS.has(slot);

  const insRef = useRef<HTMLModElement>(null);
  const pushedRef = useRef(false);

  useEffect(() => {
    if (isUnconfigured) return;
    if (pushedRef.current) return;
    const el = insRef.current;
    if (!el) return;
    // Skip if AdSense already filled this element (e.g. StrictMode re-mount)
    if (el.getAttribute("data-adsbygoogle-status")) return;
    try {
      const w = window as unknown as { adsbygoogle?: unknown[] };
      (w.adsbygoogle = w.adsbygoogle || []).push({});
      pushedRef.current = true;
    } catch (e) {
      console.error("AdSense error:", e);
    }
  }, [isUnconfigured]);

  // Never emit placeholder or fake publisher IDs into the DOM
  if (isUnconfigured) return null;

  return (
    <aside
      aria-label="Advertisement"
      className={`ad-container my-12 rounded-xl border border-border/50 bg-muted/20 p-3 flex flex-col items-center w-full overflow-hidden ${className}`}
    >
      <span className="mb-2 text-[10px] font-medium uppercase tracking-widest text-muted-foreground select-none">
        Advertisement
      </span>
      <ins
        ref={insRef}
        className="adsbygoogle"
        style={{ display: "block", width: "100%", minWidth: "250px", minHeight: "100px" }}
        data-ad-client={client}
        data-ad-slot={slot}
        data-ad-format={format}
        data-full-width-responsive={responsive}
        {...(type === "in-article" ? { "data-ad-layout": "in-article" } : {})}
      />
    </aside>
  );
};
