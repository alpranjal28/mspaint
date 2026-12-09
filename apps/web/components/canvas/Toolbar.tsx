import { ChevronDown, Lock, LockOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type ToolDef, type ToolGroupDef, Tools } from "./tools";
import { PANEL } from "./styles";

export function ToolButton({
  def,
  active,
  onSelect,
  showLabel = false,
  badge = 0,
}: {
  def: ToolDef;
  active: boolean;
  onSelect: (t: Tools) => void;
  showLabel?: boolean;
  /** A count on the corner (unread mentions on Comment); 0 hides it. */
  badge?: number;
}) {
  const Icon = def.icon;
  return (
    <button
      type="button"
      onClick={() => onSelect(def.tool)}
      title={badge ? `${def.label} (${def.shortcut}): ${badge} new mention${badge === 1 ? "" : "s"}` : `${def.label} (${def.shortcut})`}
      aria-label={def.label}
      aria-description={badge ? `${badge} unread mention${badge === 1 ? "" : "s"}` : undefined}
      aria-keyshortcuts={def.shortcut}
      aria-pressed={active}
      className={`relative flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-medium transition-colors ${
        active
          ? "bg-sun text-ink"
          : "text-white/70 hover:bg-white/10 hover:text-white"
      }`}
    >
      <Icon className="h-4 w-4" strokeWidth={2.25} />
      {badge > 0 && (
        <span
          data-badge
          className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-vermilion-dark px-1 text-[10px] font-bold leading-none text-white ring-2 ring-slate-panel"
        >
          {badge > 9 ? "9+" : badge}
        </span>
      )}
      {/* Only where the labelled bar fits between Rooms and the people list. */}
      {showLabel && <span className="hidden min-[1680px]:inline">{def.label}</span>}
    </button>
  );
}

/**
 * A family of tools in one slot: the button picks the tool it shows (the last
 * one used), the chevron opens the menu with the rest. Clicking the button
 * again while its tool is active opens the menu too (handy on touch).
 */
export function ToolGroup({
  group,
  shown,
  selected,
  onSelect,
  showLabel = false,
}: {
  group: ToolGroupDef;
  shown: Tools;
  selected: Tools;
  onSelect: (t: Tools) => void;
  showLabel?: boolean;
}) {
  const [menu, setMenu] = useState<{ left: number; top: number } | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const def = group.tools.find((d) => d.tool === shown) ?? group.tools[0]!;
  const active = group.tools.some((d) => d.tool === selected);
  const Icon = def.icon;

  const openMenu = () => {
    const r = anchor.current?.getBoundingClientRect();
    if (r) setMenu({ left: Math.min(r.left, window.innerWidth - 200), top: r.bottom + 8 });
  };
  const close = (refocus = false) => {
    setMenu(null);
    if (refocus) anchor.current?.querySelector("button")?.focus();
  };
  useEffect(() => {
    if (!menu) return;
    // Start on the chosen tool, so arrows move from there.
    (list.current?.querySelector("[aria-checked='true']") as HTMLElement | null)?.focus();
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !anchor.current?.contains(t)) close();
    };
    const away = () => close();
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", away);
    };
  }, [menu]);

  const onMenuKey = (e: React.KeyboardEvent) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[role='menuitemradio']") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    }
  };

  return (
    <div
      ref={anchor}
      className={`flex h-9 shrink-0 items-center rounded-lg transition-colors ${
        active ? "bg-sun text-ink" : "text-white/70 hover:bg-white/10 hover:text-white"
      }`}
    >
      <button
        type="button"
        onClick={() => (active && selected === def.tool && !menu ? openMenu() : onSelect(def.tool))}
        title={`${def.label} (${def.shortcut})`}
        aria-label={def.label}
        aria-keyshortcuts={def.shortcut}
        aria-pressed={active}
        className="flex h-9 items-center gap-1.5 pl-2 pr-0 text-sm font-medium"
      >
        <Icon className="h-4 w-4" strokeWidth={2.25} />
        {showLabel && <span className="hidden min-[1680px]:inline">{def.label}</span>}
      </button>
      <button
        type="button"
        onClick={() => (menu ? close() : openMenu())}
        aria-label={`More ${group.label.toLowerCase()}`}
        title={`More ${group.label.toLowerCase()}`}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        // 24px wide: the smallest target WCAG 2.2 allows.
        className={`flex h-9 w-6 items-center justify-center rounded-r-lg ${active ? "text-ink/70" : "text-white/40"}`}
      >
        <ChevronDown className="h-3 w-3" strokeWidth={2.5} />
      </button>
      {/* In a portal: the bar scrolls sideways (overflow) and would clip it. */}
      {menu &&
        createPortal(
          <div
            ref={list}
            role="menu"
            aria-label={group.label}
            onKeyDown={onMenuKey}
            style={{ left: menu.left, top: menu.top }}
            className={`${PANEL} animate-rise fixed z-50 min-w-48 flex-col items-stretch`}
          >
            {group.tools.map((d) => {
              const ItemIcon = d.icon;
              const on = d.tool === selected;
              return (
                <button
                  key={d.tool}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  aria-keyshortcuts={d.shortcut}
                  onClick={() => {
                    onSelect(d.tool);
                    close(true);
                  }}
                  className={`flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium transition-colors focus:outline-none ${
                    on ? "bg-sun text-ink" : "text-white/80 hover:bg-white/10 hover:text-white focus:bg-white/10"
                  }`}
                >
                  <ItemIcon className="h-4 w-4" strokeWidth={2.25} />
                  <span className="flex-1">{d.label}</span>
                  <kbd className={`font-mono text-xs ${on ? "text-ink/60" : "text-white/40"}`}>{d.shortcut}</kbd>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}

/** Keeps the drawing tool active instead of switching to Select after each shape. */
export function LockButton({ locked, onToggle }: { locked: boolean; onToggle: () => void }) {
  const Icon = locked ? Lock : LockOpen;
  return (
    <button
      type="button"
      onClick={onToggle}
      title={
        locked
          ? "Tool locked: it stays active after each shape (Q)"
          : "Lock tool: keep drawing instead of switching to Select (Q)"
      }
      aria-label="Keep tool active"
      aria-keyshortcuts="Q"
      aria-pressed={locked}
      className={`flex h-9 items-center rounded-lg px-2 transition-colors ${
        locked ? "bg-sun text-ink" : "text-white/70 hover:bg-white/10 hover:text-white"
      }`}
    >
      <Icon className="h-4 w-4" strokeWidth={2.25} />
    </button>
  );
}
