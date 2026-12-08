import { ChevronLeft, ChevronRight, Presentation, X } from "lucide-react";

/** The frame on show. `by`: following that person's presentation. */
export type PresentState = { name: string; index: number; total: number; by: string | null };

/**
 * Presenting: where we are, and the way through and out. Keys work too.
 * Following someone else's presentation, they move: it says whose it is, and
 * offers only a way out.
 */
export function PresentBar({
  state,
  onPrev,
  onNext,
  onExit,
}: {
  state: PresentState;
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
