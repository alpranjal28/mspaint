import { useComments } from "./useComments";
import { CommentsPanel } from "./CommentsPanel";
import { JoinRequests, type JoinRequest } from "./JoinRequests";
import {
  ArrowLeft,
  BringToFront,
  Download,
  Eye,
  Grid3x3,
  Group,
  LocateFixed,
  Presentation,
  Redo2,
  Scan,
  SendToBack,
  Undo2,
  Ungroup,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { type ExportFormat, Game, STICKY_DEFAULT_COLOR } from "../draw/Game";
import { type FillStyle, markMentionsRead } from "../draw/http";
import type { BoardConnection, LinkState } from "../draw/connection";
import { LocalConnection } from "../draw/localConnection";
import { Spinner } from "./ui/PageLoader";
import {
  DRAW_ITEMS,
  DRAW_TOOLS,
  ERASE_TOOLS,
  GROUP_OF,
  isGroup,
  NAV_TOOLS,
  SHAPE_ITEMS,
  SHAPE_TOOL_SET,
  TOOL_BY_KEY,
  type ToolDef,
  type ToolItem,
  Tools,
  VIEW_TOOLS,
} from "./canvas/tools";
import { NoteColorPanel, PALETTE, StylePanel, WIDTHS } from "./canvas/StylePanel";
import { LockButton, ToolButton, ToolGroup } from "./canvas/Toolbar";
import { ExportChooser } from "./canvas/ExportChooser";
import { type Audience, PresentBar, type PresentState } from "./canvas/PresentBar";
import { ThemeChooser } from "./canvas/ThemeChooser";
import { useTheme } from "../src/lib/theme";
import { ActionButton, Divider, ZoomControls } from "./canvas/controls";
import { PresenceList, type Follower, type PresenceUser } from "./canvas/PresenceList";
import { InstallApp } from "./canvas/InstallApp";
import { LocalStatus, SaveProblemNotice } from "./canvas/LocalBoard";
import { ShareBoard } from "./canvas/ShareBoard";
import { PANEL, TOOLBAR } from "./canvas/styles";
import { changes, ConnectionBanner, type SyncState } from "./canvas/ConnectionBanner";

export default function Canvas({
  roomId,
  conn,
  initialRole = "editor",
}: {
  roomId: number;
  /**
   * The live link; it survives drops, so the canvas stays up while it
   * reconnects. Or a LocalConnection, for the board kept in this browser:
   * then everything about other people (comments, presence) is left out.
   */
  conn: BoardConnection;
  /** From the server's "subscribed"; it can change live ("role" messages). */
  initialRole?: "editor" | "viewer";
}) {
  const [role, setRole] = useState(initialRole);
  const local = conn instanceof LocalConnection ? conn : null;
  // For the shortcut handler too, which is registered once.
  const hasTool = (t: Tools) => !(conn.local && t === Tools.Comment);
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
  const [followers, setFollowers] = useState<Follower[]>([]);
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
  /** Presenting: who's following along (from the server). */
  const [audience, setAudience] = useState<Audience | null>(null);
  const [roomPresenter, setRoomPresenter] = useState<{ username: string; watching: boolean } | null>(null);

  // --- Comments ---
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState<string | null>(null);
  const [commentFocus, setCommentFocus] = useState<string | null>(null);
  const [commentHint, setCommentHint] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [missingShapes, setMissingShapes] = useState<Set<string>>(new Set());
  // The room's comments, live, with an outbox for writes (see useComments).
  // A local board has none, and must not ask the server: its link never opens here.
  const room = useComments(roomId, conn, conn.local ? "connecting" : link, (id) => !!gameRef.current?.unsavedShape(id));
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
    a.download = `draw-app-${conn.local ? "board" : `room-${roomId}`}${slug ? `-${slug}` : ""}.${format}`;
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
      if (tool && ((readOnlyRef.current && !VIEW_TOOLS.has(tool)) || !hasTool(tool))) return;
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
  const drawItems = DRAW_ITEMS.filter((i) => isGroup(i) || hasTool(i.tool));
  const allowed = (defs: ToolDef[]) => (readOnly ? defs.filter((d) => VIEW_TOOLS.has(d.tool)) : defs);
  const viewOnlyBadge = readOnly && (
    <span
      className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-chalk/70"
      title="You can look around, follow people, point with the laser and export. The owner can let you edit."
    >
      <Eye className="h-4 w-4" strokeWidth={2.25} />
      View only
    </span>
  );
  // Select tool too: it restyles the selection, which may hold shapes.
  const showFill = SHAPE_TOOL_SET.has(selectedTool) || selectedTool === Tools.Interact;

  const { theme } = useTheme();
  useEffect(() => game?.setTheme(theme), [game, theme]);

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
          } else if (event.type === "audience") {
            setAudience({ following: event.following as Audience["following"], away: event.away as Audience["away"] });
          } else if (event.type === "present") {
            // Not presenting ourselves (stopped, or following someone): no audience.
            if (!event.frameId || event.by) setAudience(null);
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
            setFollowers((event.followers as Follower[] | undefined) ?? []);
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

  const back = local ? "Back to the home page" : "Back to rooms";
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
    <main className="bg-dots-board relative h-dvh w-full overflow-hidden">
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

      {/* Back to rooms (from a local board, to the front page: rooms need an account) */}
      <div className={`fixed left-4 top-4 z-30 transition-opacity duration-200 sm:left-6 sm:top-6 ${fade}`}>
        <Link
          href={local ? "/" : "/room"}
          onClick={(e) => {
            if (!(sync.pending + room.unsaved) || leaveArmed) return;
            e.preventDefault();
            setLeaveArmed(true);
          }}
          // Same height as the tool bar beside it (36px buttons + padding + border).
          className={`${PANEL} h-[46px] px-3 py-0 text-sm font-medium ${
            leaveArmed ? "text-mark-sun" : "text-chalk/80 hover:text-chalk"
          }`}
          aria-label={leaveArmed ? "Leave without saving" : back}
          title={back}
        >
          <ArrowLeft className="h-4 w-4" />
          <span className="hidden lg:inline">{local ? "Home" : "Rooms"}</span>
        </Link>
        {/* Below the button, not in it: a wider button would run under the tools. */}
        {leaveArmed && (
          <p
            role="alert"
            className="absolute left-0 top-full mt-2 w-max max-w-[16rem] rounded-xl bg-sun px-3 py-2 text-sm font-semibold text-ink shadow-2xl shadow-shade"
          >
            {changes(sync.pending + room.unsaved)} not saved. Click again to leave anyway.
          </p>
        )}
      </div>

      {/* Stroke color & width */}
      {showStyle && (
        // The space between the top and bottom bars, however short the
        // browser's own bars leave it: the panel is centred in it and
        // scrolls if it must.
        <div
          className={`pointer-events-none fixed bottom-[4.5rem] left-3 top-[4.25rem] z-20 flex items-center transition-opacity duration-200 select-none sm:bottom-20 sm:left-6 sm:top-20 [&>*]:max-h-full [&>*]:overflow-y-auto [&>*]:[scrollbar-width:none] ${presenting || isInteracting ? "" : "[&>*]:pointer-events-auto"} ${fade}`}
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
              {drawItems.map((i) => item(i))}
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
          <Divider vertical />
          <ThemeChooser />
          {local && <LocalStatus conn={local} sync={sync} />}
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
              {drawItems.map((i) => item(i, true))}
              <Divider />
              {SHAPE_ITEMS.map((i) => item(i, true))}
              <Divider />
              {ERASE_TOOLS.map((d) => tool(d, true))}
            </>
          )}
        </div>
      </div>

      {/* Who's here, or on a local board, Share: top right (below the toolbar on smaller screens) */}
      <div className={`fixed right-3 top-[4.75rem] z-20 transition-opacity duration-200 select-none sm:right-6 sm:top-24 xl:top-7 ${fade}`}>
        {local && (
          <div className="flex items-center gap-2">
            <InstallApp pill />
            <ShareBoard conn={local} />
          </div>
        )}
        <PresenceList users={presence} following={following} followers={followers} onFollow={(id) => game?.follow(id)} />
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
            className={`pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium shadow-2xl shadow-shade ${
              uploads.error ? "bg-vermilion-dark text-white" : "border border-chalk/10 bg-panel/95 text-chalk/80"
            }`}
          >
            {uploads.error ? (
              <>
                {uploads.error}
                <button
                  type="button"
                  onClick={() => setUploads((u) => ({ ...u, error: null }))}
                  className="-mr-2 rounded-full p-1 hover:bg-chalk/15"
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
        {local && <SaveProblemNotice conn={local} sync={sync} />}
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
          {/* A phone's local board has nothing after it. */}
          <div className={local ? "hidden sm:contents" : "contents"}>
            <Divider />
          </div>
          {/* Phones have it beside the navigation tools: this bar is full there. */}
          <ThemeChooser className="hidden sm:flex" />
          {local ? (
            <LocalStatus conn={local} sync={sync} className="hidden sm:flex" />
          ) : (
          <span
            className="flex shrink-0 items-center gap-2 px-1.5 text-xs font-medium text-chalk-soft lg:px-3"
            title={link === "open" ? "Live: changes save as you make them" : "Offline: changes wait until you're back"}
          >
            <span className={`h-2 w-2 rounded-full ${link === "open" ? "bg-mint" : "animate-pulse bg-sun"}`} />
            <span className="hidden lg:inline">{link === "open" ? "Live" : "Offline"}</span>
          </span>
          )}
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
          audience={presenting.by ? null : audience}
          onPrev={() => game?.presentStep(-1)}
          onNext={() => game?.presentStep(1)}
          onExit={() => (presenting.by ? game?.followPresentation(false) : game?.present(null))}
        />
      )}

      {/* Someone's presenting and we stepped out: a way back in */}
      {roomPresenter && !roomPresenter.watching && !presenting && (
        <div className="fixed left-1/2 top-[4.75rem] z-30 -translate-x-1/2 sm:top-24">
          <div
            className="flex items-center gap-2 rounded-full border border-chalk/10 bg-panel/95 py-1 pl-3 pr-1 text-sm font-medium text-chalk shadow-2xl shadow-shade backdrop-blur"
            role="status"
          >
            <Presentation className="h-4 w-4 text-mark-sun" />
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
