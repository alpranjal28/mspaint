import { type LucideIcon, Minus, Plus } from "lucide-react";

export function ActionButton({
  onClick,
  label,
  icon: Icon,
  title = label,
  pressed,
  className = "",
}: {
  onClick: () => void;
  label: string;
  icon: LucideIcon;
  title?: string;
  /** Set for on/off toggles: shown like an active tool when on. */
  pressed?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={label}
      aria-pressed={pressed}
      className={`flex h-10 shrink-0 items-center gap-2 rounded-xl px-2.5 text-sm md:px-3 font-medium transition-colors ${
        pressed ? "bg-sun text-ink" : "text-white/70 hover:bg-white/10 hover:text-white"
      } ${className}`}
    >
      <Icon className="h-[18px] w-[18px]" strokeWidth={2.25} />
      {/* Labels only where the widest bar (a selection, Present) fits with them. */}
      <span className="hidden min-[1440px]:inline">{label}</span>
    </button>
  );
}

/** −, the zoom level (click: back to 100%), +. */
export function ZoomControls({
  percent,
  onZoomIn,
  onZoomOut,
  onReset,
}: {
  percent: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
}) {
  const iconButton =
    "grid h-10 w-8 place-items-center rounded-xl md:w-9 text-white/70 transition-colors hover:bg-white/10 hover:text-white";
  return (
    <div className="flex shrink-0 items-center" role="group" aria-label="Zoom">
      <button type="button" onClick={onZoomOut} title="Zoom out (-)" aria-label="Zoom out" aria-keyshortcuts="-" className={iconButton}>
        <Minus className="h-[18px] w-[18px]" strokeWidth={2.25} />
      </button>
      <button
        type="button"
        onClick={onReset}
        title="Reset to 100% (Shift+0)"
        aria-label={`Zoom ${percent}%. Reset to 100%`}
        aria-keyshortcuts="Shift+0"
        className="h-10 min-w-[3rem] rounded-xl px-1 md:min-w-[3.25rem] text-sm font-medium tabular-nums text-white/70 transition-colors hover:bg-white/10 hover:text-white"
      >
        {percent}%
      </button>
      <button type="button" onClick={onZoomIn} title="Zoom in (+)" aria-label="Zoom in" aria-keyshortcuts="+" className={iconButton}>
        <Plus className="h-[18px] w-[18px]" strokeWidth={2.25} />
      </button>
    </div>
  );
}

export function Divider({ vertical = false }: { vertical?: boolean }) {
  return (
    <div
      className={
        vertical ? "my-1 h-px w-6 shrink-0 bg-white/15" : "mx-0.5 h-6 w-px shrink-0 bg-white/15 md:mx-1"
      }
    />
  );
}
