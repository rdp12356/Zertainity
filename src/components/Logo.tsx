export function Logo({ className, decorative = false }: { className?: string; decorative?: boolean }) {
    return (
        <img
            src="/favicon.svg"
            alt={decorative ? "" : "Zertainity logo"}
            width={256}
            height={256}
            decoding="async"
            className={`shrink-0 object-contain ${className || "h-8 w-8"}`}
        />
    );
}
