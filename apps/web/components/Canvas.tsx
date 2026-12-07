import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Circle,
  Eraser,
  Hand,
  LocateFixed,
  Minus,
  MousePointer2,
  Pencil,
  Redo2,
  Square,
  Type,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Game } from "../draw/Game";
import { JoinRequests, type JoinRequest } from "./JoinRequests";

export enum Tools {
  Rect = "rect",
  Ellipse = "ellipse",
  Pencil = "pencil",
  Line = "line",
  Interact = "interact",
  Eraser = "eraser",
  Hand = "hand",
  Text = "text",
  Arrow = "arrow",
}

type ToolDef = { tool: Tools; label: string; icon: LucideIcon; shortcut: string };

const NAV_TOOLS: ToolDef[] = [
  { tool: Tools.Hand, label: "Hand", icon: Hand, shortcut: "H" },
  { tool: Tools.Interact, label: "Select", icon: MousePointer2, shortcut: "V" },
];
const DRAW_TOOLS: ToolDef[] = [
  { tool: Tools.Text, label: "Text", icon: Type, shortcut: "T" },
  { tool: Tools.Line, label: "Line", icon: Minus, shortcut: "L" },
  { tool: Tools.Arrow, label: "Arrow", icon: ArrowUpRight, shortcut: "A" },
  { tool: Tools.Pencil, label: "Pencil", icon: Pencil, shortcut: "P" },
];
const SHAPE_TOOLS: ToolDef[] = [
  { tool: Tools.Rect, label: "Rectangle", icon: Square, shortcut: "R" },
  { tool: Tools.Ellipse, label: "Ellipse", icon: Circle, shortcut: "O" },
];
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

function ToolButton({
  def,
  active,
  onSelect,
  showLabel = false,
}: {
  def: ToolDef;
  active: boolean;
  onSelect: (t: Tools) => void;
  showLabel?: boolean;
}) {
  const Icon = def.icon;
  return (
    <button
      type="button"
      onClick={() => onSelect(def.tool)}
      title={`${def.label} (${def.shortcut})`}
      aria-label={def.label}
      aria-keyshortcuts={def.shortcut}
      aria-pressed={active}
      className={`flex h-10 items-center gap-2 rounded-xl px-2.5 text-sm font-medium transition-colors ${
        active
          ? "bg-sun text-ink"
          : "text-white/70 hover:bg-white/10 hover:text-white"
      }`}
    >
      <Icon className="h-[18px] w-[18px]" strokeWidth={2.25} />
      {showLabel && <span className="hidden xl:inline">{def.label}</span>}
    </button>
  );
}

function ActionButton({
  onClick,
  label,
  icon: Icon,
}: {
  onClick: () => void;
  label: string;
  icon: LucideIcon;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white"
    >
      <Icon className="h-[18px] w-[18px]" strokeWidth={2.25} />
      <span className="hidden md:inline">{label}</span>
    </button>
  );
}

function Divider({ vertical = false }: { vertical?: boolean }) {
  return <div className={vertical ? "my-1 h-px w-6 bg-white/15" : "mx-1 h-6 w-px bg-white/15"} />;
}

