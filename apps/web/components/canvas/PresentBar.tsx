import { ChevronLeft, ChevronRight, Presentation, Users, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** The frame on show. `by`: following that person's presentation. */
export type PresentState = { name: string; index: number; total: number; by: string | null };

type Person = { connId: string; username: string };
/** Presenting: who in the room follows along, and who stepped out. */
export type Audience = { following: Person[]; away: Person[] };

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * For the presenter: how many follow along (and how many stepped out), and
 * on click, who. Hidden while nobody else is here.
 */
function AudienceButton({ audience }: { audience: Audience }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [open]);
  const { following, away } = audience;
  if (!following.length && !away.length) return null;
  const summary = `${following.length} following${away.length ? ` · ${away.length} stepped out` : ""}`;
  const names = (people: Person[]) => (
    <ul className="mt-1 space-y-0.5">
      {people.map((p) => (
        <li key={p.connId} className="truncate text-sm text-white">
          {p.username}
        </li>
      ))}
    </ul>
  );
  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(e) => {
        // Esc closes the list; it mustn't also end the presentation.
        if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Audience: ${summary}`}
        title="Who's following along"
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white"
      >
        <Users className="h-4 w-4" />
        <span className="tabular-nums">{following.length}</span>
        <span className="hidden sm:inline">following</span>
        {away.length > 0 && <span className="hidden text-white/50 sm:inline">· {away.length} stepped out</span>}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Audience"
          className="absolute bottom-full left-1/2 mb-3 w-56 -translate-x-1/2 rounded-2xl border border-white/10 bg-slate-panel/95 p-3 shadow-2xl shadow-black/40 backdrop-blur"
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-white/50">{count(following.length, "person following", "people following")}</p>
          {following.length ? names(following) : <p className="mt-1 text-sm text-white/60">Nobody right now.</p>}
          {away.length > 0 && (
            <>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-white/50">Stepped out</p>
              {names(away)}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Presenting: where we are, and the way through and out. Keys work too.
 * Following someone else's presentation, they move: it says whose it is, and
 * offers only a way out.
 */
export function PresentBar({
  state,
  audience,
  onPrev,
  onNext,
  onExit,
}: {
  state: PresentState;
  /** Presenting: who's following (null until the server says). */
  audience?: Audience | null;
  onPrev: () => void;
  onNext: () => void;
  onExit: () => void;
}) {
  const step = "flex h-9 w-9 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent";
  if (state.by) {
    return (
      <div className="fixed inset-x-3 bottom-4 z-30 flex justify-center md:bottom-6" role="region" aria-label="Presentation">
        <div className="flex max-w-full items-center gap-2 rounded-full border border-white/10 bg-slate-panel/95 p-1 pl-4 text-white shadow-2xl shadow-black/40 backdrop-blur select-none">
          <Presentation className="h-4 w-4 shrink-0 text-sun" />
          <span className="min-w-0 truncate text-sm font-medium" role="status">
            <span className="text-white/60">{state.by} is presenting · </span>
            {state.name}
            <span className="ml-2 tabular-nums text-white/50">
              {state.index + 1} / {state.total}
            </span>
          </span>
          <button
            type="button"
            onClick={onExit}
            className="ml-1 flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-semibold hover:bg-white/20"
            title="Back to the board; you can follow along again (Esc)"
          >
            <X className="h-4 w-4" /> Leave
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="fixed inset-x-3 bottom-4 z-30 flex justify-center md:bottom-6" role="region" aria-label="Presenting">
      <div className="flex max-w-full items-center gap-1 rounded-full border border-white/10 bg-slate-panel/95 p-1 text-white shadow-2xl shadow-black/40 backdrop-blur select-none">
        <button type="button" onClick={onPrev} disabled={state.index <= 0} className={step} aria-label="Previous frame" title="Previous (←)">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <span className="min-w-0 truncate px-2 text-sm font-medium" role="status">
          {state.name}
          <span className="ml-2 tabular-nums text-white/50">
            {state.index + 1} / {state.total}
          </span>
        </span>
        <button
          type="button"
          onClick={onNext}
          disabled={state.index >= state.total - 1}
          className={step}
          aria-label="Next frame"
          title="Next (→ or Space)"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
        {audience && <AudienceButton audience={audience} />}
        <button
          type="button"
          onClick={onExit}
          className="ml-1 flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-semibold hover:bg-white/20"
          title="Stop presenting (Esc)"
        >
          <X className="h-4 w-4" /> Exit
        </button>
      </div>
    </div>
  );
}
