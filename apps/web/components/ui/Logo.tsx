import Link from "next/link";

/** Wordmark with a little paint-blob mark. */
export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      className="group inline-flex items-center gap-2.5 text-ink"
      aria-label="MSPaint+ home"
    >
      <span className="relative grid h-9 w-9 place-items-center rounded-xl border-2 border-ink bg-sun shadow-hard-sm transition-transform group-hover:-rotate-6">
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
          <path
            d="M4 17c3-1 4-7 8-7s3 6 8 4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx="18" cy="6" r="2.5" className="fill-vermilion" />
        </svg>
      </span>
      <span className="font-display text-2xl leading-none tracking-tight">
        MSPaint<span className="text-vermilion">+</span>
      </span>
    </Link>
  );
}