function StylePanel({
  color,
  strokeWidth,
  onColor,
  onWidth,
}: {
  color: string;
  strokeWidth: number;
  onColor: (c: string) => void;
  onWidth: (w: number) => void;
}) {
  return (
    <div className={`${PANEL} flex-col`} role="group" aria-label="Stroke style">
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {PALETTE.map((c) => (
          <button
            key={c.value}
            type="button"
            onClick={() => onColor(c.value)}
            title={c.name}
            aria-label={`${c.name} stroke`}
            aria-pressed={color === c.value}
            className={`grid h-8 w-8 place-items-center rounded-lg transition-colors ${
              color === c.value ? "bg-white/15" : "hover:bg-white/10"
            }`}
          >
            <span
              className={`h-5 w-5 rounded-full ${
                color === c.value ? "ring-2 ring-sun ring-offset-2 ring-offset-slate-panel" : ""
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
    </div>
  );
}

const PANEL =
  "flex items-center gap-1 rounded-2xl border border-white/10 bg-slate-panel/95 p-1.5 shadow-2xl shadow-black/40 backdrop-blur";

export default function Canvas({
  roomId,
  socket,
}: {
  roomId: number;
  socket: WebSocket;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [selectedTool, setSelectedTool] = useState<Tools>(Tools.Hand);
  const [game, setGame] = useState<Game>();
  const [isInteracting, setIsInteracting] = useState(false);
  // Only the owner's connection ever receives these.
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [color, setColor] = useState(PALETTE[0]!.value);
  const [strokeWidth, setStrokeWidth] = useState(WIDTHS[0]!.value);

  // Single-key tool shortcuts. Game handles undo/redo/delete/duplicate itself.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const tool = TOOL_BY_KEY.get(e.key.toLowerCase());
      if (tool) {
        e.preventDefault();
        setSelectedTool(tool);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const changeColor = (c: string) => {
    setColor(c);
    game?.setStyle({ color: c });
  };
  const changeWidth = (w: number) => {
    setStrokeWidth(w);
    game?.setStyle({ strokeWidth: w });
  };
  const showStyle = selectedTool !== Tools.Hand && selectedTool !== Tools.Eraser;

  useEffect(() => {
    if (game) {
      game.setTool(selectedTool);
    }
  }, [selectedTool, game]);

  // A new Game starts with default style; give it the panel's current choice.
  useEffect(() => {
    game?.setStyle({ color, strokeWidth });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game]);

  useEffect(() => {
    if (canvasRef.current) {
      const g = new Game(
        canvasRef.current,
        roomId,
        socket,
        selectedTool,
        () => setIsInteracting(true),
        () => setIsInteracting(false),
        (event) => {
          if (event.type === "join-requests") {
            setJoinRequests(event.requests as JoinRequest[]);
          }
        }
      );
      setGame(g);
      return () => g.cleanup();
    }
  }, [canvasRef.current, roomId, socket]);

  const fade = isInteracting ? "pointer-events-none opacity-40" : "opacity-100";
  const tool = (def: ToolDef, showLabel = false) => (
    <ToolButton
      key={def.tool}
      def={def}
      active={selectedTool === def.tool}
      onSelect={setSelectedTool}
      showLabel={showLabel}
    />
  );

  return (
    <main className="bg-dots-dark relative flex min-h-screen">
      <canvas
        height={window.innerHeight}
        ref={canvasRef}
        width={window.innerWidth}
        className="touch-none w-full h-full"
        style={{ touchAction: "none" }}
      />

      {/* Back to rooms */}
      <div className={`fixed left-4 top-4 z-30 transition-opacity duration-200 sm:left-6 sm:top-6 ${fade}`}>
        <Link
          href="/room"
          className={`${PANEL} px-3 py-2 text-sm font-medium text-white/80 hover:text-white`}
          title="Back to rooms"
        >
          <ArrowLeft className="h-4 w-4" />
          <span className="hidden md:inline">Rooms</span>
        </Link>
      </div>

      {/* Stroke color & width */}
      {showStyle && (
        <div
          className={`fixed left-3 top-1/2 z-20 -translate-y-1/2 transition-opacity duration-200 select-none sm:left-6 ${fade}`}
        >
          <StylePanel
            color={color}
            strokeWidth={strokeWidth}
            onColor={changeColor}
            onWidth={changeWidth}
          />
        </div>
      )}

      {/* Tools: mobile (top) */}
      <div className={`fixed left-0 right-0 top-4 z-20 flex justify-center pl-16 pr-3 transition-opacity duration-200 select-none sm:hidden ${fade}`}>
        <div className={`${PANEL} scrollbar-hide max-w-full overflow-x-auto`}>
          {DRAW_TOOLS.map((d) => tool(d))}
          <Divider />
          {SHAPE_TOOLS.map((d) => tool(d))}
        </div>
      </div>

      {/* Navigation tools: mobile (right edge) */}
      <div className={`fixed bottom-0 right-3 top-0 z-20 flex items-center transition-opacity duration-200 select-none sm:hidden ${fade}`}>
        <div className={`${PANEL} flex-col`}>{NAV_TOOLS.map((d) => tool(d))}</div>
      </div>

      {/* Tools: desktop */}
      <div className={`fixed left-0 right-0 top-6 z-20 hidden justify-center transition-opacity duration-200 select-none sm:flex ${fade}`}>
        <div className={`${PANEL} scrollbar-hide max-w-[calc(100%-10rem)] overflow-x-auto`}>
          {NAV_TOOLS.map((d) => tool(d, true))}
          <Divider />
          {DRAW_TOOLS.map((d) => tool(d, true))}
          <Divider />
          {SHAPE_TOOLS.map((d) => tool(d, true))}
          <Divider />
          {ERASE_TOOLS.map((d) => tool(d, true))}
        </div>
      </div>

      {/* Quick actions */}
      <div
        className={`fixed bottom-4 left-1/2 z-20 -translate-x-1/2 transition-opacity duration-200 select-none md:bottom-6 md:left-auto md:right-6 md:translate-x-0 ${fade}`}
      >
        <div className={PANEL}>
          <ActionButton onClick={() => game?.undo()} label="Undo" icon={Undo2} />
          <ActionButton onClick={() => game?.redo()} label="Redo" icon={Redo2} />
          <Divider />
          <ActionButton onClick={() => game?.recenterCanvas()} label="Re-center" icon={LocateFixed} />
          <Divider />
          <span className="flex items-center gap-2 px-3 text-xs font-medium text-white/60" title="Live connection">
            <span className={`h-2 w-2 rounded-full ${socket.readyState === WebSocket.OPEN ? "bg-mint" : "bg-vermilion"}`} />
            <span className="hidden md:inline">Live</span>
          </span>
        </div>
      </div>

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
