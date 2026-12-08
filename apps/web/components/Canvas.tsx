import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Circle,
  Diamond,
  Eraser,
  Hand,
  LocateFixed,
  Grid3x3,
  Lock,
  LockOpen,
  Minus,
  MousePointer2,
  Pencil,
  Highlighter,
  WandSparkles,
  Redo2,
  BringToFront,
  Download,
  Eye,
  Plus,
  Scan,
  SendToBack,
  Square,
  SquareRoundCorner,
  Triangle,
  Type,
  Undo2,
  Check,
  StickyNote,
  MessageCircle,
  Frame,
  Presentation,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  X,
  Group,
  Ungroup,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { Game, STICKY_DEFAULT_COLOR, type ExportFormat } from "../draw/Game";
import { markMentionsRead } from "../draw/http";
import { useComments } from "./useComments";
import { CommentsPanel } from "./CommentsPanel";
import type { LinkState, RoomConnection } from "../draw/connection";
import { Spinner } from "./ui/PageLoader";
import type { FillStyle } from "../draw/http";
import { JoinRequests, type JoinRequest } from "./JoinRequests";

export enum Tools {
  Rect = "rect",
  Ellipse = "ellipse",
  Pencil = "pencil",
  Highlighter = "highlighter",
  Line = "line",
  Interact = "interact",
  Eraser = "eraser",
  Hand = "hand",
  Text = "text",
  Arrow = "arrow",
  RoundRect = "roundrect",
  Diamond = "diamond",
  Triangle = "triangle",
  Laser = "laser",
  Sticky = "sticky",
  Frame = "frame",
  Comment = "comment",
}

type ToolDef = { tool: Tools; label: string; icon: LucideIcon; shortcut: string };

const NAV_TOOLS: ToolDef[] = [
  { tool: Tools.Hand, label: "Hand", icon: Hand, shortcut: "H" },
  { tool: Tools.Interact, label: "Select", icon: MousePointer2, shortcut: "V" },
];
const DRAW_TOOLS: ToolDef[] = [
  { tool: Tools.Text, label: "Text", icon: Type, shortcut: "T" },
  { tool: Tools.Sticky, label: "Sticky note", icon: StickyNote, shortcut: "N" },
  { tool: Tools.Line, label: "Line", icon: Minus, shortcut: "L" },
  { tool: Tools.Arrow, label: "Arrow", icon: ArrowUpRight, shortcut: "A" },
  { tool: Tools.Pencil, label: "Pencil", icon: Pencil, shortcut: "P" },
  { tool: Tools.Highlighter, label: "Highlighter", icon: Highlighter, shortcut: "M" },
  { tool: Tools.Laser, label: "Laser", icon: WandSparkles, shortcut: "K" },
  { tool: Tools.Comment, label: "Comment", icon: MessageCircle, shortcut: "C" },
];
const SHAPE_TOOLS: ToolDef[] = [
  { tool: Tools.Rect, label: "Rectangle", icon: Square, shortcut: "R" },
  { tool: Tools.RoundRect, label: "Rounded", icon: SquareRoundCorner, shortcut: "U" },
  { tool: Tools.Ellipse, label: "Ellipse", icon: Circle, shortcut: "O" },
  { tool: Tools.Diamond, label: "Diamond", icon: Diamond, shortcut: "D" },
  { tool: Tools.Triangle, label: "Triangle", icon: Triangle, shortcut: "G" },
  { tool: Tools.Frame, label: "Frame", icon: Frame, shortcut: "F" },
];
const SHAPE_TOOL_SET = new Set(SHAPE_TOOLS.map((d) => d.tool));

/**
 * Tools of one family share a slot in the bar: it shows the last one used,
 * and a menu holds the rest. Shortcuts still pick any of them directly.
 */
type ToolGroupDef = { id: string; label: string; tools: ToolDef[] };
type ToolItem = ToolDef | ToolGroupDef;
const isGroup = (i: ToolItem): i is ToolGroupDef => "tools" in i;
const pick = (defs: ToolDef[], ...tools: Tools[]) => tools.map((t) => defs.find((d) => d.tool === t)!);
const DRAW_ITEMS: ToolItem[] = [
  ...pick(DRAW_TOOLS, Tools.Text, Tools.Sticky),
  { id: "lines", label: "Lines", tools: pick(DRAW_TOOLS, Tools.Line, Tools.Arrow) },
  { id: "pens", label: "Pens", tools: pick(DRAW_TOOLS, Tools.Pencil, Tools.Highlighter) },
  ...pick(DRAW_TOOLS, Tools.Laser, Tools.Comment),
];
// The two shapes used most have their own buttons; the third slot holds the rest.
const SHAPE_ITEMS: ToolItem[] = [
  ...pick(SHAPE_TOOLS, Tools.Rect, Tools.Ellipse),
  { id: "shapes", label: "Shapes", tools: pick(SHAPE_TOOLS, Tools.RoundRect, Tools.Diamond, Tools.Triangle) },
  ...pick(SHAPE_TOOLS, Tools.Frame),
];
const GROUP_OF = new Map(
  [...DRAW_ITEMS, ...SHAPE_ITEMS].filter(isGroup).flatMap((g) => g.tools.map((d) => [d.tool, g.id] as const))
);
const ERASE_TOOLS: ToolDef[] = [
  { tool: Tools.Eraser, label: "Eraser", icon: Eraser, shortcut: "E" },
];

const TOOL_BY_KEY = new Map(
  [...NAV_TOOLS, ...DRAW_TOOLS, ...SHAPE_TOOLS, ...ERASE_TOOLS].map((d) => [
    d.shortcut.toLowerCase(),
    d.tool,
  ])
);

// Light enough to read on the dark canvas.
const PALETTE = [
  { name: "White", value: "#FFFFFF" },
  { name: "Red", value: "#FF6B6B" },
  { name: "Orange", value: "#FFA94D" },
  { name: "Yellow", value: "#FFD43B" },
  { name: "Green", value: "#51CF66" },
  { name: "Blue", value: "#4DABF7" },
  { name: "Violet", value: "#B197FC" },
  { name: "Gray", value: "#868E96" },
];
const WIDTHS = [
  { name: "Thin", value: 2 },
  { name: "Medium", value: 4 },
  { name: "Bold", value: 8 },
];
const FILLS: { name: string; value: FillStyle }[] = [
  { name: "No fill", value: "none" },
  { name: "Solid fill", value: "solid" },
  { name: "Hatched fill", value: "hatch" },
  { name: "Rough fill", value: "rough" },
];

