import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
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

export enum Tools {
  Rect = "rect",
  Ellipse = "ellipse",
  Pencil = "pencil",
  Line = "line",
  Interact = "interact",
  Eraser = "eraser",
  Hand = "hand",
  Text = "text",
}

type ToolDef = { tool: Tools; label: string; icon: LucideIcon };

const NAV_TOOLS: ToolDef[] = [
  { tool: Tools.Hand, label: "Hand", icon: Hand },
  { tool: Tools.Interact, label: "Select", icon: MousePointer2 },
];
const DRAW_TOOLS: ToolDef[] = [
  { tool: Tools.Text, label: "Text", icon: Type },
  { tool: Tools.Line, label: "Line", icon: Minus },
  { tool: Tools.Pencil, label: "Pencil", icon: Pencil },
];
const SHAPE_TOOLS: ToolDef[] = [
  { tool: Tools.Rect, label: "Rectangle", icon: Square },
  { tool: Tools.Ellipse, label: "Ellipse", icon: Circle },
];
const ERASE_TOOLS: ToolDef[] = [
  { tool: Tools.Eraser, label: "Eraser", icon: Eraser },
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
      title={def.label}
      aria-label={def.label}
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

  socket.addEventListener("message", (e) => {
    console.log("Message from server ", e.data);
  });
  
  useEffect(() => {
    if (game) {
      game.setTool(selectedTool);
    }
  }, [selectedTool, game]);

  useEffect(() => {
    if (canvasRef.current) {
      const g = new Game(
        canvasRef.current,
        roomId,
        socket,
        selectedTool,
        () => setIsInteracting(true),
        () => setIsInteracting(false)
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

      {/* Tools: mobile (top) */}
      <div className={`fixed left-0 right-0 top-4 z-20 flex justify-center px-16 transition-opacity duration-200 select-none sm:hidden ${fade}`}>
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

      {/* Hide scrollbars for tool bar on mobile */}
      <style>{`
        .scrollbar-hide::-webkit-scrollbar { display: none; }
        .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </main>
  );
}
