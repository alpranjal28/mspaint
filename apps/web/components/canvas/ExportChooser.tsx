import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type ExportFormat } from "../../draw/Game";
import { PANEL } from "./styles";

export const EXPORT_FORMATS: { format: ExportFormat; label: string; hint: string }[] = [
  { format: "png", label: "PNG image", hint: "Pixels, at 2x" },
  { format: "svg", label: "SVG", hint: "Vectors: sharp at any size, editable" },
  { format: "pdf", label: "PDF", hint: "One page, to print or send" },
];

/** The chevron beside Export: the same export, in another format. */
export function ExportChooser({ onExport }: { onExport: (f: ExportFormat) => void }) {
  const [at, setAt] = useState<{ right: number; bottom: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    list.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !trigger.current?.contains(t)) setAt(null);
    };
    const away = () => setAt(null);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", away);
    };
  }, [at]);
  const open = () => {
    const r = trigger.current?.getBoundingClientRect();
    // Above the action bar, right edges lined up.
    if (r) setAt({ right: Math.max(8, window.innerWidth - r.right), bottom: window.innerHeight - r.top + 8 });
  };
  const onKey = (e: React.KeyboardEvent) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      setAt(null);
      trigger.current?.focus();
    }
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={() => (at ? setAt(null) : open())}
        aria-label="Export as"
        title="Export as PNG, SVG or PDF"
        aria-haspopup="menu"
        aria-expanded={!!at}
        className="-ml-1 flex h-10 w-5 shrink-0 items-center justify-center rounded-lg text-white/50 transition-colors hover:bg-white/10 hover:text-white"
      >
        <ChevronDown className="h-3.5 w-3.5" strokeWidth={2.5} />
      </button>
      {at &&
        createPortal(
          <div
            ref={list}
            role="menu"
            aria-label="Export as"
            onKeyDown={onKey}
            style={{ right: at.right, bottom: at.bottom }}
            className={`${PANEL} fixed z-50 w-64 flex-col items-stretch`}
          >
            {EXPORT_FORMATS.map((f) => (
              <button
                key={f.format}
                type="button"
                role="menuitem"
                onClick={() => {
                  setAt(null);
                  onExport(f.format);
                }}
                className="flex flex-col items-start rounded-lg px-3 py-2 text-left transition-colors hover:bg-white/10 focus:bg-white/10 focus:outline-none"
              >
                <span className="text-sm font-semibold text-white">{f.label}</span>
                <span className="text-xs text-white/55">{f.hint}</span>
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  );
}