/** A small preview of a fill style: outline in `color`, interior in `fillColor`. */
function FillSwatch({
  fill,
  color,
  fillColor = color,
}: {
  fill: FillStyle;
  color: string;
  fillColor?: string;
}) {
  const background =
    fill === "solid"
      ? { backgroundColor: `color-mix(in srgb, ${fillColor} 45%, transparent)` }
      : fill === "hatch"
        ? {
            backgroundImage: `repeating-linear-gradient(-45deg, ${fillColor} 0 1.5px, transparent 1.5px 4.5px)`,
          }
        : {};
  return (
    <span
      className="relative h-5 w-5 overflow-hidden rounded-[5px] border-2"
      style={{ borderColor: color, ...background }}
    >
      {(fill === "rough" || fill === "scribble") && (
        <svg viewBox="0 0 16 16" className="absolute inset-0 h-full w-full" aria-hidden>
          {/* Doubled, slightly bowed slanted strokes: a sketched hachure. */}
          <path
            d="M-2 7 Q3 2.5 7 -2 M-1.5 8 Q3.5 3 7.5 -1.5 M-2 14 Q6 7 14 -2 M-1 14.8 Q6.5 7.5 14.5 -1 M4 18 Q11 11 18 4 M4.8 18.4 Q11.5 11.5 18.5 4.6"
            fill="none"
            stroke={fillColor}
            strokeWidth="1"
            strokeLinecap="round"
          />
        </svg>
      )}
      {fill === "none" && (
        <span
          className="absolute left-1/2 top-1/2 h-[2px] w-[140%] -translate-x-1/2 -translate-y-1/2 -rotate-45"
          style={{ backgroundColor: color }}
        />
      )}
    </span>
  );
}

function ToolButton({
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
          className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-vermilion px-1 text-[10px] font-bold leading-none text-white ring-2 ring-slate-panel"
        >
          {badge > 9 ? "9+" : badge}
        </span>
      )}
      {/* Only where the labelled bar fits between Rooms and the people list. */}
      {showLabel && <span className="hidden min-[1640px]:inline">{def.label}</span>}
    </button>
  );
}

/**
 * A family of tools in one slot: the button picks the tool it shows (the last
 * one used), the chevron opens the menu with the rest. Clicking the button
 * again while its tool is active opens the menu too (handy on touch).
 */
