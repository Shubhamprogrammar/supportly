function cn(...c: Array<string | false | undefined>) {
  return c.filter(Boolean).join(" ");
}

/** Supportly's mark: a chat bubble with a spark, on a brand gradient tile. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-brand ring-1 ring-inset ring-white/15",
        className,
      )}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" className="size-[60%]" fill="none">
        <path
          d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V16h0a2.5 2.5 0 0 1-2-2.45V6.5Z"
          fill="currentColor"
          fillOpacity=".95"
        />
        <path d="m12 7.2.75 1.8 1.8.75-1.8.75L12 12.3l-.75-1.8-1.8-.75 1.8-.75L12 7.2Z" fill="#6a3eeb" />
      </svg>
    </span>
  );
}

export function Logo({ className, size = "md" }: { className?: string; size?: "md" | "lg" }) {
  return (
    <span className={cn("flex items-center gap-2 font-semibold tracking-tight text-slate-900", size === "lg" ? "text-lg" : "text-[15px]", className)}>
      <LogoMark className={size === "lg" ? "size-8" : undefined} />
      Supportly
    </span>
  );
}
