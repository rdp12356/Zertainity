export function Logo({ className, decorative = false }: { className?: string; decorative?: boolean }) {
    return (
        <img
            src="/favicon.png"
            alt={decorative ? "" : "Zertainity logo"}
            width={256}
            height={256}
            decoding="async"
            className={`shrink-0 object-contain rounded-lg ${className || "h-8 w-8"}`}
        />
    );
}