function ToolGroup({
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
        className="flex h-9 items-center gap-1.5 pl-2 pr-0.5 text-sm font-medium"
      >
        <Icon className="h-4 w-4" strokeWidth={2.25} />
        {showLabel && <span className="hidden min-[1640px]:inline">{def.label}</span>}
      </button>
      <button
        type="button"
        onClick={() => (menu ? close() : openMenu())}
        aria-label={`More ${group.label.toLowerCase()}`}
        title={`More ${group.label.toLowerCase()}`}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        className={`flex h-9 w-4 items-center justify-center rounded-r-lg ${active ? "text-ink/70" : "text-white/40"}`}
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
function LockButton({ locked, onToggle }: { locked: boolean; onToggle: () => void }) {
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

const EXPORT_FORMATS: { format: ExportFormat; label: string; hint: string }[] = [
  { format: "png", label: "PNG image", hint: "Pixels, at 2x" },
  { format: "svg", label: "SVG", hint: "Vectors: sharp at any size, editable" },
  { format: "pdf", label: "PDF", hint: "One page, to print or send" },
];

/** The chevron beside Export: the same export, in another format. */
function ExportChooser({ onExport }: { onExport: (f: ExportFormat) => void }) {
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

/** The frame on show. `by`: following that person's presentation. */
type PresentState = { name: string; index: number; total: number; by: string | null };

/**
 * Presenting: where we are, and the way through and out. Keys work too.
 * Following someone else's presentation, they move: it says whose it is, and
 * offers only a way out.
 */
function PresentBar({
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

function ActionButton({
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
function ZoomControls({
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

type PresenceUser = { connId: string; userId: string; username: string; color: string };
const MAX_AVATARS = 5;

/** Who else is here. Click someone to follow their view; again to stop. */
function PresenceList({
  users,
  following,
  onFollow,
}: {
  users: PresenceUser[];
  following: string | null;
  onFollow: (connId: string | null) => void;
}) {
  if (!users.length) return null;
  const shown = users.slice(0, MAX_AVATARS);
  const rest = users.length - shown.length;
  return (
    <div className="flex items-center" role="group" aria-label="People in this room">
      {shown.map((u) => {
        const active = following === u.connId;
        return (
          <button
            key={u.connId}
            type="button"
            onClick={() => onFollow(active ? null : u.connId)}
            title={active ? `Stop following ${u.username}` : `Follow ${u.username}`}
            aria-label={active ? `Stop following ${u.username}` : `Follow ${u.username}`}
            aria-pressed={active}
            className={`-ml-2 grid h-9 w-9 place-items-center rounded-full border-2 text-sm font-semibold text-ink transition-transform first:ml-0 hover:z-10 hover:-translate-y-0.5 ${
              active ? "z-10 border-white" : "border-slate-panel"
            }`}
            style={{ backgroundColor: u.color }}
          >
            {u.username.trim().charAt(0).toUpperCase() || "?"}
          </button>
        );
      })}
      {rest > 0 && (
        <span
          className="-ml-2 grid h-9 min-w-9 place-items-center rounded-full border-2 border-slate-panel bg-slate-panel px-2 text-xs font-medium text-white/70"
          title={users.slice(MAX_AVATARS).map((u) => u.username).join(", ")}
        >
          +{rest}
        </span>
      )}
    </div>
  );
}

function Divider({ vertical = false }: { vertical?: boolean }) {
  return (
    <div
      className={
        vertical ? "my-1 h-px w-6 shrink-0 bg-white/15" : "mx-0.5 h-6 w-px shrink-0 bg-white/15 md:mx-1"
      }
    />
  );
}

type ColorTarget = "stroke" | "fill";

/** Colours a note can be: all light enough for its dark text. */
const NOTE_COLORS = PALETTE.filter((c) => c.name !== "Gray");

/** With the sticky-note tool: just the colour of the next note. */
function NoteColorPanel({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className={`${PANEL} flex-col`} role="radiogroup" aria-label="Note colour">
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {NOTE_COLORS.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            onClick={() => onChange(c.value)}
            title={`${c.name} note`}
            aria-label={`${c.name} note`}
            aria-checked={value === c.value}
            className={`grid h-8 w-8 place-items-center rounded-lg transition-colors ${
              value === c.value ? "bg-white/15" : "hover:bg-white/10"
            }`}
          >
            <span
              className={`h-5 w-5 rounded-[3px] ${
                value === c.value ? "ring-2 ring-sun ring-offset-2 ring-offset-slate-panel" : ""
              }`}
              style={{ backgroundColor: c.value }}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

function StylePanel({
  color,
  strokeWidth,
  fill,
  fillColor,
  showFill,
  onColor,
  onWidth,
  onFill,
  onFillColor,
}: {
  color: string;
  strokeWidth: number;
  fill: FillStyle;
  fillColor: string;
  showFill: boolean;
  onColor: (c: string) => void;
  onWidth: (w: number) => void;
  onFill: (f: FillStyle) => void;
  onFillColor: (c: string) => void;
}) {
  const [picked, setPicked] = useState<ColorTarget>("stroke");
  // Tools without a fill (pencil, line, text) only ever colour the line.
  const target: ColorTarget = showFill ? picked : "stroke";
  const current = target === "fill" ? fillColor : color;
  const pick = target === "fill" ? onFillColor : onColor;
  const targets: { value: ColorTarget; name: string }[] = [
    { value: "stroke", name: "Line colour" },
    { value: "fill", name: "Fill colour" },
  ];

  return (
    <div className={`${PANEL} flex-col`} role="group" aria-label="Stroke style">
      {showFill && (
        <>
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2" role="radiogroup" aria-label="Colour applies to">
            {targets.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={target === t.value}
                onClick={() => setPicked(t.value)}
                title={t.name}
                aria-label={t.name}
                className={`grid h-8 w-8 place-items-center rounded-lg transition-colors ${
                  target === t.value ? "bg-sun" : "hover:bg-white/10"
                }`}
              >
                {t.value === "stroke" ? (
                  <span
                    className="h-5 w-5 rounded-full border-[3px]"
                    style={{ borderColor: target === t.value ? "#1B1A1F" : color }}
                  />
                ) : (
                  <span
                    className="h-5 w-5 rounded-[5px] border-2"
                    style={{
                      borderColor: target === t.value ? "#1B1A1F" : "transparent",
                      backgroundColor: fillColor,
                    }}
                  />
                )}
              </button>
            ))}
          </div>
          <Divider vertical />
        </>
      )}
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {PALETTE.map((c) => (
          <button
            key={c.value}
            type="button"
            onClick={() => pick(c.value)}
            title={c.name}
            aria-label={`${c.name} ${target === "fill" ? "fill" : "stroke"}`}
            aria-pressed={current === c.value}
            className={`grid h-8 w-8 place-items-center rounded-lg transition-colors ${
              current === c.value ? "bg-white/15" : "hover:bg-white/10"
            }`}
          >
            <span
              className={`h-5 w-5 ${target === "fill" ? "rounded-[5px]" : "rounded-full"} ${
                current === c.value ? "ring-2 ring-sun ring-offset-2 ring-offset-slate-panel" : ""
              }`}
              style={{ backgroundColor: c.value }}
            />
          </button>
        ))}
      </div>
      <Divider vertical />
      {WIDTHS.map((w) => (
        <button
          key={w.value}
          type="button"
          onClick={() => onWidth(w.value)}
          title={w.name}
          aria-label={`${w.name} stroke`}
          aria-pressed={strokeWidth === w.value}
          className={`grid h-8 w-8 place-items-center rounded-lg sm:w-full ${
            strokeWidth === w.value ? "bg-sun" : "hover:bg-white/10"
          }`}
        >
          <span
            className="w-5 rounded-full"
            style={{
              height: Math.max(2, w.value * 0.75),
              backgroundColor: strokeWidth === w.value ? "#1B1A1F" : color,
            }}
          />
        </button>
      ))}
      {showFill && (
        <>
          <Divider vertical />
          {FILLS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => onFill(f.value)}
              title={f.name}
              aria-label={f.name}
              aria-pressed={fill === f.value}
              className={`grid h-8 w-8 place-items-center rounded-lg sm:w-full ${
                fill === f.value ? "bg-sun" : "hover:bg-white/10"
              }`}
            >
              {fill === f.value ? (
                <FillSwatch fill={f.value} color="#1B1A1F" />
              ) : (
                <FillSwatch fill={f.value} color={color} fillColor={fillColor} />
              )}
            </button>
          ))}
        </>
      )}
    </div>
  );
}

const PANEL =
  "flex items-center gap-1 rounded-2xl border border-white/10 bg-slate-panel/95 p-1.5 shadow-2xl shadow-black/40 backdrop-blur";
/** The tool bars: the same panel, a little tighter. */
const TOOLBAR = PANEL.replace("gap-1", "gap-0.5").replace("p-1.5", "p-1").replace("rounded-2xl", "rounded-xl");

type SyncState = { pending: number; stale: boolean; resyncing: boolean };

const changes = (n: number) => (n === 1 ? "1 change" : `${n} changes`);

/**
 * Says when the live link is down and what happens to edits meanwhile, then
 * confirms once it's back and everything is saved. Quiet while all is well.
 */
function ConnectionBanner({ conn, link, sync }: { conn: RoomConnection; link: LinkState; sync: SyncState }) {
  const [now, setNow] = useState(() => Date.now());
  // "Back online" shows briefly after a drop, once nothing is left to save.
  const [recovered, setRecovered] = useState(false);
  const wasDown = useRef(false);

  useEffect(() => {
    if (link !== "reconnecting") return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [link]);

  useEffect(() => {
    if (link === "reconnecting") {
      wasDown.current = true;
      setRecovered(false);
    } else if (link === "open" && wasDown.current && !sync.resyncing && sync.pending === 0) {
      wasDown.current = false;
      setRecovered(true);
      const t = window.setTimeout(() => setRecovered(false), 3_000);
      return () => clearTimeout(t);
    }
  }, [link, sync.resyncing, sync.pending]);

  let body: ReactNode = null;
  if (link === "reconnecting") {
    const wait = conn.retryAt ? Math.ceil((conn.retryAt - now) / 1000) : 0;
    body = (
      <div className="flex items-center gap-3 rounded-2xl bg-sun py-2 pl-3 pr-2 text-ink shadow-2xl shadow-black/40">
        <WifiOff className="h-5 w-5 shrink-0" aria-hidden />
        <div className="min-w-0 text-sm">
          <p className="font-semibold">
            Connection lost. {wait > 0 ? `Retrying in ${wait}s` : "Reconnecting…"}
          </p>
          <p className="text-ink/75">
            {sync.pending > 0
              ? `${changes(sync.pending)} waiting. Keep going: they'll save when you're back.`
              : "Keep going: your changes will save when you're back."}
          </p>
        </div>
        {wait > 0 && (
          <button
            type="button"
            onClick={() => conn.retryNow()}
            className="shrink-0 rounded-xl bg-ink/10 px-3 py-1.5 text-sm font-semibold hover:bg-ink/20"
          >
            Retry now
          </button>
        )}
      </div>
    );
  } else if (link === "open" && (sync.resyncing || (sync.pending > 0 && sync.stale))) {
    body = (
      <div className="flex items-center gap-2 rounded-full border border-white/10 bg-slate-panel/95 px-4 py-2 text-sm font-medium text-white/80 shadow-2xl shadow-black/40">
        <Spinner className="h-4 w-4" />
        {sync.pending > 0 ? `Saving ${changes(sync.pending)}…` : "Catching up…"}
      </div>
    );
  } else if (recovered) {
    body = (
      <div className="flex items-center gap-2 rounded-full bg-mint px-4 py-2 text-sm font-semibold text-ink shadow-2xl shadow-black/40">
        <Check className="h-4 w-4" aria-hidden /> Back online. Everything's saved.
      </div>
    );
  }

  return (
    <div role="status" aria-live="polite" aria-label="Connection" className="pointer-events-auto max-w-lg">
      {body}
    </div>
  );
}

// What a view-only member gets: look around, and point.
// Commenting doesn't change the drawing: viewers may.
const VIEW_TOOLS = new Set<Tools>([Tools.Hand, Tools.Laser, Tools.Comment]);

export default function Canvas({
  roomId,
  conn,
  initialRole = "editor",
}: {
  roomId: number;
  /** The live link; it survives drops, so the canvas stays up while it reconnects. */
  conn: RoomConnection;
  /** From the server's "subscribed"; it can change live ("role" messages). */
  initialRole?: "editor" | "viewer";
}) {
  const [role, setRole] = useState(initialRole);
  const readOnly = role === "viewer";
  // For the shortcut handler, which is registered once.
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [selectedTool, setSelectedTool] = useState<Tools>(Tools.Hand);
  // Which tool each grouped slot shows: the last one used, remembered per browser.
  const [groupPicks, setGroupPicks] = useState<Record<string, Tools>>(() => {
    try {
      return JSON.parse((typeof window !== "undefined" && localStorage.getItem("mspaint:tool-picks")) || "{}");
    } catch {
      return {};
    }
  });
  useEffect(() => {
    const group = GROUP_OF.get(selectedTool);
    if (!group || groupPicks[group] === selectedTool) return;
    const next = { ...groupPicks, [group]: selectedTool };
    setGroupPicks(next);
    localStorage.setItem("mspaint:tool-picks", JSON.stringify(next));
  }, [selectedTool, groupPicks]);
  const [game, setGame] = useState<Game>();
  const [zoomPercent, setZoomPercent] = useState(100);
  const [presence, setPresence] = useState<PresenceUser[]>([]);
  const [following, setFollowing] = useState<string | null>(null);
  const [link, setLink] = useState<LinkState>(conn.state);
  const [sync, setSync] = useState<SyncState>({ pending: 0, stale: false, resyncing: false });
  // Leaving with unsaved changes takes a second click.
  const [leaveArmed, setLeaveArmed] = useState(false);
  useEffect(() => conn.subscribe(setLink), [conn]);
  const [isInteracting, setIsInteracting] = useState(false);
  // Only the owner's connection ever receives these.
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [color, setColor] = useState(PALETTE[0]!.value);
  const [strokeWidth, setStrokeWidth] = useState(WIDTHS[0]!.value);
  const [fill, setFill] = useState<FillStyle>("none");
  const [fillColor, setFillColor] = useState(PALETTE[0]!.value);
  // Remembered per browser, like the other working preferences.
  const [noteColor, setNoteColor] = useState(
    () => (typeof window !== "undefined" && localStorage.getItem("mspaint:note-color")) || STICKY_DEFAULT_COLOR
  );
  const changeNoteColor = (c: string) => {
    setNoteColor(c);
    localStorage.setItem("mspaint:note-color", c);
  };
  const [selectionCount, setSelectionCount] = useState(0);
  // The selection is all pictures: no style panel for them.
  const [onlyImages, setOnlyImages] = useState(false);
  const [grouping, setGrouping] = useState({ canGroup: false, canUngroup: false });
  // Frames in the room (for Present), and the one on show while presenting.
  const [frameCount, setFrameCount] = useState(0);
  const [presenting, setPresenting] = useState<PresentState | null>(null);
  // Images being added (pasted, dropped), and the last thing that went wrong.
  const [uploads, setUploads] = useState<{ pending: number; waiting: boolean; error: string | null }>({
    pending: 0,
    waiting: false,
    error: null,
  });
  useEffect(() => {
    if (!uploads.error) return;
    const t = window.setTimeout(() => setUploads((u) => ({ ...u, error: null })), 6_000);
    return () => clearTimeout(t);
  }, [uploads.error]);
  // Someone else presenting to the room, and whether we're following along.
  const [roomPresenter, setRoomPresenter] = useState<{ username: string; watching: boolean } | null>(null);

  // --- Comments ---
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState<string | null>(null);
  const [commentFocus, setCommentFocus] = useState<string | null>(null);
  const [commentHint, setCommentHint] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [missingShapes, setMissingShapes] = useState<Set<string>>(new Set());
  // The room's comments, live, with an outbox for writes (see useComments).
  const room = useComments(roomId, conn, link, (id) => !!gameRef.current?.unsavedShape(id));
  const { comments, unread, setUnread } = room;
  const commentsRef = useRef(room);
  commentsRef.current = room;
  // Those seen in this opening of the panel: flagged "Mentions you" until it closes.
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const presentingRef = useRef(false);
  presentingRef.current = !!presenting;
  // Remembered per browser: it's a working preference, not part of the room.
  const [gridSnap, setGridSnap] = useState(
    () => typeof window !== "undefined" && localStorage.getItem("mspaint:grid-snap") === "1"
  );
  const [toolLocked, setToolLocked] = useState(
    () => typeof window !== "undefined" && localStorage.getItem("mspaint:tool-lock") === "1"
  );
  const toggleLock = () =>
    setToolLocked((on) => {
      localStorage.setItem("mspaint:tool-lock", on ? "0" : "1");
      return !on;
    });
  useEffect(() => {
    game?.setToolLock(toolLocked);
  }, [game, toolLocked]);

  // The shortcut handler below is registered once, so it reads game from here.
  const gameRef = useRef<Game | undefined>(undefined);
  useEffect(() => {
    gameRef.current = game;
  }, [game]);

  /** Downloads the selection, or the whole board, as a PNG. */
  /** Downloads the selection, a frame's area, or the whole board. */
  const exportImage = async (format: ExportFormat = "png") => {
    const file = await gameRef.current?.exportFile(format);
    if (!file) return; // empty board
    // One frame: its name in the file name ("draw-app-room-12-user-flow.svg").
    const slug = file.name
      ?.toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40);
    const url = URL.createObjectURL(file.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `draw-app-room-${roomId}${slug ? `-${slug}` : ""}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const toggleGrid = () =>
    setGridSnap((on) => {
      localStorage.setItem("mspaint:grid-snap", on ? "0" : "1");
      return !on;
    });

  useEffect(() => {
    game?.setGridSnap(gridSnap);
  }, [game, gridSnap]);

  useEffect(() => {
    game?.setNoteColor(noteColor);
  }, [game, noteColor]);

  // Single-key tool shortcuts. Game handles undo/redo/delete/duplicate itself.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      // Presenting: Game has the keys (next, previous, Esc).
      if (presentingRef.current) return;
      if ((e.ctrlKey || e.metaKey) && e.key === "'") {
        e.preventDefault();
        toggleGrid();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        exportImage();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Zoom: + and - (no Ctrl, so the browser's own page zoom still works),
      // Shift+1 to fit, Shift+0 for 100%.
      const zoom =
        e.key === "+" || e.key === "="
          ? () => gameRef.current?.zoomIn()
          : e.key === "-" || e.key === "_"
            ? () => gameRef.current?.zoomOut()
            : e.shiftKey && e.code === "Digit1"
              ? () => gameRef.current?.zoomToFit()
              : e.shiftKey && e.code === "Digit0"
                ? () => gameRef.current?.resetZoom()
                : null;
      if (zoom) {
        e.preventDefault();
        zoom();
        return;
      }
      if (e.key.toLowerCase() === "q") {
        if (readOnlyRef.current) return;
        e.preventDefault();
        toggleLock();
        return;
      }
      const tool = TOOL_BY_KEY.get(e.key.toLowerCase());
      if (tool && readOnlyRef.current && !VIEW_TOOLS.has(tool)) return;
      if (tool) {
        e.preventDefault();
        setSelectedTool(tool);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Opening the panel shows what mentions me, which counts as seeing it:
  // flag those threads for now, and clear the badge (here and on the server).
  useEffect(() => {
    if (!commentsOpen || !unread.size) return;
    const ids = [...unread];
    setFresh((f) => new Set([...f, ...ids]));
    setUnread(new Set());
    // Keep resolved threads that mention me in view, too.
    if (comments.some((c) => ids.includes(c.id) && (c.resolved || comments.find((r) => r.id === c.parentId)?.resolved)))
      setShowResolved(true);
    markMentionsRead(roomId, ids).catch(() => setUnread((u) => new Set([...u, ...ids])));
  }, [commentsOpen, unread, roomId, comments]);
  useEffect(() => {
    if (!commentsOpen) setFresh(new Set());
  }, [commentsOpen]);

  // The comment tool opens the panel.
  useEffect(() => {
    if (selectedTool === Tools.Comment) setCommentsOpen(true);
    else setCommentHint(null);
  }, [selectedTool]);

  // Pins on the canvas: shapes with open threads, counting their comments.
  useEffect(() => {
    if (!game) return;
    const roots = new Map(comments.filter((c) => !c.parentId && !c.resolved).map((c) => [c.id, c.shapeId]));
    const counts = new Map<string, number>();
    for (const c of comments) {
      const shapeId = roots.get(c.parentId ?? c.id);
      if (shapeId) counts.set(shapeId, (counts.get(shapeId) ?? 0) + 1);
    }
    game.setCommentPins(
      [...counts].map(([shapeId, count]) => ({ shapeId, count, active: commentsOpen && shapeId === commentFocus }))
    );
  }, [game, comments, commentFocus, commentsOpen]);

  const changeColor = (c: string) => {
    setColor(c);
    game?.setStyle({ color: c });
  };
  const changeWidth = (w: number) => {
    setStrokeWidth(w);
    game?.setStyle({ strokeWidth: w });
  };
  const changeFill = (f: FillStyle) => {
    setFill(f);
    game?.setStyle({ fill: f });
  };
  // Choosing a fill colour with no fill set means "fill it": switch to solid.
  const changeFillColor = (c: string) => {
    setFillColor(c);
    if (fill === "none") setFill("solid");
    game?.setStyle(fill === "none" ? { fillColor: c, fill: "solid" } : { fillColor: c });
  };
  const showStyle =
    !readOnly &&
    selectedTool !== Tools.Hand &&
    selectedTool !== Tools.Eraser &&
    selectedTool !== Tools.Laser &&
    selectedTool !== Tools.Comment &&
    // Frames have one look: a name and a quiet border.
    selectedTool !== Tools.Frame &&
    !(selectedTool === Tools.Interact && onlyImages);

  // View-only: the canvas refuses edits, and the tools that make them go.
  useEffect(() => {
    game?.setReadOnly(readOnly);
    if (readOnly) setSelectedTool((t) => (VIEW_TOOLS.has(t) ? t : Tools.Hand));
  }, [game, readOnly]);
  const allowed = (defs: ToolDef[]) => (readOnly ? defs.filter((d) => VIEW_TOOLS.has(d.tool)) : defs);
  const viewOnlyBadge = readOnly && (
    <span
      className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-white/70"
      title="You can look around, follow people, point with the laser and export. The owner can let you edit."
    >
      <Eye className="h-4 w-4" strokeWidth={2.25} />
      View only
    </span>
  );
  // Select tool too: it restyles the selection, which may hold shapes.
  const showFill = SHAPE_TOOL_SET.has(selectedTool) || selectedTool === Tools.Interact;

  useEffect(() => {
    if (game) {
      game.setTool(selectedTool);
    }
  }, [selectedTool, game]);

  // A new Game starts with default style; give it the panel's current choice.
  useEffect(() => {
    game?.setStyle({ color, strokeWidth, fill, fillColor });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game]);

  useEffect(() => {
    if (canvasRef.current) {
      const g = new Game(
        canvasRef.current,
        roomId,
        conn,
        selectedTool,
        () => setIsInteracting(true),
        () => setIsInteracting(false),
        (event) => {
          if (event.type === "join-requests") {
            setJoinRequests(event.requests as JoinRequest[]);
          } else if (event.type === "tool") {
            setSelectedTool(event.tool as Tools);
          } else if (event.type === "selection") {
            setSelectionCount(event.count as number);
            setOnlyImages(!!event.onlyImages);
            setGrouping({ canGroup: !!event.canGroup, canUngroup: !!event.canUngroup });
          } else if (commentsRef.current.onEvent(event)) {
            // comment, comment-deleted, comment-error: handled in useComments.
          } else if (event.type === "comment-open") {
            setCommentsOpen(true);
            setCommentFocus(event.shapeId as string);
            setCommentDraft(null);
          } else if (event.type === "comment-new") {
            setCommentsOpen(true);
            const shapeId = event.shapeId as string | null;
            setCommentDraft(shapeId);
            setCommentFocus(shapeId);
            setCommentHint(shapeId ? null : "Click a shape to comment on it.");
          } else if (event.type === "comment-missing") {
            setMissingShapes(new Set(event.shapeIds as string[]));
          } else if (event.type === "frames") {
            setFrameCount((event.frames as unknown[]).length);
          } else if (event.type === "present") {
            setPresenting(
              event.frameId
                ? {
                    name: event.name as string,
                    index: event.index as number,
                    total: event.total as number,
                    by: (event.by as string | null) ?? null,
                  }
                : null
            );
          } else if (event.type === "images") {
            const pending = event.pending as number;
            const error = (event.error as string | null) ?? null;
            const waiting = !!event.waiting;
            // A new batch starting clears an old error; one ending may bring one.
            setUploads((u) => ({ pending, waiting, error: error ?? (pending > u.pending ? null : u.error) }));
          } else if (event.type === "presenter") {
            const p = event.presenter as { username: string } | null;
            setRoomPresenter(p ? { username: p.username, watching: !!event.watching } : null);
          } else if (event.type === "role") {
            setRole(event.role === "viewer" ? "viewer" : "editor");
          } else if (event.type === "presence") {
            setPresence(event.users as PresenceUser[]);
            setFollowing((event.following as string | null) ?? null);
          } else if (event.type === "zoom") {
            setZoomPercent(event.percent as number);
          } else if (event.type === "sync") {
            setSync({
              pending: event.pending as number,
              stale: !!event.stale,
              resyncing: !!event.resyncing,
            });
          }
        }
      );
      setGame(g);
      return () => g.cleanup();
    }
    // Not canvasRef.current: it's null on the first render and set by the
    // time effects run, so listing it rebuilt the Game (and reloaded the board) once more.
  }, [roomId, conn]);

  // Closing the tab with changes not yet saved: the browser asks first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (!gameRef.current?.unsaved && !commentsRef.current.unsaved) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  useEffect(() => {
    if (!leaveArmed) return;
    const t = window.setTimeout(() => setLeaveArmed(false), 4_000);
    return () => clearTimeout(t);
  }, [leaveArmed]);

  const fade = presenting
    ? "pointer-events-none invisible opacity-0"
    : isInteracting
      ? "pointer-events-none opacity-40"
      : "opacity-100";
  const tool = (def: ToolDef, showLabel = false) => (
    <ToolButton
      key={def.tool}
      def={def}
      active={selectedTool === def.tool}
      onSelect={setSelectedTool}
      showLabel={showLabel}
      badge={def.tool === Tools.Comment ? unread.size : 0}
    />
  );
  const item = (i: ToolItem, showLabel = false) =>
    isGroup(i) ? (
      <ToolGroup
        key={i.id}
        group={i}
        shown={GROUP_OF.get(selectedTool) === i.id ? selectedTool : (groupPicks[i.id] ?? i.tools[0]!.tool)}
        selected={selectedTool}
        onSelect={setSelectedTool}
        showLabel={showLabel}
      />
    ) : (
      tool(i, showLabel)
    );

  return (
    <main className="bg-dots-dark relative h-dvh w-full overflow-hidden">
      {/* Pinned to the window, never sized by its own width/height attributes:
          with only a width set, a canvas keeps its first aspect ratio, so
          narrowing the window (fullscreen to split screen) left it short and
          the rest of the page dead. Game's ResizeObserver keeps its pixels in step. */}
      <canvas
        height={window.innerHeight}
        ref={canvasRef}
        width={window.innerWidth}
        className="absolute inset-0 block h-full w-full touch-none"
        style={{ touchAction: "none" }}
      />

      {/* Back to rooms */}
      <div className={`fixed left-4 top-4 z-30 transition-opacity duration-200 sm:left-6 sm:top-6 ${fade}`}>
        <Link
          href="/room"
          onClick={(e) => {
            if (!(sync.pending + room.unsaved) || leaveArmed) return;
            e.preventDefault();
            setLeaveArmed(true);
          }}
          // Same height as the tool bar beside it (36px buttons + padding + border).
          className={`${PANEL} h-[46px] px-3 py-0 text-sm font-medium ${
            leaveArmed ? "text-sun" : "text-white/80 hover:text-white"
          }`}
          aria-label={leaveArmed ? "Leave without saving" : "Back to rooms"}
          title="Back to rooms"
        >
          <ArrowLeft className="h-4 w-4" />
          <span className="hidden lg:inline">Rooms</span>
        </Link>
        {/* Below the button, not in it: a wider button would run under the tools. */}
        {leaveArmed && (
          <p
            role="alert"
            className="absolute left-0 top-full mt-2 w-max max-w-[16rem] rounded-xl bg-sun px-3 py-2 text-sm font-semibold text-ink shadow-2xl shadow-black/40"
          >
            {changes(sync.pending + room.unsaved)} not saved. Click again to leave anyway.
          </p>
        )}
      </div>

      {/* Stroke color & width */}
      {showStyle && (
        <div
          className={`fixed left-3 top-1/2 z-20 -translate-y-1/2 transition-opacity duration-200 select-none sm:left-6 ${fade}`}
        >
          {selectedTool === Tools.Sticky ? (
            <NoteColorPanel value={noteColor} onChange={changeNoteColor} />
          ) : (
          <StylePanel
            color={color}
            strokeWidth={strokeWidth}
            fill={fill}
            fillColor={fillColor}
            showFill={showFill}
            onColor={changeColor}
            onWidth={changeWidth}
            onFill={changeFill}
            onFillColor={changeFillColor}
          />
          )}
        </div>
      )}

      {/* Tools: mobile (top) */}
      <div className={`fixed left-0 right-0 top-4 z-20 flex justify-center pl-16 pr-3 transition-opacity duration-200 select-none sm:hidden ${fade}`}>
        <div className={`${TOOLBAR} scrollbar-hide max-w-full overflow-x-auto`}>
          {readOnly ? (
            <>
              {viewOnlyBadge}
              <Divider />
              {allowed(DRAW_TOOLS).map((d) => tool(d))}
            </>
          ) : (
            <>
              {DRAW_ITEMS.map((i) => item(i))}
              <Divider />
              {SHAPE_ITEMS.map((i) => item(i))}
            </>
          )}
        </div>
      </div>

      {/* Navigation tools: mobile (right edge) */}
      <div className={`fixed bottom-0 right-3 top-0 z-20 flex items-center transition-opacity duration-200 select-none sm:hidden ${fade}`}>
        <div className={`${TOOLBAR} flex-col`}>
          {!readOnly && (
            <>
              <LockButton locked={toolLocked} onToggle={toggleLock} />
              <Divider vertical />
            </>
          )}
          {allowed(NAV_TOOLS).map((d) => tool(d))}
          {!readOnly && (
            <>
              <Divider vertical />
              {ERASE_TOOLS.map((d) => tool(d))}
            </>
          )}
        </div>
      </div>

      {/* Tools: desktop. Its own lane between the Rooms button (left) and,
          on wide screens, the people in the room (right): it never runs under either. */}
      <div className={`fixed left-20 right-6 top-6 z-20 hidden justify-center transition-opacity duration-200 select-none sm:flex lg:left-36 xl:right-56 ${fade}`}>
        <div className={`${TOOLBAR} scrollbar-hide max-w-full overflow-x-auto`}>
          {readOnly ? (
            <>
              {viewOnlyBadge}
              <Divider />
              {allowed(NAV_TOOLS).map((d) => tool(d, true))}
              {allowed(DRAW_TOOLS).map((d) => tool(d, true))}
            </>
          ) : (
            <>
              <LockButton locked={toolLocked} onToggle={toggleLock} />
              <Divider />
              {NAV_TOOLS.map((d) => tool(d, true))}
              <Divider />
              {DRAW_ITEMS.map((i) => item(i, true))}
              <Divider />
              {SHAPE_ITEMS.map((i) => item(i, true))}
              <Divider />
              {ERASE_TOOLS.map((d) => tool(d, true))}
            </>
          )}
        </div>
      </div>

      {/* Who's here: top right (below the toolbar on smaller screens) */}
      <div className={`fixed right-3 top-[4.75rem] z-20 transition-opacity duration-200 select-none sm:right-6 sm:top-24 xl:top-7 ${fade}`}>
        <PresenceList users={presence} following={following} onFollow={(id) => game?.follow(id)} />
      </div>

      {/* Following someone: their colour around the screen, and a way out */}
      {(() => {
        const leader = following ? presence.find((u) => u.connId === following) : undefined;
        if (!leader) return null;
        return (
          <>
            <div
              className="pointer-events-none fixed inset-0 z-10 border-4"
              style={{ borderColor: leader.color }}
              aria-hidden
            />
            <div className="fixed bottom-20 left-1/2 z-30 -translate-x-1/2 md:bottom-24">
              <div
                className={`flex items-center gap-2 rounded-full py-1 pl-3 pr-1 text-sm font-medium text-ink shadow-lg ${
                  link === "reconnecting" ? "mb-[4.5rem]" : ""
                }`}
                style={{ backgroundColor: leader.color }}
                role="status"
              >
                Following {leader.username}
                <button
                  type="button"
                  onClick={() => game?.follow(null)}
                  className="rounded-full bg-ink/15 px-2.5 py-1 text-xs font-semibold hover:bg-ink/25"
                >
                  Stop
                </button>
              </div>
            </div>
          </>
        );
      })()}

      {/* Connection trouble, and recovery: bottom centre, above the quick actions */}
      <div className="pointer-events-none fixed inset-x-3 bottom-20 z-30 flex flex-col items-center gap-2 md:bottom-24">
        {(uploads.pending > 0 || uploads.error) && (
          <div
            role={uploads.error ? "alert" : "status"}
            aria-label="Images"
            className={`pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium shadow-2xl shadow-black/40 ${
              uploads.error ? "bg-vermilion text-white" : "border border-white/10 bg-slate-panel/95 text-white/80"
            }`}
          >
            {uploads.error ? (
              <>
                {uploads.error}
                <button
                  type="button"
                  onClick={() => setUploads((u) => ({ ...u, error: null }))}
                  className="-mr-2 rounded-full p-1 hover:bg-white/15"
                  aria-label="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            ) : (
              <>
                <Spinner className="h-4 w-4" />
                {uploads.waiting
                  ? uploads.pending === 1
                    ? "The image will be saved when you're back online"
                    : `${uploads.pending} images will be saved when you're back online`
                  : uploads.pending === 1
                    ? "Adding the image…"
                    : `Adding ${uploads.pending} images…`}
              </>
            )}
          </div>
        )}
        <ConnectionBanner conn={conn} link={link} sync={sync} />
      </div>

      {/* Quick actions */}
      <div
        className={`fixed bottom-4 left-1/2 z-20 -translate-x-1/2 transition-opacity duration-200 select-none md:bottom-6 md:left-auto md:right-6 md:translate-x-0 ${fade}`}
      >
        {/* On a narrow phone the bar scrolls sideways rather than run off-screen. */}
        <div
          className={`${PANEL.replace("gap-1", "gap-0.5 md:gap-1").replace("p-1.5", "p-1 md:p-1.5")} max-w-[calc(100vw-2rem)] overflow-x-auto [scrollbar-width:none]`}
        >
          {!readOnly && selectionCount > 0 && selectedTool === Tools.Interact && (
            <>
              <ActionButton onClick={() => game?.bringToFront()} label="To front" icon={BringToFront} />
              <ActionButton onClick={() => game?.sendToBack()} label="To back" icon={SendToBack} />
              {grouping.canGroup && (
                <ActionButton onClick={() => game?.groupSelected()} label="Group" title="Group (Ctrl+G): select and move as one" icon={Group} />
              )}
              {grouping.canUngroup && (
                <ActionButton onClick={() => game?.ungroupSelected()} label="Ungroup" title="Ungroup (Ctrl+Shift+G)" icon={Ungroup} />
              )}
              <Divider />
            </>
          )}
          {!readOnly && (
            <>
              <ActionButton onClick={() => game?.undo()} label="Undo" icon={Undo2} />
              <ActionButton onClick={() => game?.redo()} label="Redo" icon={Redo2} />
              <Divider />
              <ActionButton
                onClick={toggleGrid}
                label="Grid"
                title="Snap to grid (Ctrl+'). Hold Alt to snap nothing."
                icon={Grid3x3}
                pressed={gridSnap}
                className="hidden md:flex"
              />
            </>
          )}
          <ZoomControls
            percent={zoomPercent}
            onZoomIn={() => game?.zoomIn()}
            onZoomOut={() => game?.zoomOut()}
            onReset={() => game?.resetZoom()}
          />
          <ActionButton
            onClick={() => game?.zoomToFit()}
            label="Fit"
            title="Zoom to fit everything (Shift+1)"
            icon={Scan}
          />
          <Divider />
          {/* Below lg: Fit and the 100% reset cover it, and space is short. */}
          <ActionButton
            onClick={() => game?.recenterCanvas()}
            label="Re-center"
            icon={LocateFixed}
            className="hidden lg:flex"
          />
          <ActionButton
            onClick={() => exportImage("png")}
            label="Export"
            title="Download as PNG: the selection (a selected frame gives just its area), or everything (Ctrl+Shift+E)"
            icon={Download}
          />
          <ExportChooser onExport={exportImage} />
          {frameCount > 0 && (
            <ActionButton
              onClick={() => game?.startPresenting()}
              label="Present"
              title="Show each frame on its own, one at a time: from the selected frame, or the first"
              icon={Presentation}
              className="hidden md:flex"
            />
          )}
          <Divider />
          <span
            className="flex shrink-0 items-center gap-2 px-1.5 text-xs font-medium text-white/60 md:px-3"
            title={link === "open" ? "Live: changes save as you make them" : "Offline: changes wait until you're back"}
          >
            <span className={`h-2 w-2 rounded-full ${link === "open" ? "bg-mint" : "animate-pulse bg-sun"}`} />
            <span className="hidden md:inline">{link === "open" ? "Live" : "Offline"}</span>
          </span>
        </div>
      </div>

      {commentsOpen && (
        <CommentsPanel
          className={`fixed inset-x-3 bottom-20 top-[7.5rem] z-20 transition-opacity duration-200 sm:left-auto sm:right-6 sm:top-36 sm:w-80 md:bottom-24 xl:top-24 ${fade}`}
          comments={comments}
          loaded={room.loaded}
          me={room.me}
          people={room.people}
          pending={room.pending}
          offline={link !== "open"}
          error={room.error}
          onDismissError={room.clearError}
          fresh={fresh}
          missing={missingShapes}
          active={commentFocus}
          draft={commentDraft}
          hint={commentHint}
          showResolved={showResolved}
          describe={(id) => game?.describeShape(id) ?? null}
          onFocus={(id) => {
            setCommentFocus(id);
            game?.focusShape(id);
          }}
          onPost={async (body, to, mentions) => {
            await room.post(body, to, mentions);
            if ("shapeId" in to) setCommentDraft(null);
          }}
          onResolve={room.resolve}
          onDelete={room.remove}
          onCancelDraft={() => setCommentDraft(null)}
          onToggleResolved={() => setShowResolved((on) => !on)}
          onClose={() => {
            setCommentsOpen(false);
            setCommentDraft(null);
            setCommentFocus(null);
          }}
        />
      )}

      {presenting && (
        <PresentBar
          state={presenting}
          onPrev={() => game?.presentStep(-1)}
          onNext={() => game?.presentStep(1)}
          onExit={() => (presenting.by ? game?.followPresentation(false) : game?.present(null))}
        />
      )}

      {/* Someone's presenting and we stepped out: a way back in */}
      {roomPresenter && !roomPresenter.watching && !presenting && (
        <div className="fixed left-1/2 top-[4.75rem] z-30 -translate-x-1/2 sm:top-24">
          <div
            className="flex items-center gap-2 rounded-full border border-white/10 bg-slate-panel/95 py-1 pl-3 pr-1 text-sm font-medium text-white shadow-2xl shadow-black/40 backdrop-blur"
            role="status"
          >
            <Presentation className="h-4 w-4 text-sun" />
            {roomPresenter.username} is presenting
            <button type="button" onClick={() => game?.followPresentation(true)} className="rounded-full bg-sun px-3 py-1 text-xs font-semibold text-ink transition-colors hover:bg-sun-light">
              Follow along
            </button>
          </div>
        </div>
      )}

      <JoinRequests
        roomId={roomId}
        requests={joinRequests}
        onHandled={(userId) =>
          setJoinRequests((rs) => rs.filter((r) => r.userId !== userId))
        }
      />

      {/* Hide scrollbars for tool bar on mobile */}
      <style>{`
        .scrollbar-hide::-webkit-scrollbar { display: none; }
        .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </main>
  );
}
