import { Tools } from "../components/Canvas";
import { SvgContext, embeddedFonts } from "./svgContext";
import { canvasToPdf } from "./pdf";

export type ExportFormat = "png" | "svg" | "pdf";
import type { RoomConnection } from "./connection";
import {
  loadShapes,
  parseStored,
  Payload,
  Shapes,
  Action,
  ShapeStyle,
  LEGACY_STYLE,
  TextProps,
  RectKind,
  fetchImage,
  statusOf,
  UploadError,
  uploadImage,
} from "./http";

// Extend Window interface to store mouse position
declare global {
  interface Window {
    mouseX?: number;
    mouseY?: number;
  }
}

interface SelectionState {
  active: boolean;
  startX: number;
  startY: number;
  selectedShape?: Payload;
  selectedShapes: Payload[];
  isDragging: boolean;
  dragOffsetX: number;
  dragOffsetY: number;
  isResizing: boolean;
  resizeHandle: string;
  isMultiSelect: boolean;
  shapeOffsets: Map<string, { x: number; y: number }>;
  originalBoundingBox?: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
}

// Text: line height as a multiple of font size, default on-screen size for new
// text, and the smallest size a resize may shrink it to.
const TEXT_LINE_HEIGHT = 1.25;
const TEXT_DEFAULT_SIZE = 24; // screen px; stored in world units (÷ zoom)
const TEXT_MIN_SIZE = 4;
// Labels inside shapes: this size in world units, shrinking to fit.
const LABEL_SIZE = 20;
const LABEL_MIN_SIZE = 10;
const LABEL_PAD = 8;
type Box = { x: number; y: number; w: number; h: number };
type Labelled = { label?: string };
const canHaveLabel = (s: Shapes) => (s.type === "rect" && s.kind !== "image") || s.type === "ellipse";
// Eraser reach around the pointer, and the smallest drag that makes a shape
// (a tap with a shape tool makes nothing), both in screen px.
const ERASER_RADIUS = 10;
const MIN_SHAPE_SIZE = 3;
// Zoom: limits, the levels the +/- buttons step through, and Fit's margin.
const MIN_SCALE = 0.1;
const MAX_SCALE = 5;
const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5];
const FIT_MARGIN = 80; // screen px around the drawing
// Export: margin around the drawing, pixel density, and a size cap.
const EXPORT_PADDING = 32;
const EXPORT_SCALE = 2;
const EXPORT_MAX_PX = 8192;

interface TextEditor {
  el: HTMLTextAreaElement;
  x: number; // world coordinates of the top-left of the first line box
  y: number;
  fontSize: number;
  color: string;
  /** Set when editing an existing shape; it is hidden on canvas meanwhile. */
  shapeId?: string;
  /** Set when editing the label of this rect/ellipse instead of a text shape. */
  labelOf?: string;
  before?: Shapes;
}

// One accent for everything selection-related (halo, marquee, bounding box,
// handles). Shapes are never recolored, so their own color stays visible.
const SELECTION_RGB = "124, 156, 255";
const selectionColor = (alpha: number) => `rgba(${SELECTION_RGB}, ${alpha})`;

// --- Fill ---
// "Solid" is the fill colour mixed into the canvas colour: opaque (it covers
// what's behind) yet darker than an outline of the same colour, so edges read.
const CANVAS_RGB = [0x17, 0x16, 0x1b];
const SOLID_FILL_STRENGTH = 0.35;
function solidFillColor(color: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1]!, 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c, i) =>
    Math.round(CANVAS_RGB[i]! + (c - CANVAS_RGB[i]!) * SOLID_FILL_STRENGTH)
  );
  return `rgb(${rgb.join(", ")})`;
}

/**
 * Small seeded PRNG (mulberry32). Rough fills are seeded by shape id so
 * every client, and every frame, draws the same wobble.
 */
function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Snapping ---
// The grid is the background dots: GRID_SIZE world units apart, panned and
// zoomed with the canvas. Shape snapping lines a moving selection's edges and
// centres up with other shapes'. Holding Alt turns both off.
const GRID_SIZE = 24;
const SNAP_DISTANCE = 6; // screen px
const GUIDE_RGB = "240, 101, 149";
interface Guide {
  axis: "x" | "y"; // "x": a vertical line at x = at
  at: number;
  from: number;
  to: number;
}

// --- Freehand ---
const FREEHAND_MIN_STEP = 2; // screen px between recorded pencil points

// --- Highlighter ---
// A pencil stroke drawn wide and see-through. One stroke() per mark, so where
// a mark crosses itself it doesn't darken; separate marks do build up.
const HIGHLIGHT_ALPHA = 0.35;
const highlightWidth = (strokeWidth: number) => strokeWidth * 3 + 10;

// --- Geometry ---
type Point = { x: number; y: number };

/** A rect's box with positive width/height (old data may be negative). */
function normRect(s: { x: number; y: number; width: number; height: number }) {
  return {
    x: Math.min(s.x, s.x + s.width),
    y: Math.min(s.y, s.y + s.height),
    w: Math.abs(s.width),
    h: Math.abs(s.height),
  };
}

/** Corner points of the polygon variants, inside their box. */
function polygonOf(s: {
  x: number;
  y: number;
  width: number;
  height: number;
  kind?: RectKind;
}): Point[] | null {
  const { x, y, w, h } = normRect(s);
  if (s.kind === "diamond") {
    return [
      { x: x + w / 2, y },
      { x: x + w, y: y + h / 2 },
      { x: x + w / 2, y: y + h },
      { x, y: y + h / 2 },
    ];
  }
  if (s.kind === "triangle") {
    return [
      { x: x + w / 2, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ];
  }
  return null;
}

/** Corner radius of a rounded rect: a quarter of the short side, at most 32. */
function cornerRadius(w: number, h: number) {
  return Math.min(Math.min(w, h) / 4, 32);
}

function distToSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2
    ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
    : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function pointInPolygon(p: Point, pts: Point[]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

const isFillable = (shape: Shapes) => (shape.type === "rect" && shape.kind !== "image") || shape.type === "ellipse";

// --- Laser pointer ---
// A fading trail, never stored: sent as batched "laser" messages that the
// server relays without touching the database.
const LASER_FADE_MS = 900;
const LASER_SEND_INTERVAL_MS = 30;
const LASER_RGB = "255, 77, 77";
interface LaserPoint {
  x: number; // world coordinates
  y: number;
  t: number; // performance.now() when drawn (or received)
  start?: boolean; // first point of a new stroke: not joined to the previous
}

// --- Connectors ---
type LineShape = Extract<Shapes, { type: "line" }>;
type RectShape = Extract<Shapes, { type: "rect" }>;
const CONNECTOR_GAP = 6; // space between an attached end and the outline
const BIND_REACH = 8; // screen px outside a shape that still attaches

// Live cursors of other people in the room.
interface RemoteCursor {
  x: number; // world coordinates
  y: number;
  username: string;
  color: string;
  lastSeen: number;
}
const CURSOR_SEND_INTERVAL_MS = 40; // ~25 updates/s per person
const VIEWPORT_SEND_INTERVAL_MS = 100; // the view, for anyone following you
/** What part of the canvas someone is looking at (screen px, like `current`). */
type Viewport = { x: number; y: number; scale: number; width: number; height: number };
/** Someone else in the room (one entry per tab), for the presence list. */
interface Peer {
  userId: string;
  username: string;
  color: string;
  viewport: Viewport | null;
}
const CURSOR_STALE_MS = 30_000; // safety net if a leave message is missed
/**
 * Shape writes wait in an outbox until the server echoes them back (it does
 * that only after storing them). One not echoed after this long is sent again:
 * the link may have dropped it, or a rate limit did.
 */
const RESEND_AFTER_MS = 5_000;
/**
 * Drawing only what's on screen. A shape is skipped when its bounds, padded
 * by this many screen px (selection halo, arrowheads, rough fills' overshoot),
 * miss the view.
 */
const CULL_MARGIN_PX = 40;
/** Zoomed out past this, pencil strokes drop points closer than a screen pixel apart. */
const LOD_BELOW_SCALE = 0.75;
/** Text smaller than this on screen can't be read: labels are skipped, text is drawn as a faint bar. */
const LEGIBLE_TEXT_PX = 4;

/** World-space extent: min and max corners. */
type Extent = { minX: number; minY: number; maxX: number; maxY: number };
/** What a cached pencil/text extent depends on: the objects, and points or text that move in place. */
type Fingerprint = { shape: unknown; pts: unknown; n: number; a: number; b: number; c: number; d: number; e: number; f: number; text: string };

// Sticky notes: placed with one click, this size, centred on the click.
const STICKY_SIZE = 200;
/** Note text: dark on every note colour. */
const STICKY_INK = "#1E1E24";
export const STICKY_DEFAULT_COLOR = "#FFD43B";
const isSticky = (s: Shapes) => s.type === "rect" && s.kind === "sticky";
/** Handwriting reads smaller than Inter at one size: notes start bigger. */
const STICKY_LABEL_SIZE = 28;
const STICKY_FONT_WEIGHT = 600;
/** A small turn for a note's tape, steady per note: -4° to 4°. */
function tapeAngle(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return (((Math.abs(h) % 81) - 40) / 10) * (Math.PI / 180);
}
const newGroupId = () => `g${Math.random().toString(36).slice(2, 12)}`;

// Images: pictures pasted or dropped on the board, stored by the HTTP API.
const isImage = (s: Shapes) => s.type === "rect" && s.kind === "image";
/** At most this many images from one paste or drop. */
const IMAGE_PASTE_MAX = 10;
/** Bigger than this (px, either side) is shrunk before upload. */
const IMAGE_MAX_SIDE = 2560;
/** Bigger than this (bytes) is re-encoded before upload; the server takes 3 MB. */
const IMAGE_REENCODE_BYTES = 1024 * 1024;
/** The types the server keeps as they are; anything else the browser can read is re-encoded. */
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** A new image covers at most this share of the view. */
const IMAGE_VIEW_SHARE = 0.6;
/** Between images placed side by side, in world units. */
const IMAGE_GAP = 24;
/** Our upload, failing for a while (offline, a server error): tried at most this far apart. */
const UPLOAD_RETRY_MAX_MS = 30_000;
/** Someone else's picture that isn't stored yet: looked for at most this far apart. */
const IMAGE_WAIT_MAX_MS = 60_000;

/** A picture on the board, by image id (see Game.images). */
type ImageEntry = {
  state: "loading" | "ready" | "waiting" | "error";
  bitmap?: ImageBitmap;
  blob?: Blob;
  /** Settles when the latest attempt to load it does. */
  done: Promise<void>;
  /** Attempts that found it not there yet, and the timer for the next. */
  tries: number;
  retry?: number;
};

/** Image files in a paste or drop, in order. */
function imageFiles(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  let files = [...data.files];
  // Some sources list a pasted image only as an item.
  if (!files.length) files = [...data.items].filter((i) => i.kind === "file").map((i) => i.getAsFile()!).filter(Boolean);
  return files.filter((f) => f.type.startsWith("image/"));
}

/**
 * A picture ready to upload: as it is when it's small and of a type the
 * server keeps; otherwise shrunk to IMAGE_MAX_SIDE and re-encoded as WebP
 * (which keeps transparency). Throws if the browser can't read it.
 */
async function prepareImage(file: Blob): Promise<{ blob: Blob; bitmap: ImageBitmap }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("That file isn't an image that can be added");
  }
  const side = Math.max(bitmap.width, bitmap.height);
  if (side <= IMAGE_MAX_SIDE && IMAGE_TYPES.includes(file.type) && file.size <= IMAGE_REENCODE_BYTES) {
    return { blob: file, bitmap };
  }
  const k = Math.min(1, IMAGE_MAX_SIDE / side);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bitmap.width * k));
  c.height = Math.max(1, Math.round(bitmap.height * k));
  c.getContext("2d")!.drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, "image/webp", 0.9));
  if (!blob) throw new Error("That image couldn't be read");
  return { blob, bitmap: await createImageBitmap(blob) };
}

const dataUrlOf = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

// Frames: named areas. The name sits above the top-left corner, in world units.
const isFrame = (s: Shapes) => s.type === "rect" && s.kind === "frame";
const FRAME_NAME_SIZE = 14;
const FRAME_TAG_H = 20; // the name's clickable strip
const FRAME_TAG_GAP = 4;
/** Comment pins: radius in screen px, and colours (the sun and cobalt tokens, ink). */
const PIN_R = 12;
const PIN_FILL = "#FFC53D";
const PIN_ACTIVE = "#2F5BFF";
const PIN_INK = "#1B1A1F";

/** Screen px kept around a frame while presenting it. */
const PRESENT_MARGIN = 24;
/** "Frame 2" before "Frame 10": the order frames are presented in. */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const frameName = (p: Payload) => ((p.shape as RectShape).label ?? "").trim() || "Frame";

// Copy and paste: shapes go on the clipboard as tagged JSON text, so they
// paste into any room, in any tab (and are plain text everywhere else).
const CLIPBOARD_TYPE = "draw.app/shapes";
/** A paste is someone else's text: at most this many shapes, and this much text. */
const PASTE_MAX_SHAPES = 2000;
const PASTE_MAX_TEXT = 10_000;

/**
 * Shapes from clipboard text, and the room they were copied in (missing on
 * copies from before images), or null if it isn't ours. Checked: it may
 * come from anywhere.
 */
function readClipboardShapes(text: string): { shapes: Payload[]; room?: number } | null {
  if (!text.startsWith("{") || !text.includes(CLIPBOARD_TYPE)) return null;
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (data?.type !== CLIPBOARD_TYPE || !Array.isArray(data.shapes)) return null;
  const ok = (p: any) =>
    p && typeof p === "object" && typeof p.id === "string" && p.shape && typeof p.shape === "object" &&
    ["rect", "ellipse", "line", "pencil", "text"].includes(p.shape.type);
  const shapes = data.shapes.filter(ok).slice(0, PASTE_MAX_SHAPES);
  return shapes.length ? { shapes, room: Number.isInteger(data.room) ? data.room : undefined } : null;
}

const isTypingIn = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
};

/** After a rejoin, how long to wait for re-sent writes before reloading the board anyway. */
const REJOIN_SETTLE_MS = 4_000;
const CURSOR_COLORS = [
  "#FF6B6B", "#FFA94D", "#FCC419", "#51CF66",
  "#22B8CF", "#4DABF7", "#9775FA", "#F06595",
];
// Stable per user, so someone keeps their color across reloads.
function cursorColorIndex(userId: string) {
  let h = 0;
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h) % CURSOR_COLORS.length;
}

export class Game {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private conn: RoomConnection;
  /** Shape writes not yet confirmed by the server, oldest first. */
  private outbox: { id: string; fn: string; text: string; sentAt: number }[] = [];
  private outboxTick?: number;
  /** Reloading the board from the server after a rejoin. */
  private resyncing = false;
  /** The first load is still arriving: erases seen meanwhile must outlast it. */
  private loading = true;
  /** cleanup() ran: stop loading pages for a canvas nobody sees. */
  private disposed = false;
  private erasedWhileLoading = new Set<string>();
  private lastSyncKey = "";
  /**
   * Bounds of pencil strokes and text, the costly ones to measure (every
   * point; text layout). Keyed by a fingerprint of the shape, so an edit in
   * place (a drag, a resize) is noticed.
   */
  private boundsCache = new WeakMap<Payload, { key: Fingerprint; box: Extent | null }>();
  /** Screen-pixel size in world units while rendering the view; 0 draws every point (export). */
  private lodStep = 0;
  /** Where the pointer is over the canvas (world units), for pasting; null when it's off it. */
  private pointer: Point | null = null;
  /** The frame being presented, if any: only it shows, filling the screen. */
  private presenting: string | null = null;
  /**
   * Pictures by image id: loading, ready (the bitmap, and the file for SVG
   * export), waiting (its shape is here but the upload isn't yet: tried
   * again now and then, and at once on "image-ready") or failed. Loaded once
   * per Game, when first drawn; ours are ready from the start.
   */
  private images = new Map<string, ImageEntry>();
  /**
   * Our pictures still to be stored, oldest first: their shapes are already
   * on the board. Sent one at a time, again after a failure, until the
   * server stores or refuses each.
   */
  private uploads: { imageId: string; blob: Blob; tries: number; nextAt: number }[] = [];
  private uploadBusy = false;
  /** Pictures being read for the queue (copied from another room). */
  private fetching = 0;
  /** Someone else presenting to the room (null: nobody, or this user). */
  private roomPresenter: { connId: string; username: string; frameId: string } | null = null;
  /**
   * Following roomPresenter's presentation: their frame on show, moving when
   * they move. On when they start; Esc steps out, followPresentation() back in.
   */
  private watching = false;
  private lastFramesKey = "";
  /** Shapes inside a frame being dragged: they move along, then leave the selection. */
  private carried: Payload[] = [];
  /** Colour of the next sticky note. */
  private noteColor = STICKY_DEFAULT_COLOR;
  private tempShapes: Payload[] = [];
  private roomId: number;
  selectedTool: Tools;
  private resizeObserver: ResizeObserver;
  private canvasDrag = { active: false, startX: 0, startY: 0 };
  private editor: TextEditor | null = null;
  private fontFamily = "sans-serif";
  /** Shapes with open comment threads: a pin on each (see drawPins). */
  private pins = new Map<string, { count: number; active: boolean }>();
  /** Where the pins were last drawn, in canvas px, for clicks. */
  private pinHits: { shapeId: string; x: number; y: number }[] = [];
  private lastMissingKey = "";
  /** Sticky notes' handwriting (the page's --font-hand). */
  private handFamily = "cursive";
  private originalShapes = new Map<string, Payload>();

  // State
  private current = { scale: 1, x: 0, y: 0 };
  private gridSnap = false;
  /** Tool lock off: after one shape, hand over to Select with it selected. */
  private toolLocked = false;
  private guides: Guide[] = [];
  private dragStartBox?: { minX: number; minY: number; maxX: number; maxY: number };
  private lastDots = "";
  private target = { scale: 1, x: 0, y: 0 };
  private drawing = { active: false, startX: 0, startY: 0, lastX: 0, lastY: 0 };
  private pencilPoints: { x: number; y: number }[] = [];
  private eraserState = {
    active: false,
    shapesToErase: new Set<string>(),
    last: null as Point | null,
  };
  private selection: SelectionState = {
    active: false,
    startX: 0,
    startY: 0,
    isDragging: false,
    dragOffsetX: 0,
    dragOffsetY: 0,
    isResizing: false,
    resizeHandle: "",
    selectedShapes: [],
    isMultiSelect: false,
    shapeOffsets: new Map(),
  };
  private originalPositions = new Map<string, { x: number; y: number }>();
  private lastSelectedShapeIndex: number = -1;
  private frame = 0;
  private history: Action[] = [];
  private redoStack: Action[] = [];
  private maxHistorySize = 50;
  private cursors = new Map<string, RemoteCursor>(); // keyed by connection id
  /** View-only access: nothing can change the drawing (the server agrees). */
  private readOnly = false;
  /** Everyone else in the room, by connection id. */
  private peers = new Map<string, Peer>();
  /** Colour per user: their usual one, unless someone here already has it. */
  private userColors = new Map<string, string>();
  /** The connection whose view this one copies, if any. */
  private following: string | null = null;
  private lastViewportKey = "";
  private lastViewportSent = 0;
  private viewportTimer?: number;
  /** Laser trails: "self" plus one per remote connection id. */
  private lasers = new Map<string, LaserPoint[]>();
  private laserActive = false;
  private laserOutbox: { x: number; y: number; start?: true }[] = [];
  private laserTimer?: number;
  private lastLaserSent = 0;
  private laserFrame?: number;
  /** Shapes a connector end would attach to right now (highlighted). */
  private bindHints: string[] = [];
  /** Lines as they were before a drag detached them (for undo). */
  private bindSnapshots = new Map<string, Shapes>();
  private detachPending = false;
  private pendingCursor?: { x: number; y: number };
  private cursorTimer?: number;
  private lastCursorSent = 0;
  private cursorPurge?: number;
  /** Style applied to new shapes (and to the selection when it changes). */
  private style: ShapeStyle = {
    color: "#FFFFFF",
    strokeWidth: 2,
    fill: "none",
    fillColor: "#FFFFFF",
  };

  constructor(
    canvas: HTMLCanvasElement,
    roomId: number,
    conn: RoomConnection,
    selectedTool: Tools,
    private startInteracting: () => void,
    private onStopInteracting: () => void,
    /** Events the UI cares about: join requests, and selection size changes. */
    private onRoomEvent?: (event: { type: string; [key: string]: unknown }) => void
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    this.conn = conn;
    this.selectedTool = selectedTool;
    this.roomId = roomId;
    this.resizeObserver = new ResizeObserver(this.handleResize);
    this.resizeObserver.observe(canvas);
    // Canvas text uses the app's sans font, so the editing textarea and the
    // drawn text match exactly.
    const style = getComputedStyle(canvas);
    if (style.fontFamily) this.fontFamily = style.fontFamily;
    const hand = style.getPropertyValue("--font-hand").trim();
    if (hand) this.handFamily = `${hand}, cursive`;
    document.fonts?.ready.then(() => this.render());
    // A web font loads only once something uses it, and the canvas can't wait:
    // draw notes in the fallback until it's here, then again.
    document.fonts?.load(`${STICKY_FONT_WEIGHT} ${STICKY_LABEL_SIZE}px ${this.handFamily}`).then(
      () => !this.disposed && this.render(),
      () => {}
    );
    this.init();
    this.initSocket();
    this.initEvents();
    this.outboxTick = window.setInterval(() => {
      this.flushOutbox();
      void this.flushUploads();
    }, 1_000);
    window.addEventListener("online", this.onOnline);
    // Now that this canvas is listening: who's here already?
    this.sendRaw({ type: "presence-request", roomId: this.roomId });
  }

  // --- Initialization ---
  /**
   * Loads the board a page at a time, drawing as pages arrive. Live changes
   * keep coming in meanwhile, so pages are merged in, never swapped in: a
   * shape someone drew (or moved, or erased) during the load stays as they
   * left it.
   */
  private async init() {
    try {
      await loadShapes(this.roomId, (page) => this.mergeLoaded(page), () => this.disposed);
    } catch (error) {
      console.log("Error loading shapes:", error);
    }
    this.loading = false;
    this.erasedWhileLoading.clear();
  }

  private mergeLoaded(page: Payload[]) {
    if (this.disposed) return; // a page that was already on its way
    const have = new Set(this.tempShapes.map((s) => s.id));
    for (const s of this.processShapes(page)) {
      if (have.has(s.id) || this.erasedWhileLoading.has(s.id)) continue;
      // A live move that arrived before this shape did.
      const moved = this.pendingMoves.get(s.id);
      if (moved?.shape) {
        Object.assign(s, moved);
        this.pendingMoves.delete(s.id);
      }
      this.tempShapes.push(s);
      have.add(s.id);
    }
    this.render();
  }

  // --- Presence and following ---

  /** A user's cursor and avatar colour, kept distinct while colours last. */
  private colorFor(userId: string): string {
    const known = this.userColors.get(userId);
    if (known) return known;
    const taken = new Set(
      [...this.peers.values()].filter((p) => p.userId !== userId).map((p) => this.userColors.get(p.userId))
    );
    const start = cursorColorIndex(userId);
    let color = CURSOR_COLORS[start]!;
    for (let i = 0; i < CURSOR_COLORS.length; i++) {
      const c = CURSOR_COLORS[(start + i) % CURSOR_COLORS.length]!;
      if (!taken.has(c)) {
        color = c;
        break;
      }
    }
    this.userColors.set(userId, color);
    return color;
  }

  private emitPresence() {
    this.onRoomEvent?.({
      type: "presence",
      users: [...this.peers].map(([connId, p]) => ({
        connId,
        userId: p.userId,
        username: p.username,
        color: p.color,
      })),
      following: this.following,
    });
  }

  private addPeer(connId: string, userId: string, username: string, viewport: Viewport | null = null) {
    const known = this.peers.get(connId);
    this.peers.set(connId, {
      userId,
      username,
      color: this.colorFor(userId),
      viewport: viewport ?? known?.viewport ?? null,
    });
    this.emitPresence();
  }

  /** Copies someone's view, then keeps copying it; null stops. */
  public follow(connId: string | null): void {
    this.following = connId && this.peers.has(connId) ? connId : null;
    const v = this.following ? this.peers.get(this.following)?.viewport : null;
    if (v) this.showView(v);
    this.emitPresence();
  }

  /** The user moved the view themselves: following ends. */
  private stopFollowing() {
    if (!this.following) return;
    this.following = null;
    this.emitPresence();
  }

  /** Shows all of what `v` shows, centred, however big this screen is. */
  private showView(v: Viewport) {
    const left = -v.x / v.scale;
    const top = -v.y / v.scale;
    const w = v.width / v.scale;
    const h = v.height / v.scale;
    const scale = Math.min(
      Math.max(Math.min(this.canvas.width / w, this.canvas.height / h), MIN_SCALE),
      MAX_SCALE
    );
    this.target.scale = scale;
    this.target.x = this.canvas.width / 2 - (left + w / 2) * scale;
    this.target.y = this.canvas.height / 2 - (top + h / 2) * scale;
    this.animate();
  }

  /** Sends this view when it changes, at most every VIEWPORT_SEND_INTERVAL_MS. */
  private queueViewport() {
    const v: Viewport = {
      x: Math.round(this.target.x),
      y: Math.round(this.target.y),
      scale: Math.round(this.target.scale * 1000) / 1000,
      width: this.canvas.width,
      height: this.canvas.height,
    };
    const key = `${v.x},${v.y},${v.scale},${v.width},${v.height}`;
    if (key === this.lastViewportKey || !v.width || !v.height) return;
    clearTimeout(this.viewportTimer);
    const wait = this.lastViewportSent + VIEWPORT_SEND_INTERVAL_MS - Date.now();
    const sendNow = () => {
      this.lastViewportKey = key;
      this.lastViewportSent = Date.now();
      this.sendRaw({ type: "viewport", roomId: this.roomId, ...v });
    };
    if (wait <= 0) sendNow();
    else this.viewportTimer = window.setTimeout(() => this.queueViewport(), wait);
  }
  // filter/processing for init
  private processShapes(shapes: Payload[] = []): Payload[] {
    if (!shapes.length) return [];
    const sorted = shapes.sort(
      (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
    );
    const active = new Map<string, Payload>();
    sorted.forEach((shape) => {
      if (shape.function === "erase") active.delete(shape.id);
      else if (shape.function === "draw" || shape.function === "move")
        active.set(shape.id, shape);
    });
    return Array.from(active.values());
  }

  // extablishes connectiona at boot
  private initSocket() {
    this.conn.onRejoin = () => this.rejoined();
    this.conn.onMessage = (data) => {
      if (data.type === "cursor") {
        this.cursors.set(data.connId, {
          x: data.x,
          y: data.y,
          username: data.username,
          color: this.colorFor(data.userId),
          lastSeen: Date.now(),
        });
        this.render();
      } else if (data.type === "join-requests") {
        this.onRoomEvent?.(data);
      } else if (data.type === "presenter") {
        this.onPresenter(data.presenter ?? null);
      } else if (data.type === "image-ready" && typeof data.imageId === "string") {
        // Someone's upload landed: show it if we were waiting for it.
        const entry = this.images.get(data.imageId);
        if (entry && entry.state !== "ready") this.fetchEntry(data.imageId, entry);
      } else if (data.type === "comment" || data.type === "comment-deleted" || data.type === "comment-error") {
        // Comments live in React (CommentsPanel); the canvas only draws pins.
        this.onRoomEvent?.(data);
      } else if (data.type === "role") {
        // The owner changed this person's access while the canvas is open.
        this.setReadOnly(data.role === "viewer");
        this.onRoomEvent?.({ type: "role", role: data.role === "viewer" ? "viewer" : "editor" });
      } else if (data.type === "presence" && Array.isArray(data.users)) {
        for (const u of data.users) this.addPeer(u.connId, u.userId, u.username, u.viewport);
      } else if (data.type === "presence-join") {
        this.addPeer(data.connId, data.userId, data.username);
      } else if (data.type === "presence-leave") {
        this.peers.delete(data.connId);
        if (this.cursors.delete(data.connId)) this.render();
        if (this.following === data.connId) this.following = null;
        this.emitPresence();
      } else if (data.type === "viewport") {
        const peer = this.peers.get(data.connId);
        if (!peer) return;
        peer.viewport = {
          x: data.x,
          y: data.y,
          scale: data.scale,
          width: data.width,
          height: data.height,
        };
        if (this.following === data.connId) this.showView(peer.viewport);
      } else if (data.type === "laser" && Array.isArray(data.points)) {
        // Spread the batch over the interval it was drawn in, so it fades
        // smoothly instead of in steps.
        const now = performance.now();
        const n = data.points.length;
        data.points.forEach((p: { x: number; y: number; start?: boolean }, i: number) => {
          this.addLaserPoint(data.connId, {
            x: p.x,
            y: p.y,
            start: p.start,
            t: now - ((n - 1 - i) * LASER_SEND_INTERVAL_MS) / n,
          });
        });
      } else if (data.type === "cursor-leave") {
        if (this.cursors.delete(data.connId)) this.render();
      } else if (data.type === "broadcasted") {
        this.confirm(data.message);
        try {
          const message = JSON.parse(data.message);
          this.handleSocketMessage(message, typeof data.stored === "string" ? data.stored : undefined);
        } catch (error) {
          console.error("Error parsing socket message:", error);
        }
      }
    };
  }

  // realtime handler
  /** `stored`: for un-erase, the shape as the server has it (newer servers send it). */
  private handleSocketMessage(message: any, stored?: string) {
    switch (message.function) {
      case "erase":
        this.tempShapes = this.tempShapes.filter(
          (shape) => shape.id !== message.id
        );
        if (this.loading) this.erasedWhileLoading.add(message.id);
        break;
      case "draw":
        if (!this.tempShapes.some((shape) => shape.id === message.id)) {
          this.tempShapes.push(message);
        }
        break;
      case "move":
        const existing = this.tempShapes.find((s) => s.id === message.id);
        // A move can overtake a shape that's being restored (un-erase fetches
        // it); keep the latest so the restored copy isn't stale.
        if (!existing && message.shape) this.pendingMoves.set(message.id, message);
        if (existing && message.shape) {
          // Mutate in place: the selection holds references to these objects.
          // Moves also carry style changes (color / strokeWidth).
          existing.shape = message.shape;
          if (message.color !== undefined) existing.color = message.color;
          if (message.strokeWidth !== undefined)
            existing.strokeWidth = message.strokeWidth;
          if (message.fill !== undefined) existing.fill = message.fill;
          if (message.fillColor !== undefined)
            existing.fillColor = message.fillColor;
          if (message.z !== undefined) existing.z = message.z;
          // Every move carries the whole shape, so no group means ungrouped.
          if (message.group) existing.group = message.group;
          else delete existing.group;
        }
        break;
      case "un-erase": {
        // The un-erase message has no shape; the server sends the stored one
        // alongside. (Without it, reload the board for it: old servers.)
        this.erasedWhileLoading.delete(message.id);
        const restore = (fetched: Payload | undefined) => {
          const found = this.pendingMoves.get(message.id) ?? fetched;
          this.pendingMoves.delete(message.id);
          if (fetched && found && !this.tempShapes.some((s) => s.id === found.id)) {
            this.tempShapes.push(found);
            this.render();
          }
        };
        if (stored !== undefined) restore(parseStored([stored])[0]);
        else loadShapes(this.roomId).then((all) => restore(all.find((s) => s.id === message.id)), () => {});
        break;
      }
    }
    this.render();
  }

  // initalises all Listeners at boot
  private initEvents() {
    this.canvas.addEventListener("mousedown", this.onMouseDown);
    this.canvas.addEventListener("mousemove", this.onMouseMove);
    this.canvas.addEventListener("mouseup", this.onMouseUp);
    this.canvas.addEventListener("wheel", this.onWheel);
    this.canvas.addEventListener("mouseleave", this.onMouseLeave);
    this.canvas.addEventListener("dblclick", this.onDoubleClick);
    document.addEventListener("keydown", this.onKeyDown);
    document.addEventListener("copy", this.onCopy);
    document.addEventListener("cut", this.onCut);
    document.addEventListener("paste", this.onPaste);
    this.canvas.addEventListener("dragover", this.onDragOver);
    this.canvas.addEventListener("drop", this.onDrop);
    this.cursorPurge = window.setInterval(() => {
      const cutoff = Date.now() - CURSOR_STALE_MS;
      let removed = false;
      for (const [id, c] of this.cursors) {
        if (c.lastSeen < cutoff) removed = this.cursors.delete(id) || removed;
      }
      if (removed) this.render();
    }, 5_000);
    // Touch support
    this.canvas.addEventListener("touchstart", this.onTouchStart, {
      passive: false,
    });
    this.canvas.addEventListener("touchmove", this.onTouchMove, {
      passive: false,
    });
    this.canvas.addEventListener("touchend", this.onTouchEnd, {
      passive: false,
    });
    this.canvas.addEventListener("touchcancel", this.onTouchEnd, {
      passive: false,
    });
  }

  // --- Resize Handling ---
  private handleResize = (entries: ResizeObserverEntry[]) => {
    const entry = entries[0];
    if (!entry) return;
    const { width, height } = entry.contentRect;
    this.canvas.width = width;
    this.canvas.height = height;
    const shown = this.presenting && this.tempShapes.find((s) => s.id === this.presenting);
    if (shown) this.showFrame(shown);
    this.render();
  };

  // --- Tool Management ---
  public setNoteColor(color: string): void {
    this.noteColor = color;
  }

  /** A note centred on `at`, with the text editor open on it. */
  private placeSticky(at: Point) {
    const payload: Payload = {
      function: "draw",
      id: `${Math.random() * 11}`,
      shape: {
        type: "rect",
        kind: "sticky",
        x: at.x - STICKY_SIZE / 2,
        y: at.y - STICKY_SIZE / 2,
        width: STICKY_SIZE,
        height: STICKY_SIZE,
      },
      color: this.style.color,
      strokeWidth: this.style.strokeWidth,
      fill: "solid",
      fillColor: this.noteColor,
      z: this.nextZ(),
      timestamp: Date.now(),
    };
    this.tempShapes.push(payload);
    this.sendShape(payload);
    this.addToHistory({ type: "draw", payload });
    this.openLabelEditor(payload);
  }

  /** A frame: a faint area with a thin border, and its name above the corner. */
  private drawFrame(payload: Payload, opts: { fill?: boolean; color?: string }) {
    const { x, y, w, h } = normRect(payload.shape as RectShape);
    const ctx = this.ctx;
    if (opts.fill === false) {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.stroke();
      return;
    }
    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.03)";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = opts.color ?? "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 1.5 / this.current.scale;
    ctx.strokeRect(x, y, w, h);
    if (payload.id !== this.editor?.labelOf && !(this.lodStep && FRAME_NAME_SIZE * this.current.scale < LEGIBLE_TEXT_PX)) {
      ctx.font = this.textFont(FRAME_NAME_SIZE);
      ctx.fillStyle = opts.color ?? "rgba(255, 255, 255, 0.65)";
      ctx.textBaseline = "bottom";
      ctx.textAlign = "left";
      let name = frameName(payload);
      // Cut to the frame's width.
      if (ctx.measureText(name).width > w) {
        while (name.length > 1 && ctx.measureText(name + "…").width > w) name = name.slice(0, -1);
        name += "…";
      }
      ctx.fillText(name, x, y - FRAME_TAG_GAP);
    }
    ctx.restore();
  }

  /** The frame whose name is at `p`, if any (names sit outside their frames). */
  private frameNameAt(p: Point): Payload | undefined {
    for (let i = this.tempShapes.length - 1; i >= 0; i--) {
      const s = this.tempShapes[i]!;
      if (!isFrame(s.shape)) continue;
      const { x, y, w } = normRect(s.shape as RectShape);
      if (p.x >= x && p.x <= x + w && p.y >= y - FRAME_TAG_H - FRAME_TAG_GAP && p.y <= y) return s;
    }
    return undefined;
  }

  /** Shapes lying wholly inside a frame. */
  private frameContents(frame: Payload): Payload[] {
    const f = normRect(frame.shape as RectShape);
    return this.tempShapes.filter((s) => {
      if (s === frame || isFrame(s.shape)) return false;
      const b = this.getShapeBoundingBox(s);
      return !!b && b.minX >= f.x && b.maxX <= f.x + f.w && b.minY >= f.y && b.maxY <= f.y + f.h;
    });
  }

  /** Dragging frames: what's inside them comes along (and leaves the selection after). */
  private carryFrameContents() {
    const selected = new Set(this.selection.selectedShapes);
    const frames = this.selection.selectedShapes.filter((s) => isFrame(s.shape));
    if (!frames.length) return;
    const carried = new Set<Payload>();
    for (const f of frames) for (const s of this.frameContents(f)) if (!selected.has(s)) carried.add(s);
    this.carried = [...carried];
    this.selection.selectedShapes = [...this.selection.selectedShapes, ...this.carried];
  }

  // --- Presenting frames ---

  /** Frames in presenting order: by name, numbers counted ("Frame 2" before "Frame 10"). */
  private framesInOrder(): Payload[] {
    return this.tempShapes.filter((s) => isFrame(s.shape)).sort((a, b) => byName.compare(frameName(a), frameName(b)));
  }

  /**
   * Presents to the room from `frameId` (or the first frame); null stops.
   * Everyone else in the room follows along (see "present" in the protocol).
   */
  public present(frameId: string | null): void {
    if (this.editor) this.commitTextEditor();
    const frames = this.framesInOrder();
    const frame = frameId === null ? undefined : (frames.find((f) => f.id === frameId) ?? frames[0]);
    const wasPresenting = !!this.presenting && !this.watching;
    this.watching = false;
    this.setPresenting(frame);
    if (frame || wasPresenting) this.sendRaw({ type: "present", roomId: this.roomId, frameId: this.presenting });
    this.emitPresenter();
  }

  /** Shows `frame` alone, filling the screen; undefined goes back to the board. */
  private setPresenting(frame: Payload | undefined) {
    this.presenting = frame?.id ?? null;
    if (frame) {
      this.stopFollowing();
      this.selection.selectedShapes = [];
      this.selection.selectedShape = undefined;
      this.showFrame(frame);
    }
    this.emitPresent();
    this.render();
  }

  /** Follows someone else's presentation (on), or steps out of it (off). */
  public followPresentation(on: boolean): void {
    if (on && this.roomPresenter) {
      if (this.editor) this.commitTextEditor();
      this.watching = true;
      this.watchPresenter();
    } else if (!on && this.watching) {
      this.watching = false;
      this.setPresenting(undefined);
    }
    this.emitPresenter();
  }

  /** Shows the presenter's frame, once it's loaded here. */
  private watchPresenter() {
    const p = this.roomPresenter;
    if (!this.watching || !p || this.presenting === p.frameId) return;
    const frame = this.tempShapes.find((s) => s.id === p.frameId && isFrame(s.shape));
    if (frame) this.setPresenting(frame);
  }

  /** The room's presenter changed, or moved to another frame. */
  private onPresenter(p: { connId: string; username: string; frameId: string; self?: boolean } | null) {
    if (!p || p.self) {
      // Nobody presents now (or it's us): those following go back to the board.
      this.roomPresenter = null;
      if (this.watching) {
        this.watching = false;
        this.setPresenting(undefined);
      }
    } else {
      // Someone starts (or takes over, even from us): everyone follows.
      if (this.roomPresenter?.connId !== p.connId) this.watching = true;
      this.roomPresenter = { connId: p.connId, username: p.username, frameId: p.frameId };
      this.watchPresenter();
    }
    this.emitPresenter();
  }

  private emitPresenter() {
    this.onRoomEvent?.({
      type: "presenter",
      presenter: this.roomPresenter && { connId: this.roomPresenter.connId, username: this.roomPresenter.username },
      watching: this.watching,
    });
  }

  /** Starts presenting: from the selected frame if there is one, else the first. */
  public startPresenting(): void {
    const picked = this.selection.selectedShapes.find((s) => isFrame(s.shape));
    const first = picked ?? this.framesInOrder()[0];
    if (first) this.present(first.id);
  }

  /** Next (+1) or previous (-1) frame while presenting. */
  public presentStep(dir: 1 | -1): void {
    if (!this.presenting || this.watching) return; // the presenter moves
    const frames = this.framesInOrder();
    const i = frames.findIndex((f) => f.id === this.presenting);
    const next = frames[i + dir];
    if (next) this.present(next.id);
  }

  private showFrame(frame: Payload) {
    const { x, y, w, h } = normRect(frame.shape as RectShape);
    const scale = Math.min(
      Math.max(Math.min((this.canvas.width - 2 * PRESENT_MARGIN) / Math.max(w, 1), (this.canvas.height - 2 * PRESENT_MARGIN) / Math.max(h, 1)), MIN_SCALE),
      MAX_SCALE
    );
    this.target.scale = scale;
    this.target.x = this.canvas.width / 2 - (x + w / 2) * scale;
    this.target.y = this.canvas.height / 2 - (y + h / 2) * scale;
    this.animate();
  }

  private emitPresent() {
    const frames = this.framesInOrder();
    const i = frames.findIndex((f) => f.id === this.presenting);
    this.onRoomEvent?.({
      type: "present",
      frameId: this.presenting,
      index: i,
      total: frames.length,
      name: i >= 0 ? frameName(frames[i]!) : "",
      // Following someone else's presentation: whose.
      by: this.watching ? (this.roomPresenter?.username ?? null) : null,
    });
  }

  /** Tells the UI which frames exist (for Present), when that changes. */
  private emitFrames() {
    // Following a presentation that started before its frame loaded here.
    if (this.watching && this.presenting !== this.roomPresenter?.frameId) this.watchPresenter();
    const frames = this.framesInOrder();
    const key = frames.map((f) => `${f.id}:${frameName(f)}`).join("|");
    if (key === this.lastFramesKey) return;
    this.lastFramesKey = key;
    this.onRoomEvent?.({ type: "frames", frames: frames.map((f) => ({ id: f.id, name: frameName(f) })) });
    if (this.presenting) {
      // The frame went away (erased, by anyone): show the next one, or stop.
      // Following someone, it's theirs to do: we go where they go.
      if (this.watching) this.emitPresent();
      else if (!frames.some((f) => f.id === this.presenting)) this.present(frames[0]?.id ?? null);
      else this.emitPresent();
    }
  }

  /** A note: an opaque square with a soft shadow, and dark text. */
  /**
   * A note: paper in the note colour, a strip of tape across the top, the
   * bottom-right corner folded up, and dark handwriting. Its box is still the
   * plain rectangle (hit-testing, selection, label layout).
   */
  private drawSticky(payload: Payload, opts: { fill?: boolean; color?: string }) {
    const { x, y, w, h } = normRect(payload.shape as RectShape);
    const ctx = this.ctx;
    if (opts.fill === false) {
      // The selection halo: just the outline.
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.stroke();
      return;
    }
    const fold = Math.min(Math.max(Math.min(w, h) * 0.12, 6), 28);
    const paper = () => {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + h - fold);
      ctx.lineTo(x + w - fold, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
    };
    const detail = !this.lodStep; // zoomed out, a flat note is enough
    ctx.save();
    if (detail) {
      // Screen pixels (shadows ignore the zoom transform).
      ctx.shadowColor = "rgba(0, 0, 0, 0.4)";
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 5;
    }
    ctx.fillStyle = opts.color ?? payload.fillColor ?? STICKY_DEFAULT_COLOR;
    paper();
    ctx.fill();
    ctx.restore();
    if (detail) {
      ctx.save();
      // Light from above: a touch brighter at the top, deeper at the bottom.
      const shade = ctx.createLinearGradient(0, y, 0, y + h);
      shade.addColorStop(0, "rgba(255, 255, 255, 0.14)");
      shade.addColorStop(0.5, "rgba(255, 255, 255, 0)");
      shade.addColorStop(1, "rgba(0, 0, 0, 0.07)");
      ctx.fillStyle = shade;
      paper();
      ctx.fill();
      // The folded corner: the paper's underside, a shade darker, casting a
      // little shadow on the note.
      ctx.shadowColor = "rgba(0, 0, 0, 0.25)";
      ctx.shadowBlur = 4;
      ctx.shadowOffsetX = -1;
      ctx.shadowOffsetY = -1;
      ctx.beginPath();
      ctx.moveTo(x + w, y + h - fold);
      ctx.lineTo(x + w - fold, y + h - fold);
      ctx.lineTo(x + w - fold, y + h);
      ctx.closePath();
      ctx.fillStyle = opts.color ?? payload.fillColor ?? STICKY_DEFAULT_COLOR;
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.fillStyle = "rgba(0, 0, 0, 0.18)";
      ctx.fill();
      ctx.restore();
      this.drawTape(x + w / 2, y, Math.min(w * 0.42, 96), Math.min(Math.max(h * 0.12, 12), 26), tapeAngle(payload.id));
    }
    if (payload.id !== this.editor?.labelOf) {
      ctx.save();
      ctx.strokeStyle = STICKY_INK; // drawLabel writes in the stroke colour
      this.drawLabel(payload.shape, false);
      ctx.restore();
    }
  }

  /** A strip of frosted tape centred on (cx, cy), with torn short ends. */
  private drawTape(cx: number, cy: number, w: number, h: number, angle: number) {
    const ctx = this.ctx;
    const teeth = 4;
    const jag = Math.min(3, h / 6);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h / 2);
    ctx.lineTo(w / 2, -h / 2);
    for (let i = 1; i <= teeth; i++) ctx.lineTo(w / 2 + (i % 2 ? -jag : 0), -h / 2 + (h * i) / teeth);
    ctx.lineTo(-w / 2, h / 2);
    for (let i = 1; i <= teeth; i++) ctx.lineTo(-w / 2 + (i % 2 ? jag : 0), h / 2 - (h * i) / teeth);
    ctx.closePath();
    ctx.shadowColor = "rgba(0, 0, 0, 0.18)";
    ctx.shadowBlur = 2;
    ctx.fillStyle = "rgba(244, 240, 228, 0.62)";
    ctx.fill();
    ctx.restore();
  }

  // --- Comment pins ---

  /** The shapes to pin, from the comments panel: open threads per shape. */
  public setCommentPins(pins: { shapeId: string; count: number; active: boolean }[]): void {
    this.pins = new Map(pins.map((p) => [p.shapeId, { count: p.count, active: p.active }]));
    this.lastMissingKey = ""; // tell the panel again which are gone
    this.render();
  }

  /** What a comment pins to under `pos`: the top shape there, else a frame. */
  private commentTargetAt(pos: Point): Payload | undefined {
    const pad = 4 / this.current.scale;
    for (let i = this.tempShapes.length - 1; i >= 0; i--) {
      const s = this.tempShapes[i]!;
      if (isFrame(s.shape)) continue;
      if (this.isPointInShape(pos, s) || this.containsPoint(s, pos, pad)) return s;
    }
    for (let i = this.tempShapes.length - 1; i >= 0; i--) {
      const s = this.tempShapes[i]!;
      if (isFrame(s.shape) && this.containsPoint(s, pos)) return s;
    }
    return undefined;
  }

  /** Each pinned shape gets a speech bubble at its top-right corner, in screen space. */
  private drawPins() {
    this.pinHits = [];
    if (!this.pins.size) return;
    const byId = new Map<string, Payload>();
    for (const s of this.tempShapes) if (this.pins.has(s.id)) byId.set(s.id, s);
    // Shapes erased (by anyone): their threads say so in the panel.
    const missing = [...this.pins.keys()].filter((id) => !byId.has(id)).sort();
    const key = missing.join("|");
    if (key !== this.lastMissingKey) {
      this.lastMissingKey = key;
      this.onRoomEvent?.({ type: "comment-missing", shapeIds: missing });
    }
    if (this.presenting) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.font = "700 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const [shapeId, pin] of this.pins) {
      const shape = byId.get(shapeId);
      const b = shape && this.getShapeBoundingBox(shape);
      if (!b) continue;
      // The tail's tip just off the corner; the bubble up and to the right of it.
      const tipX = b.maxX * this.current.scale + this.current.x + 2;
      const tipY = b.minY * this.current.scale + this.current.y - 2;
      const x = tipX + PIN_R + 2;
      const y = tipY - PIN_R - 2;
      if (x < -PIN_R || y < -PIN_R || x > this.canvas.width + PIN_R || y > this.canvas.height + PIN_R) continue;
      // A speech bubble: the circle, open around its lower left, with the tail there.
      const toward = Math.PI * 0.75; // down-left, in canvas angles
      const gap = 0.32;
      ctx.beginPath();
      ctx.arc(x, y, PIN_R, toward + gap, toward - gap + Math.PI * 2);
      ctx.lineTo(tipX, tipY);
      ctx.closePath();
      ctx.fillStyle = pin.active ? PIN_ACTIVE : PIN_FILL;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = PIN_INK;
      ctx.stroke();
      ctx.fillStyle = pin.active ? "#FFFFFF" : PIN_INK;
      ctx.fillText(pin.count > 9 ? "9+" : String(pin.count), x, y + 0.5);
      this.pinHits.push({ shapeId, x, y });
    }
    ctx.restore();
  }

  /** The pinned shape whose bubble is under the pointer, if any (topmost drawn last). */
  private pinAt(e: MouseEvent): string | undefined {
    if (!this.pinHits.length) return undefined;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    for (let i = this.pinHits.length - 1; i >= 0; i--) {
      const p = this.pinHits[i]!;
      if ((x - p.x) ** 2 + (y - p.y) ** 2 <= (PIN_R + 3) ** 2) return p.shapeId;
    }
    return undefined;
  }

  /** Brings a shape into view (and selects it, with the Select tool). False if it's gone. */
  public focusShape(shapeId: string): boolean {
    const shape = this.tempShapes.find((s) => s.id === shapeId);
    const b = shape && this.getShapeBoundingBox(shape);
    if (!shape || !b) return false;
    this.stopFollowing();
    // Zoom out only if it doesn't fit; never zoom in.
    const w = Math.max(b.maxX - b.minX, 1);
    const h = Math.max(b.maxY - b.minY, 1);
    const fit = Math.min((this.canvas.width - 2 * FIT_MARGIN) / w, (this.canvas.height - 2 * FIT_MARGIN) / h);
    const scale = Math.max(Math.min(this.target.scale, fit), MIN_SCALE);
    this.target.scale = scale;
    this.target.x = this.canvas.width / 2 - ((b.minX + b.maxX) / 2) * scale;
    this.target.y = this.canvas.height / 2 - ((b.minY + b.maxY) / 2) * scale;
    if (this.selectedTool === Tools.Interact) {
      this.selection.selectedShapes = [shape];
      this.selection.selectedShape = shape;
    }
    this.animate();
    this.render();
    return true;
  }

  /** A few words naming a shape, for the comments panel: 'Sticky note "Ship it"'. Null if it's gone. */
  public describeShape(shapeId: string): string | null {
    const p = this.tempShapes.find((s) => s.id === shapeId);
    if (!p) return null;
    const s = p.shape;
    let name: string;
    let words: string | undefined;
    if (s.type === "rect") {
      const kinds: Record<string, string> = {
        rounded: "Rounded rectangle",
        diamond: "Diamond",
        triangle: "Triangle",
        sticky: "Sticky note",
        frame: "Frame",
        image: "Image",
      };
      name = (s.kind && kinds[s.kind]) || "Rectangle";
      words = s.label;
    } else if (s.type === "ellipse") {
      name = "Ellipse";
      words = s.label;
    } else if (s.type === "line") {
      name = s.startBind || s.endBind ? "Connector" : s.arrowEnd ? "Arrow" : "Line";
    } else if (s.type === "pencil") {
      name = s.highlight ? "Highlight" : "Drawing";
    } else {
      name = "Text";
      words = s.text;
    }
    const short = words?.trim().replace(/\s+/g, " ");
    return short ? `${name} “${short.length > 28 ? short.slice(0, 27) + "…" : short}”` : name;
  }

  public setToolLock(locked: boolean): void {
    this.toolLocked = locked;
  }

  /**
   * Called with each shape a drawing tool makes. Unless the tool is locked,
   * one-shot tools (shapes, lines, text) switch to Select with the new shape
   * selected, ready to move or resize. Pencil and highlighter stay on.
   */
  private finishedShape(payload: Payload) {
    if (this.toolLocked) return;
    const oneShot = [
      Tools.Rect, Tools.RoundRect, Tools.Ellipse, Tools.Diamond, Tools.Triangle,
      Tools.Line, Tools.Arrow, Tools.Text, Tools.Sticky, Tools.Frame,
    ].includes(this.selectedTool);
    if (!oneShot) return;
    this.selectedTool = Tools.Interact;
    this.canvas.style.cursor = "crosshair";
    this.selection.selectedShapes = [payload];
    this.selection.selectedShape = payload;
    this.onRoomEvent?.({ type: "tool", tool: Tools.Interact });
  }

  /** Switches view-only on or off; work in progress is dropped, not saved. */
  public setReadOnly(on: boolean): void {
    if (this.readOnly === on) return;
    this.readOnly = on;
    if (!on) return;
    // Writes still waiting can't be saved any more: the server refuses viewers'.
    this.outbox = [];
    this.emitSync();
    this.detachTextEditor(); // the server would refuse it anyway
    this.drawing.active = false;
    this.pencilPoints = [];
    this.eraserState.active = false;
    this.eraserState.shapesToErase.clear();
    this.selection.selectedShapes = [];
    this.selection.selectedShape = undefined;
    this.selection.isDragging = false;
    this.selection.isResizing = false;
    this.selection.isMultiSelect = false;
    this.onStopInteracting();
    this.render();
  }

  public setTool(tool: Tools): void {
    if (this.editor) this.commitTextEditor();
    // Clear eraser state when switching tools
    if (this.selectedTool === Tools.Eraser && tool !== Tools.Eraser) {
      this.eraserState.active = false;
      this.eraserState.shapesToErase.clear();
      this.render();
    }
    this.selectedTool = tool;
    this.canvas.style.cursor = tool === Tools.Hand ? "grab" : "crosshair";
    if (tool !== Tools.Interact) {
      this.selection.selectedShape = undefined;
      this.selection.selectedShapes = [];
      this.selection.isMultiSelect = false;
    }
  }

  // --- Shape Manipulation ---
  private updateShapePosition(shape: Payload, pos: { x: number; y: number }) {
    const { shape: s } = shape;
    const current = this.getShapePosition(shape);
    const dx = pos.x - current.x;
    const dy = pos.y - current.y;
    switch (s.type) {
      case "rect":
      case "text":
        s.x = pos.x;
        s.y = pos.y;
        break;
      case "ellipse":
        s.x = pos.x;
        s.y = pos.y;
        break;
      case "line":
        s.x = pos.x;
        s.y = pos.y;
        s.x2 += dx;
        s.y2 += dy;
        break;
      case "pencil":
        if (s.points) {
          s.points = s.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy }));
        }
        break;
    }
    shape.timestamp = Date.now();
    shape.function = "move";
  }

  private moveShape(payload: Payload, x: number, y: number): void {
    this.updateShapePosition(payload, { x, y });
    this.sendShapeMessage(payload);
    this.animate();
  }

  // --- History Management ---
  /** Collects history while a multi-shape action runs, so it undoes as one step. */
  private batchDepth = 0;
  private batched: Action[] = [];

  private batch<T>(fn: () => T): T {
    this.batchDepth++;
    try {
      return fn();
    } finally {
      if (--this.batchDepth === 0) {
        const actions = this.batched;
        this.batched = [];
        if (actions.length === 1) this.addToHistory(actions[0]!);
        else if (actions.length) this.addToHistory({ type: "batch", actions });
      }
    }
  }

  private addToHistory(action: Action): void {
    if (this.batchDepth) {
      this.batched.push(action);
      return;
    }
    this.history.push(action);
    this.redoStack = [];
    if (this.history.length > this.maxHistorySize) {
      this.history.shift();
    }
  }

  public undo(): void {
    if (this.readOnly) return;
    if (this.history.length === 0) return;
    const action = this.history.pop()!;
    this.redoStack.push(action);
    this.applyHistoryAction(action, true);
    this.render();
  }

  public redo(): void {
    if (this.readOnly) return;
    if (this.redoStack.length === 0) return;
    const action = this.redoStack.pop()!;
    this.history.push(action);
    this.applyHistoryAction(action, false);
    this.render();
  }

  private applyHistoryAction(action: Action, isUndo: boolean) {
    switch (action.type) {
      case "batch": {
        const steps = isUndo ? [...action.actions].reverse() : action.actions;
        steps.forEach((a) => this.applyHistoryAction(a, isUndo));
        break;
      }
      case "regroup": {
        const target = this.tempShapes.find((s) => s.id === action.payload.id);
        if (target) this.setGroup(target, isUndo ? action.before : action.after);
        break;
      }
      case "draw":
        if (isUndo) {
          this.tempShapes = this.tempShapes.filter(
            (shape) => shape.id !== action.payload.id
          );
          this.sendShapeMessage("erase", action.payload.id);
        } else {
          const drawPayload = { ...action.payload, timestamp: Date.now() };
          this.tempShapes.push(drawPayload);
          this.sendShapeMessage(drawPayload);
        }
        break;
      case "erase":
        if (isUndo) {
          this.tempShapes.push({ ...action.payload, timestamp: Date.now() });
          // Un-erase the stored row. The whole shape rides along: if the row
          // was purged (a day after the erase), the server stores it afresh.
          this.sendShapeMessage({
            ...action.payload,
            function: "un-erase",
            timestamp: Date.now(),
          });
        } else {
          this.tempShapes = this.tempShapes.filter(
            (shape) => shape.id !== action.payload.id
          );
          this.sendShapeMessage("erase", action.payload.id);
        }
        break;
      case "move":
        const shape = this.tempShapes.find((s) => s.id === action.payload.id);
        if (shape) {
          const pos = isUndo ? action.oldPosition : action.newPosition;
          if (pos) {
            this.updateShapePosition(shape, pos);
            this.sendShapeMessage(shape);
          }
        }
        break;
      case "style": {
        const target = this.tempShapes.find((s) => s.id === action.payload.id);
        if (target) {
          this.applyStyleTo(target, isUndo ? action.oldStyle : action.newStyle);
        }
        break;
      }
      case "update": {
        const target = this.tempShapes.find((s) => s.id === action.payload.id);
        if (target) {
          target.shape = JSON.parse(
            JSON.stringify(isUndo ? action.before : action.after)
          );
          target.function = "move";
          target.timestamp = Date.now();
          this.sendShapeMessage(target);
        }
        break;
      }
      case "order": {
        const target = this.tempShapes.find((s) => s.id === action.payload.id);
        if (target) this.setZ(target, isUndo ? action.before : action.after);
        break;
      }
    }
  }

  // --- Layer order ---
  // tempShapes is kept sorted by z (render sorts it), so array order is paint
  // order and hit-testing, which walks it backwards, finds the top shape.
  private zOf = (p: Payload) => p.z ?? 0;

  /** One above the current top shape: where new shapes go. */
  private nextZ(): number {
    return this.tempShapes.reduce((m, s) => Math.max(m, this.zOf(s)), 0) + 1;
  }

  private setZ(payload: Payload, z: number) {
    payload.z = z;
    payload.function = "move";
    payload.timestamp = Date.now();
    this.sendShapeMessage(payload);
  }

  /** Moves the selection above (or below) every other shape, keeping its own order. */
  private reorderSelected(toFront: boolean): void {
    if (this.readOnly) return;
    const selected = new Set(this.selection.selectedShapes);
    if (!selected.size) return;
    const zs = this.tempShapes.map(this.zOf);
    const inOrder = this.tempShapes.filter((s) => selected.has(s));
    const others = this.tempShapes.filter((s) => !selected.has(s)).map(this.zOf);
    // Already there: don't fill the undo stack with no-ops.
    const mine = inOrder.map(this.zOf);
    if (toFront ? Math.min(...mine) > Math.max(...others) : Math.max(...mine) < Math.min(...others))
      return;
    const start = toFront
      ? Math.max(0, ...zs) + 1
      : Math.min(0, ...zs) - inOrder.length;
    this.batch(() =>
      inOrder.forEach((shape, i) => {
        const before = this.zOf(shape);
        const after = start + i;
        this.setZ(shape, after);
        this.addToHistory({ type: "order", payload: shape, before, after });
      })
    );
    this.render();
  }

  public bringToFront(): void {
    this.reorderSelected(true);
  }

  public sendToBack(): void {
    this.reorderSelected(false);
  }

  // --- Styling ---
  private styleOf(payload: Payload): ShapeStyle {
    const color = payload.color ?? LEGACY_STYLE.color;
    return {
      color,
      strokeWidth: payload.strokeWidth ?? LEGACY_STYLE.strokeWidth,
      fill: payload.fill ?? LEGACY_STYLE.fill,
      // Shapes filled before fill colours existed follow their stroke.
      fillColor: payload.fillColor ?? color,
    };
  }

  /** The current style as stored on a new shape: fill only where it applies. */
  private styleFor(shape: Shapes): Partial<ShapeStyle> {
    const { fill, fillColor, ...stroke } = this.style;
    return isFillable(shape) ? { ...stroke, fill, fillColor } : stroke;
  }

  // Persists through the "move" path: the server stores the whole payload.
  private applyStyleTo(payload: Payload, style: ShapeStyle) {
    payload.color = style.color;
    payload.strokeWidth = style.strokeWidth;
    if (isFillable(payload.shape)) {
      payload.fill = style.fill;
      payload.fillColor = style.fillColor;
    }
    payload.timestamp = Date.now();
    payload.function = "move";
    this.sendShapeMessage(payload);
  }

  /** Sets the style for new shapes and restyles any selected shapes. */
  public setStyle(style: Partial<ShapeStyle>): void {
    if (this.readOnly) return;
    this.style = { ...this.style, ...style };
    this.batch(() => this.restyleSelection(style));
    this.render();
  }

  private restyleSelection(style: Partial<ShapeStyle>) {
    for (const shape of this.selection.selectedShapes) {
      const oldStyle = this.styleOf(shape);
      const patch = { ...style };
      // Picking a fill colour for an unfilled shape fills it.
      if (patch.fillColor && !patch.fill && oldStyle.fill === "none")
        patch.fill = "solid";
      if (!isFillable(shape.shape)) {
        // lines, pencil, text
        delete patch.fill;
        delete patch.fillColor;
      }
      const newStyle = { ...oldStyle, ...patch };
      if (
        oldStyle.color === newStyle.color &&
        oldStyle.strokeWidth === newStyle.strokeWidth &&
        oldStyle.fill === newStyle.fill &&
        oldStyle.fillColor === newStyle.fillColor
      )
        continue;
      this.applyStyleTo(shape, newStyle);
      this.addToHistory({ type: "style", payload: shape, oldStyle, newStyle });
    }
  }

  // --- Selection commands (keyboard shortcuts) ---
  // --- Copy and paste ---

  /** Ctrl+C: the selection, as text any draw.app tab can paste. Viewers may copy too. */
  private onCopy = (e: ClipboardEvent) => {
    if (isTypingIn(e.target) || this.editor) return;
    const selected = this.selection.selectedShapes;
    if (!selected.length || !e.clipboardData) return;
    e.preventDefault();
    // The room goes along: pasted elsewhere, its images are copied over.
    const text = JSON.stringify({ type: CLIPBOARD_TYPE, version: 1, room: this.roomId, shapes: selected });
    e.clipboardData.setData("text/plain", text);
    if (e.type === "copy") this.copyPicture(text);
  };

  /**
   * Puts a PNG of the selection on the clipboard too (where the browser
   * allows it), so a copy pastes as a picture into chats and documents. Our
   * text goes with it: pasted back on a board, it's still shapes.
   */
  private copyPicture(text: string) {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return;
    const png = this.exportFile("png").then((out) => {
      if (!out) throw new Error("Nothing to copy");
      return out.blob;
    });
    navigator.clipboard
      .write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "image/png": png })])
      .catch(() => {
        // Refused (no permission, the page lost focus): the text copy stands.
      });
  }

  private onCut = (e: ClipboardEvent) => {
    if (this.readOnly) return;
    this.onCopy(e);
    if (e.defaultPrevented) this.deleteSelected();
  };

  /**
   * Ctrl+V: our shapes paste as shapes, images (a screenshot, a copied
   * picture) as images, and any other text becomes a text shape.
   */
  private onPaste = (e: ClipboardEvent) => {
    if (this.readOnly || isTypingIn(e.target) || this.editor || !e.clipboardData) return;
    const text = e.clipboardData.getData("text/plain");
    const clip = text ? readClipboardShapes(text) : null;
    if (clip) {
      e.preventDefault();
      void this.pasteClipboard(clip);
      return;
    }
    const files = imageFiles(e.clipboardData);
    if (files.length) {
      e.preventDefault();
      void this.addImages(files, this.pasteTarget());
      return;
    }
    if (text?.trim()) {
      e.preventDefault();
      this.pasteText(text.trim().slice(0, PASTE_MAX_TEXT));
    }
  };

  /** Files dragged over the board: say a drop is welcome. */
  private onDragOver = (e: DragEvent) => {
    if (this.readOnly || !e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };

  /** Images dropped on the board land where they're dropped. Other files are refused. */
  private onDrop = (e: DragEvent) => {
    if (this.readOnly || !e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault(); // or the browser opens the file, leaving the board
    const files = imageFiles(e.dataTransfer);
    if (files.length) void this.addImages(files, this.getMousePos(e));
    else this.emitUploads("Only images can be dropped on the board");
  };

  /**
   * Shapes from our clipboard. Copied in another room, their images aren't
   * reachable here: each is fetched from there (we're a member) and stored
   * in this room first. Images that can't be copied are left out.
   */
  private async pasteClipboard({ shapes, room }: { shapes: Payload[]; room?: number }) {
    const ids = [
      ...new Set(shapes.filter((s) => isImage(s.shape)).map((s) => (s.shape as RectShape).imageId).filter((id): id is string => !!id)),
    ];
    if (room === undefined || room === this.roomId || !ids.length) return this.pasteShapes(shapes);
    const moved = new Map<string, string>();
    let failure: string | null = null;
    this.fetching += ids.length;
    this.emitUploads();
    for (const id of ids) {
      try {
        const blob = await fetchImage(room, id);
        moved.set(id, this.queueUpload(blob, await createImageBitmap(blob)));
      } catch {
        failure = "An image couldn't be copied";
      } finally {
        this.fetching--;
      }
    }
    this.emitUploads(failure);
    const kept = shapes.flatMap((s) => {
      if (!isImage(s.shape)) return [s];
      const to = moved.get((s.shape as RectShape).imageId ?? "");
      return to ? [{ ...s, shape: { ...s.shape, imageId: to } }] : [];
    });
    if (kept.length) this.pasteShapes(kept);
  }

  /**
   * Places image files side by side, centred on `at`, at their own size (in
   * screen pixels, at 100%), shrunk to fit the view, and queues them to be
   * stored. Nothing waits on the network: they show (and sync) at once,
   * offline too. One undo step; they end up selected.
   */
  private async addImages(files: File[], at: Point) {
    if (this.readOnly) return;
    const picked = files.slice(0, IMAGE_PASTE_MAX);
    let failure: string | null = files.length > picked.length ? `Only ${IMAGE_PASTE_MAX} images at a time` : null;
    const added: { id: string; w: number; h: number }[] = [];
    for (const file of picked) {
      try {
        const { blob, bitmap } = await prepareImage(file);
        added.push({ id: this.queueUpload(blob, bitmap), w: bitmap.width, h: bitmap.height });
      } catch {
        failure = "That image couldn't be read";
      }
    }
    this.emitUploads(failure);
    if (!added.length || this.disposed) return;

    // A screenshot from a high-density screen is twice its on-screen size.
    const density = window.devicePixelRatio || 1;
    const scale = this.current.scale;
    const maxW = (this.canvas.width * IMAGE_VIEW_SHARE) / scale;
    const maxH = (this.canvas.height * IMAGE_VIEW_SHARE) / scale;
    const sizes = added.map(({ w, h }) => {
      const k = Math.min(1 / density, maxW / w, maxH / h);
      return { w: Math.max(1, w * k), h: Math.max(1, h * k) };
    });
    const total = sizes.reduce((sum, b) => sum + b.w, 0) + IMAGE_GAP * (sizes.length - 1);
    let x = at.x - total / 2;
    const top = this.nextZ();
    const placed: Payload[] = added.map(({ id }, i) => {
      const { w, h } = sizes[i]!;
      const payload: Payload = {
        function: "draw",
        id: `${Math.random() * 11}`,
        shape: { type: "rect", kind: "image", imageId: id, x, y: at.y - h / 2, width: w, height: h },
        z: top + i,
        timestamp: Date.now(),
      };
      x += w + IMAGE_GAP;
      return payload;
    });
    this.batch(() =>
      placed.forEach((payload) => {
        this.tempShapes.push(payload);
        this.sendShapeMessage(payload);
        this.addToHistory({ type: "draw", payload });
      })
    );
    this.selectPasted(placed);
  }

  /** A prepared picture: shown from memory at once, stored when the network lets us. Returns its new id. */
  private queueUpload(blob: Blob, bitmap: ImageBitmap): string {
    const imageId = crypto.randomUUID();
    this.images.set(imageId, { state: "ready", bitmap, blob, tries: 0, done: Promise.resolve() });
    this.uploads.push({ imageId, blob, tries: 0, nextAt: 0 });
    this.emitSync();
    void this.flushUploads();
    return imageId;
  }

  /**
   * Sends the oldest waiting upload, then the next. Offline, or after a
   * failure that may pass (no answer, a server error, too many at once), it
   * waits and tries again, sooner once the network is back. Refused (too big,
   * not an image, no longer an editor): its shapes are taken away again.
   */
  private async flushUploads() {
    const item = this.uploads[0];
    if (this.uploadBusy || this.disposed || !item || Date.now() < item.nextAt) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      this.emitUploads();
      return;
    }
    this.uploadBusy = true;
    let failure: string | null = null;
    try {
      await uploadImage(this.roomId, item.blob, item.imageId);
      this.uploads = this.uploads.filter((u) => u !== item);
      this.sendRaw({ type: "image-ready", roomId: this.roomId, imageId: item.imageId });
    } catch (err) {
      if (err instanceof UploadError && !err.retry) {
        this.uploads = this.uploads.filter((u) => u !== item);
        this.dropImage(item.imageId);
        failure = err.message;
      } else {
        item.tries++;
        const backoff = Math.min(UPLOAD_RETRY_MAX_MS, 1_000 * 2 ** item.tries);
        item.nextAt = Date.now() + Math.max(backoff, err instanceof UploadError ? err.waitMs : 0);
      }
    } finally {
      this.uploadBusy = false;
    }
    if (this.disposed) return;
    this.emitUploads(failure);
    this.emitSync();
    if (this.uploads[0] && Date.now() >= this.uploads[0].nextAt) void this.flushUploads();
  }

  /** The network is back: waiting uploads go now. */
  private onOnline = () => {
    for (const item of this.uploads) item.nextAt = 0;
    void this.flushUploads();
  };

  /**
   * A picture the server refused: its shapes leave the board (for everyone)
   * and the undo history, as if never added.
   */
  private dropImage(imageId: string) {
    const uses = (p: Payload) => isImage(p.shape) && (p.shape as RectShape).imageId === imageId;
    const gone = this.tempShapes.filter(uses);
    if (!gone.length) return;
    const ids = new Set(gone.map((p) => p.id));
    this.tempShapes = this.tempShapes.filter((p) => !ids.has(p.id));
    const kept = this.selection.selectedShapes.filter((p) => !ids.has(p.id));
    if (kept.length !== this.selection.selectedShapes.length) {
      this.selection.selectedShapes = kept;
      if (!kept.length) this.selection.active = false;
    }
    const touches = (a: Action) => "payload" in a && !!a.payload && ids.has(a.payload.id);
    const forget = (actions: Action[]): Action[] =>
      actions.flatMap((a): Action[] => {
        if (a.type !== "batch") return touches(a) ? [] : [a];
        const left = a.actions.filter((x) => !touches(x));
        return left.length ? [{ ...a, actions: left }] : [];
      });
    this.history = forget(this.history);
    this.redoStack = forget(this.redoStack);
    for (const id of ids) this.sendShapeMessage("erase", id);
    this.images.delete(imageId);
    this.render();
  }

  /**
   * Uploads still to go (shown as "Adding…"), whether they're waiting for
   * the browser to be back online, and what went wrong with the last one (if anything).
   */
  private emitUploads(error: string | null = null) {
    const pending = this.uploads.length + this.fetching;
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    this.onRoomEvent?.({ type: "images", pending, waiting: pending > 0 && offline, error });
  }

  /** The picture for an image id: loading it the first time it's asked for. */
  private imageEntry(id: string) {
    let entry = this.images.get(id);
    if (!entry) {
      entry = { state: "loading", tries: 0, done: Promise.resolve() };
      this.images.set(id, entry);
      this.fetchEntry(id, entry);
    }
    return entry;
  }

  /**
   * Loads a picture into its entry. Not there yet (404: its upload is still
   * on its way): waiting, and tried again later, or when "image-ready" says.
   */
  private fetchEntry(id: string, entry: ImageEntry) {
    clearTimeout(entry.retry);
    entry.retry = undefined;
    entry.done = fetchImage(this.roomId, id)
      .then(async (blob) => {
        entry.bitmap = await createImageBitmap(blob);
        entry.blob = blob;
        entry.state = "ready";
      })
      .catch((err) => {
        const status = statusOf(err);
        if (status === 404 || status === null || status >= 500) {
          entry.state = "waiting";
          entry.tries++;
          const wait = Math.min(IMAGE_WAIT_MAX_MS, 2_000 * 2 ** (entry.tries - 1));
          if (!this.disposed) entry.retry = window.setTimeout(() => this.fetchEntry(id, entry), wait);
        } else {
          entry.state = "error";
        }
      })
      .finally(() => !this.disposed && this.render());
  }

  /** Waits until the pictures among `shapes` are loaded (or have failed): for exports. */
  private async loadImages(shapes: Payload[]) {
    await Promise.all(
      shapes.filter((s) => isImage(s.shape) && (s.shape as RectShape).imageId).map((s) => this.imageEntry((s.shape as RectShape).imageId!).done)
    );
  }

  /** A picture stretched to its box; until it loads (or if it can't), a quiet placeholder. */
  private drawImageShape(payload: Payload, opts: { fill?: boolean; color?: string }) {
    const shape = payload.shape as RectShape;
    const { x, y, w, h } = normRect(shape);
    const ctx = this.ctx;
    if (opts.fill === false) {
      // The selection halo: the outline only.
      ctx.strokeRect(x, y, w, h);
      return;
    }
    const entry = shape.imageId ? this.imageEntry(shape.imageId) : undefined;
    if (entry?.state === "ready" && entry.bitmap) {
      ctx.drawImage(entry.bitmap, x, y, w, h);
      return;
    }
    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    const size = Math.min(14, h / 4);
    if (w > 80 && size >= 6) {
      ctx.font = `${size}px ${this.fontFamily}`;
      ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const label =
        entry?.state === "loading" ? "Loading image…" : entry?.state === "waiting" ? "Waiting for the image…" : "Image unavailable";
      ctx.fillText(label, x + w / 2, y + h / 2);
    }
    ctx.restore();
  }

  /** Where pasted things go: under the pointer, or the middle of the view. */
  private pasteTarget(): Point {
    if (this.pointer) return this.pointer;
    const s = this.current.scale;
    return { x: (this.canvas.width / 2 - this.current.x) / s, y: (this.canvas.height / 2 - this.current.y) / s };
  }

  /**
   * Adds copies of `shapes`, centred on the paste target and on top of
   * everything, as one undo step. New ids throughout: connectors and groups
   * link up among the copies, and drop links to anything that wasn't copied.
   */
  private pasteShapes(shapes: Payload[]) {
    const ids = new Map(shapes.map((s) => [s.id, `${Math.random() * 11}`]));
    const groups = new Map<string, string>();
    const copies: Payload[] = shapes.map((original) => {
      const copy: Payload = JSON.parse(JSON.stringify(original));
      copy.id = ids.get(original.id)!;
      if (copy.shape.type === "line") {
        const line = copy.shape;
        line.startBind = line.startBind ? ids.get(line.startBind) : undefined;
        line.endBind = line.endBind ? ids.get(line.endBind) : undefined;
        if (!line.startBind) delete line.startBind;
        if (!line.endBind) delete line.endBind;
      }
      if (typeof copy.group === "string") {
        if (!groups.has(copy.group)) groups.set(copy.group, newGroupId());
        copy.group = groups.get(copy.group);
      } else delete copy.group;
      return copy;
    });
    const b = this.contentBounds(copies);
    const to = this.pasteTarget();
    const dx = b ? to.x - (b.minX + b.maxX) / 2 : 0;
    const dy = b ? to.y - (b.minY + b.maxY) / 2 : 0;
    // On top, keeping their order among themselves.
    copies.sort((a, c) => this.zOf(a) - this.zOf(c));
    const top = this.nextZ();
    this.batch(() =>
      copies.forEach((copy, i) => {
        const pos = this.getShapePosition(copy);
        this.updateShapePosition(copy, { x: pos.x + dx, y: pos.y + dy });
        copy.function = "draw"; // after moving it, which marks it a move
        copy.z = top + i;
        copy.timestamp = Date.now();
        this.tempShapes.push(copy);
        this.sendShapeMessage(copy);
        this.addToHistory({ type: "draw", payload: copy });
      })
    );
    this.selectPasted(copies);
  }

  /** Text from elsewhere: a text shape at the paste target. */
  private pasteText(text: string) {
    const to = this.pasteTarget();
    const payload: Payload = {
      function: "draw",
      id: `${Math.random() * 11}`,
      shape: { type: "text", x: to.x, y: to.y, text, fontSize: TEXT_DEFAULT_SIZE / this.current.scale },
      color: this.style.color,
      strokeWidth: this.style.strokeWidth,
      z: this.nextZ(),
      timestamp: Date.now(),
    };
    this.tempShapes.push(payload);
    this.sendShapeMessage(payload);
    this.addToHistory({ type: "draw", payload });
    this.selectPasted([payload]);
  }

  /** Pasted things end up selected, with the Select tool, ready to move. */
  private selectPasted(shapes: Payload[]) {
    if (this.selectedTool !== Tools.Interact) {
      this.setTool(Tools.Interact);
      this.onRoomEvent?.({ type: "tool", tool: Tools.Interact });
    }
    this.selection.selectedShapes = shapes;
    this.selection.selectedShape = shapes[0];
    this.render();
  }

  // --- Groups ---

  /** The shape and everything grouped with it. */
  private withGroup(shape: Payload): Payload[] {
    return shape.group ? this.tempShapes.filter((s) => s.group === shape.group) : [shape];
  }

  /** The shapes plus every member of any group among them. */
  private expandGroups(shapes: Payload[]): Payload[] {
    const groups = new Set(shapes.map((s) => s.group).filter(Boolean));
    if (!groups.size) return shapes;
    const picked = new Set(shapes);
    return this.tempShapes.filter((s) => picked.has(s) || (s.group !== undefined && groups.has(s.group)));
  }

  private setGroup(payload: Payload, group: string | undefined) {
    if (group) payload.group = group;
    else delete payload.group;
    payload.function = "move"; // persists in place
    payload.timestamp = Date.now();
    this.sendShapeMessage(payload);
  }

  /** Ctrl+G: the selection becomes one group (groups inside it merge). */
  public groupSelected(): void {
    if (this.readOnly) return;
    const selected = this.selection.selectedShapes;
    if (selected.length < 2) return;
    const group = newGroupId();
    this.batch(() =>
      selected.forEach((s) => {
        const before = s.group;
        this.setGroup(s, group);
        this.addToHistory({ type: "regroup", payload: s, before, after: group });
      })
    );
    this.render();
  }

  /** Ctrl+Shift+G: the selected shapes stop being grouped. */
  public ungroupSelected(): void {
    if (this.readOnly) return;
    const grouped = this.selection.selectedShapes.filter((s) => s.group);
    if (!grouped.length) return;
    this.batch(() =>
      grouped.forEach((s) => {
        const before = s.group;
        this.setGroup(s, undefined);
        this.addToHistory({ type: "regroup", payload: s, before, after: undefined });
      })
    );
    this.render();
  }

  public clearSelection(): void {
    this.selection.selectedShape = undefined;
    this.selection.selectedShapes = [];
    this.render();
  }

  public deleteSelected(): void {
    if (this.readOnly) return;
    const selected = [...this.selection.selectedShapes];
    if (!selected.length) return;
    this.clearSelection();
    this.batch(() => selected.forEach((shape) => this.eraseShape(shape)));
  }

  public selectAll(): void {
    if (this.readOnly) return;
    if (this.selectedTool !== Tools.Interact) return;
    this.selection.selectedShapes = [...this.tempShapes];
    this.selection.selectedShape = this.tempShapes[0];
    this.render();
  }

  public duplicateSelected(): void {
    if (this.readOnly) return;
    const selected = this.selection.selectedShapes;
    if (!selected.length) return;
    const offset = 20 / this.current.scale;
    const newIds = new Map(selected.map((s) => [s.id, `${Math.random() * 11}`]));
    // Copies of a group are a group of their own.
    const newGroups = new Map<string, string>();
    const copies = this.batch(() => selected.map((original) => {
      const copy: Payload = JSON.parse(JSON.stringify(original));
      copy.id = newIds.get(original.id)!;
      // Copied connectors attach to the copies of their shapes, or to nothing.
      if (copy.shape.type === "line") {
        const line = copy.shape;
        if (line.startBind) line.startBind = newIds.get(line.startBind);
        if (line.endBind) line.endBind = newIds.get(line.endBind);
        if (!line.startBind) delete line.startBind;
        if (!line.endBind) delete line.endBind;
      }
      if (copy.group) {
        if (!newGroups.has(copy.group)) newGroups.set(copy.group, newGroupId());
        copy.group = newGroups.get(copy.group);
      }
      const pos = this.getShapePosition(copy);
      this.updateShapePosition(copy, { x: pos.x + offset, y: pos.y + offset });
      copy.function = "draw";
      copy.timestamp = Date.now();
      copy.z = this.nextZ();
      this.tempShapes.push(copy);
      this.sendShapeMessage(copy);
      this.addToHistory({ type: "draw", payload: copy });
      return copy;
    }));
    this.selection.selectedShapes = copies;
    this.selection.selectedShape = copies[0];
    this.render();
  }

  // broadcast realtime
  private sendShapeMessage(payload: any, id?: string) {
    let message;
    if (typeof payload === "string" && id) {
      message = { function: payload, id, timestamp: Date.now() };
    } else {
      message = payload;
    }
    this.sendShape(message);
    // Whoever moves a shape also saves where its connectors now end.
    if (message?.shape && message.shape.type !== "line" && message.function === "move")
      this.sendConnectorsOf(message.id);
  }

  // --- Connectors ---
  private connectorsOf(id: string): Payload[] {
    return this.tempShapes.filter(
      (p) =>
        p.shape.type === "line" &&
        (p.shape.startBind === id || p.shape.endBind === id)
    );
  }

  private sendConnectorsOf(id: string) {
    const byId = new Map(this.tempShapes.map((p) => [p.id, p]));
    for (const conn of this.connectorsOf(id)) {
      this.resolveConnector(conn.shape as LineShape, byId);
      conn.function = "move";
      conn.timestamp = Date.now();
      this.sendShapeMessage(conn);
    }
  }

  /** Inside a shape that connectors can attach to (rects, ellipses, text). */
  private containsPoint(payload: Payload, p: Point, pad = 0): boolean {
    const s = payload.shape;
    if (s.type === "rect") {
      const pts = polygonOf(s);
      if (pts) {
        if (pointInPolygon(p, pts)) return true;
        return pad > 0 && pts.some((a, i) => distToSegment(p, a, pts[(i + 1) % pts.length]!) <= pad);
      }
      const { x, y, w, h } = normRect(s);
      return p.x >= x - pad && p.x <= x + w + pad && p.y >= y - pad && p.y <= y + h + pad;
    }
    if (s.type === "ellipse") {
      const rx = Math.abs(s.rx) + pad;
      const ry = Math.abs(s.ry) + pad;
      if (rx <= 0 || ry <= 0) return false;
      return ((p.x - s.x) / rx) ** 2 + ((p.y - s.y) / ry) ** 2 <= 1;
    }
    if (s.type === "text") {
      const b = this.getShapeBoundingBox(payload);
      return !!b && p.x >= b.minX - pad && p.x <= b.maxX + pad && p.y >= b.minY - pad && p.y <= b.maxY + pad;
    }
    return false;
  }

  /** The top shape under `p` that a connector end can attach to. */
  private findBindTarget(p: Point, except?: string): Payload | undefined {
    const pad = BIND_REACH / this.current.scale;
    for (let i = this.tempShapes.length - 1; i >= 0; i--) {
      const s = this.tempShapes[i]!;
      if (s.id !== except && !isFrame(s.shape) && this.containsPoint(s, p, pad)) return s;
    }
    return undefined;
  }

  private centerOf(payload: Payload): Point | null {
    const b = this.getShapeBoundingBox(payload);
    return b ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : null;
  }

  /**
   * Where a connector meets `target` when aimed at `toward`: walk out from
   * the centre to the outline (binary search, so every shape kind works,
   * rounded corners included), then leave a small gap.
   */
  private attachPoint(target: Payload, toward: Point): Point | null {
    const c = this.centerOf(target);
    const b = this.getShapeBoundingBox(target);
    if (!c || !b) return null;
    const dx = toward.x - c.x;
    const dy = toward.y - c.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return c;
    const ux = dx / len;
    const uy = dy / len;
    let lo = 0;
    let hi = Math.hypot(b.maxX - b.minX, b.maxY - b.minY) + 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (this.containsPoint(target, { x: c.x + ux * mid, y: c.y + uy * mid })) lo = mid;
      else hi = mid;
    }
    const t = hi + CONNECTOR_GAP + this.styleOf(target).strokeWidth / 2;
    return { x: c.x + ux * t, y: c.y + uy * t };
  }

  /** Moves a connector's attached ends onto its shapes. Missing shapes leave the end where it was. */
  private resolveConnector(line: LineShape, byId: Map<string, Payload>) {
    const a = line.startBind ? byId.get(line.startBind) : undefined;
    const b = line.endBind ? byId.get(line.endBind) : undefined;
    if (!a && !b) return;
    // Two attached ends aim at each other's centre; one aims at the free end.
    const aimStart = (b && this.centerOf(b)) || { x: line.x2, y: line.y2 };
    const aimEnd = (a && this.centerOf(a)) || { x: line.x, y: line.y };
    const p = a && this.attachPoint(a, aimStart);
    const q = b && this.attachPoint(b, aimEnd);
    if (p) {
      line.x = p.x;
      line.y = p.y;
    }
    if (q) {
      line.x2 = q.x;
      line.y2 = q.y;
    }
  }

  private resolveAllConnectors() {
    let byId: Map<string, Payload> | undefined;
    for (const p of this.tempShapes) {
      if (p.shape.type !== "line" || !(p.shape.startBind || p.shape.endBind)) continue;
      byId ??= new Map(this.tempShapes.map((s) => [s.id, s]));
      this.resolveConnector(p.shape, byId);
    }
  }

  /**
   * On mousedown before a drag or resize: remember the selected connectors.
   * Nothing detaches until the pointer actually moves, so a click is just a
   * click.
   */
  private prepareDetach() {
    this.dragStartBox = this.getOverallBoundingBox() ?? undefined;
    this.bindSnapshots.clear();
    for (const p of this.selection.selectedShapes) {
      if (p.shape.type === "line" && (p.shape.startBind || p.shape.endBind))
        this.bindSnapshots.set(p.id, JSON.parse(JSON.stringify(p.shape)));
    }
    this.detachPending = this.bindSnapshots.size > 0;
  }

  /** First movement: detach ends whose shape isn't part of the selection. */
  private detachSelectedLines() {
    if (!this.detachPending) return;
    this.detachPending = false;
    const ids = new Set(this.selection.selectedShapes.map((s) => s.id));
    for (const p of this.selection.selectedShapes) {
      const line = p.shape;
      if (line.type !== "line") continue;
      if (line.startBind && !ids.has(line.startBind)) delete line.startBind;
      if (line.endBind && !ids.has(line.endBind)) delete line.endBind;
    }
  }

  // --- Resize Handling ---
  private resizeShape(
    payload: Payload,
    x: number,
    y: number,
    handle: string,
    startX: number,
    startY: number
  ): void {
    if (!payload || !payload.shape) return;
    const { shape } = payload;
    const dx = x - startX;
    const dy = y - startY;
    if (shape.type === "rect") {
      // this.handleRectResize(shape, dx, dy, handle);
      if (shape.width < 0) {
        shape.x += shape.width;
        shape.width = Math.abs(shape.width);
      }
      if (shape.height < 0) {
        shape.y += shape.height;
        shape.height = Math.abs(shape.height);
      }
    } else if (shape.type === "text") {
      shape.x += dx;
      shape.y += dy;
    }
    payload.timestamp = Date.now();
    payload.function = "move";
    this.render();
  }

  private resizeGroup(x: number, y: number, e: MouseEvent) {
    if (!this.selection.originalBoundingBox) return;

    const dx = x - this.selection.startX;
    const dy = y - this.selection.startY;

    const originalBBox = this.selection.originalBoundingBox;
    const handle = this.selection.resizeHandle;

    let scaleX = 1,
      scaleY = 1,
      translateX = 0,
      translateY = 0;

    const originalWidth = originalBBox.maxX - originalBBox.minX;
    const originalHeight = originalBBox.maxY - originalBBox.minY;

    if (handle.includes("e")) scaleX = (originalWidth + dx) / originalWidth;
    if (handle.includes("w")) {
      scaleX = (originalWidth - dx) / originalWidth;
      translateX = dx;
    }
    if (handle.includes("s")) scaleY = (originalHeight + dy) / originalHeight;
    if (handle.includes("n")) {
      scaleY = (originalHeight - dy) / originalHeight;
      translateY = dy;
    }

    // Text can only scale uniformly (it has one font size), and pictures
    // shouldn't stretch, so a selection with either keeps its proportions;
    // Shift does the same for corners.
    const hasText = this.selection.selectedShapes.some(
      (s) => s.shape?.type === "text" || (!!s.shape && isImage(s.shape))
    );
    if (hasText || (e.shiftKey && handle.length === 2)) {
      let scale =
        handle.length === 2
          ? Math.max(scaleX, scaleY)
          : handle === "e" || handle === "w"
            ? scaleX
            : scaleY;
      scale = Math.max(scale, 0.05); // never flip or collapse
      scaleX = scale;
      scaleY = scale;
      translateX = handle.includes("w") ? originalWidth * (1 - scale) : 0;
      translateY = handle.includes("n") ? originalHeight * (1 - scale) : 0;
    }

    for (const originalShape of this.originalShapes.values()) {
      const shape = this.tempShapes.find((s) => s.id === originalShape.id);
      if (shape && shape.shape) {
        const originalS = originalShape.shape!;
        const s = shape.shape;

        const relativeX =
          (this.getShapePosition(originalShape).x - originalBBox.minX) /
          originalWidth;
        const relativeY =
          (this.getShapePosition(originalShape).y - originalBBox.minY) /
          originalHeight;

        const newX =
          originalBBox.minX +
          translateX +
          (this.getShapePosition(originalShape).x - originalBBox.minX) * scaleX;
        const newY =
          originalBBox.minY +
          translateY +
          (this.getShapePosition(originalShape).y - originalBBox.minY) * scaleY;

        this.updateShapePosition(shape, { x: newX, y: newY });

        switch (s.type) {
          case "rect":
            s.width = (originalS as any).width * scaleX;
            s.height = (originalS as any).height * scaleY;
            break;
          case "ellipse":
            s.rx = (originalS as any).rx * scaleX;
            s.ry = (originalS as any).ry * scaleY;
            break;
          case "line":
            const originalLine = originalS as any;
            const originalStartX =
              (originalLine.x - originalBBox.minX) / originalWidth;
            const originalStartY =
              (originalLine.y - originalBBox.minY) / originalHeight;
            const originalEndX =
              (originalLine.x2 - originalBBox.minX) / originalWidth;
            const originalEndY =
              (originalLine.y2 - originalBBox.minY) / originalHeight;

            s.x =
              originalBBox.minX +
              translateX +
              originalStartX * originalWidth * scaleX;
            s.y =
              originalBBox.minY +
              translateY +
              originalStartY * originalHeight * scaleY;
            s.x2 =
              originalBBox.minX +
              translateX +
              originalEndX * originalWidth * scaleX;
            s.y2 =
              originalBBox.minY +
              translateY +
              originalEndY * originalHeight * scaleY;
            break;
          case "pencil":
            if (s.points && (originalS as any).points) {
              s.points = (originalS as any).points.map((p: any) => ({
                x:
                  originalBBox.minX +
                  translateX +
                  (p.x - originalBBox.minX) * scaleX,
                y:
                  originalBBox.minY +
                  translateY +
                  (p.y - originalBBox.minY) * scaleY,
              }));
            }
            break;
          case "text":
            s.fontSize = Math.max(
              TEXT_MIN_SIZE,
              (originalS as TextProps).fontSize * scaleX
            );
            break;
        }
        shape.timestamp = Date.now();
        shape.function = "move";
        this.sendShapeMessage(shape);
      }
    }
    this.render();
  }

  private resizeLine(x: number, y: number) {
    const selectedShape = this.selection.selectedShapes[0];
    if (
      this.selection.selectedShapes.length !== 1 ||
      !selectedShape ||
      selectedShape.shape?.type !== "line"
    )
      return;

    const shape = selectedShape;
    const line = shape.shape as any;

    // Dropping an end on a shape attaches it there.
    const target = this.findBindTarget({ x, y });
    if (this.selection.resizeHandle === "start") {
      line.x = x;
      line.y = y;
      if (target && target.id !== line.endBind) line.startBind = target.id;
      else delete line.startBind;
    } else if (this.selection.resizeHandle === "end") {
      line.x2 = x;
      line.y2 = y;
      if (target && target.id !== line.startBind) line.endBind = target.id;
      else delete line.endBind;
    }
    this.bindHints = [line.startBind, line.endBind].filter((b): b is string => !!b);
    this.resolveConnector(line, new Map(this.tempShapes.map((s) => [s.id, s])));

    shape.timestamp = Date.now();
    shape.function = "move";
    this.sendShapeMessage(shape);
    this.render();
  }

  // private handleRectResize(shape: any, dx: number, dy: number, handle: string) {
  //   switch (handle) {
  //     case "nw":
  //       shape.x += dx;
  //       shape.y += dy;
  //       shape.width -= dx;
  //       shape.height -= dy;
  //       break;
  //     case "ne":
  //       shape.y += dy;
  //       shape.width += dx;
  //       shape.height -= dy;
  //       break;
  //     case "sw":
  //       shape.x += dx;
  //       shape.width -= dx;
  //       shape.height += dy;
  //       break;
  //     case "se":
  //       shape.width += dx;
  //       shape.height += dy;
  //       break;
  //     case "n":
  //       shape.y += dy;
  //       shape.height -= dy;
  //       break;
  //     case "s":
  //       shape.height += dy;
  //       break;
  //     case "w":
  //       shape.x += dx;
  //       shape.width -= dx;
  //       break;
  //     case "e":
  //       shape.width += dx;
  //       break;
  //   }
  // }

  // cursor style
  private getCursorForHandle(handle: string): string {
    switch (handle) {
      case "nw":
      case "se":
        return "nwse-resize";
      case "ne":
      case "sw":
        return "nesw-resize";
      case "n":
      case "s":
        return "ns-resize";
      case "e":
      case "w":
        return "ew-resize";
      default:
        return "move";
    }
  }

  // --- Mouse Events ---
  private getMousePos(e: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Convert screen coordinates to world coordinates
    return {
      x: (x - this.current.x) / this.current.scale,
      y: (y - this.current.y) / this.current.scale,
    };
  }

  private calculateShapeOffset(
    payload: Payload,
    pos: { x: number; y: number }
  ): { x: number; y: number } {
    if (!payload || !payload.shape) return { x: 0, y: 0 };

    const { shape } = payload;
    let offsetX = 0;
    let offsetY = 0;

    switch (shape.type) {
      case "ellipse":
        offsetX = pos.x - shape.x;
        offsetY = pos.y - shape.y;
        break;
      case "rect":
      case "line":
      case "text":
        offsetX = pos.x - shape.x;
        offsetY = pos.y - shape.y;
        break;
      case "pencil":
        if (shape.points && shape.points.length > 0) {
          offsetX = pos.x - shape.points[0]!.x;
          offsetY = pos.y - shape.points[0]!.y;
        }
        break;
    }

    return { x: offsetX, y: offsetY };
  }

  private onMouseDown = (e: MouseEvent) => {
    // A comment pin opens its thread, whatever the tool (and for viewers too).
    if (!this.presenting && e.button === 0) {
      const pinned = this.pinAt(e);
      if (pinned) {
        if (this.editor) this.commitTextEditor();
        this.onRoomEvent?.({ type: "comment-open", shapeId: pinned });
        return;
      }
    }
    // View-only: look around, point and comment, nothing else.
    if (
      this.readOnly &&
      this.selectedTool !== Tools.Hand &&
      this.selectedTool !== Tools.Laser &&
      this.selectedTool !== Tools.Comment
    )
      return;
    const pos = this.getMousePos(e);
    if (this.presenting && this.selectedTool !== Tools.Laser) return;

    // A click anywhere while typing just finishes the text.
    if (this.editor) {
      this.commitTextEditor();
      return;
    }

    switch (this.selectedTool) {
      case Tools.Laser:
        this.laserActive = true;
        this.laserPoint(pos, true);
        break;

      case Tools.Hand:
        this.stopFollowing();
        this.canvasDrag = {
          active: true,
          startX: e.clientX,
          startY: e.clientY,
        };
        this.canvas.style.cursor = "grabbing";
        this.startInteracting();
        break;

      case Tools.Eraser:
        this.eraserState.active = true;
        this.eraserState.shapesToErase.clear();
        this.eraseAlong(pos, pos);
        this.startInteracting();
        this.render();
        break;

      case Tools.Sticky:
        this.placeSticky(this.snapPoint(pos, e));
        break;

      case Tools.Comment: {
        // Keep focus where it is: the comment box takes it next.
        e.preventDefault();
        const target = this.commentTargetAt(pos);
        this.onRoomEvent?.({ type: "comment-new", shapeId: target?.id ?? null });
        break;
      }

      case Tools.Text: {
        // Clicking existing text edits it; anywhere else starts new text.
        // Inside a shape, label it.
        const hit = this.findTextAt(pos);
        const container = hit ? undefined : this.findLabelTarget(pos);
        if (hit?.shape.type === "text") {
          this.openTextEditor(hit.shape.x, hit.shape.y, hit);
        } else if (container) this.openLabelEditor(container);
        else this.openTextEditorAt(pos);
        break;
      }

      case Tools.Interact:
        // Check if shift key is pressed for multi-select
        const isShiftPressed = e.shiftKey;
        let selectedShape = this.findShapeAtPosition(pos);
        // Anywhere inside the selection box grabs the selection, so an
        // outlined shape doesn't have to be caught by its thin edge.
        if (
          !isShiftPressed &&
          !this.selection.selectedShapes.some((s) => s.id === selectedShape?.id) &&
          this.isInsideSelectionBox(pos)
        ) {
          selectedShape = this.selection.selectedShape ?? this.selection.selectedShapes[0];
        }
        this.startInteracting();

        const lineHandle = this.getLineResizeHandle(pos);
        if (lineHandle) {
          // Active too: a selection made without a click (pasted,
          // select-all) isn't yet, and resizing needs it.
          this.selection.active = true;
          this.selection.isResizing = true;
          this.selection.resizeHandle = lineHandle;
          this.selection.startX = pos.x;
          this.selection.startY = pos.y;
          this.originalShapes.clear();
          this.selection.selectedShapes.forEach((shape) => {
            this.originalShapes.set(
              shape.id,
              JSON.parse(JSON.stringify(shape))
            );
          });
          this.canvas.style.cursor = "crosshair";
          return;
        }

        const handle = this.getBoundingBoxResizeHandle(pos);
        if (handle) {
          this.selection.active = true; // as above
          this.selection.isResizing = true;
          this.selection.resizeHandle = handle;
          this.selection.startX = pos.x;
          this.selection.startY = pos.y;
          this.selection.originalBoundingBox = this.getOverallBoundingBox()!;
          this.originalShapes.clear();
          this.selection.selectedShapes.forEach((shape) => {
            this.originalShapes.set(
              shape.id,
              JSON.parse(JSON.stringify(shape))
            );
          });
          this.prepareDetach();
          this.canvas.style.cursor = this.getCursorForHandle(handle);
          return;
        }

        let dragOffsetX = 0;
        let dragOffsetY = 0;

        // Check if clicking on any of the already selected shapes
        const clickedOnSelectedShape =
          selectedShape &&
          (selectedShape === this.selection.selectedShape ||
            this.selection.selectedShapes.some(
              (s) => s.id === selectedShape.id
            ));

        if (selectedShape && clickedOnSelectedShape) {
          // Calculate drag offsets based on shape type
          if (selectedShape.shape.type === "ellipse") {
            dragOffsetX = pos.x - selectedShape.shape.x;
            dragOffsetY = pos.y - selectedShape.shape.y;
          } else if (
            selectedShape.shape.type === "rect" ||
            selectedShape.shape.type === "line" ||
            selectedShape.shape.type === "text"
          ) {
            dragOffsetX = pos.x - selectedShape.shape.x;
            dragOffsetY = pos.y - selectedShape.shape.y;
          } else if (
            selectedShape.shape.type === "pencil" &&
            selectedShape.shape.points &&
            selectedShape.shape.points.length > 0
          ) {
            // For pencil, use the first point as reference
            dragOffsetX = pos.x - selectedShape.shape.points[0]!.x;
            dragOffsetY = pos.y - selectedShape.shape.points[0]!.y;
          }

          // A dragged frame carries what's inside it.
          this.carryFrameContents();
          // Store original positions before dragging
          this.originalPositions.clear();
          this.selection.selectedShapes.forEach((shape) => {
            this.originalPositions.set(shape.id, this.getShapePosition(shape));
          });

          // Keep existing selection and just update drag state. Mark it
          // active too: a selection made without a click (a new shape handed
          // over to Select, select-all, finished text) isn't yet.
          this.prepareDetach();
          this.selection.active = true;
          this.selection.isDragging = true;
          this.selection.dragOffsetX = dragOffsetX;
          this.selection.dragOffsetY = dragOffsetY;
          this.selection.startX = pos.x;
          this.selection.startY = pos.y;

          // Store individual offsets for each selected shape
          this.selection.shapeOffsets.clear();
          this.selection.selectedShapes.forEach((shape) => {
            const offset = this.calculateShapeOffset(shape, pos);
            this.selection.shapeOffsets.set(shape.id, offset);
          });

          this.canvas.style.cursor = "move";
        } else {
          // Start a new selection
          if (!isShiftPressed) {
            // Clear previous selection if shift is not pressed
            this.selection.selectedShapes = [];
          }

          if (selectedShape) {
            // Single shape selection
            if (selectedShape.shape.type === "ellipse") {
              dragOffsetX = pos.x - selectedShape.shape.x;
              dragOffsetY = pos.y - selectedShape.shape.y;
            } else if (
              selectedShape.shape.type === "rect" ||
              selectedShape.shape.type === "line" ||
              selectedShape.shape.type === "text"
            ) {
              dragOffsetX = pos.x - selectedShape.shape.x;
              dragOffsetY = pos.y - selectedShape.shape.y;
            } else if (
              selectedShape.shape.type === "pencil" &&
              selectedShape.shape.points &&
              selectedShape.shape.points.length > 0
            ) {
              dragOffsetX = pos.x - selectedShape.shape.points[0]!.x;
              dragOffsetY = pos.y - selectedShape.shape.points[0]!.y;
            }

            // Add to selection if shift is pressed, otherwise make it the only selection
            // A group comes along whole.
            const members = this.withGroup(selectedShape);
            if (isShiftPressed) {
              // Toggle selection with shift
              const existingIndex = this.selection.selectedShapes.findIndex(
                (s) => s.id === selectedShape.id
              );
              if (existingIndex >= 0) {
                const out = new Set(members);
                this.selection.selectedShapes = this.selection.selectedShapes.filter((s) => !out.has(s));
              } else {
                this.selection.selectedShapes.push(...members);
              }
            } else {
              this.selection.selectedShapes = members;
            }

            // A dragged frame carries what's inside it.
          this.carryFrameContents();
          // Store original positions before dragging
            this.originalPositions.clear();
            this.selection.selectedShapes.forEach((shape) => {
              this.originalPositions.set(
                shape.id,
                this.getShapePosition(shape)
              );
            });

            this.selection.selectedShape = selectedShape;
            this.prepareDetach();
            this.selection.isDragging = true;

            // Store individual offsets for each selected shape
            this.selection.shapeOffsets.clear();
            this.selection.selectedShapes.forEach((shape) => {
              const offset = this.calculateShapeOffset(shape, pos);
              this.selection.shapeOffsets.set(shape.id, offset);
            });

            this.canvas.style.cursor = "move";
          } else {
            // Start a box selection
            this.selection.isMultiSelect = true;
            this.selection.selectedShape = undefined;
            this.canvas.style.cursor = "crosshair";
          }

          this.selection.active = true;
          this.selection.startX = pos.x;
          this.selection.startY = pos.y;
          this.selection.dragOffsetX = dragOffsetX;
          this.selection.dragOffsetY = dragOffsetY;
          this.selection.isResizing = false;
          this.selection.resizeHandle = "";
        }
        break;

      default: {
        // Start drawing
        const start = this.isFreehand() ? pos : this.snapPoint(pos, e);
        this.drawing = {
          active: true,
          startX: start.x,
          startY: start.y,
          lastX: start.x,
          lastY: start.y,
        };
        if (this.isFreehand()) {
          this.pencilPoints = [{ x: pos.x, y: pos.y }];
        }
        this.startInteracting();
        break;
      }
    }

    this.animate();
  };

  private onMouseMove = (e: MouseEvent) => {
    // Store mouse position globally for selection box drawing
    window.mouseX = e.clientX;
    window.mouseY = e.clientY;

    const pos = this.getMousePos(e);
    this.pointer = pos;
    this.queueCursor(pos);
    // Over a comment pin (not mid-drag): a pointer, from a CSS rule that
    // outranks the tool cursors set inline (globals.css, canvas[data-pin]).
    const onPin = e.buttons === 0 && !this.presenting && !!this.pinAt(e);
    if (onPin !== (this.canvas.dataset.pin === "1")) this.canvas.dataset.pin = onPin ? "1" : "";
    if (this.laserActive) {
      this.laserPoint(pos);
      return;
    }

    if (this.selectedTool === Tools.Hand && this.canvasDrag.active) {
      this.canvas.style.cursor = "grabbing";
      // Calculate the difference in screen coordinates
      const dx = e.clientX - this.canvasDrag.startX;
      const dy = e.clientY - this.canvasDrag.startY;

      // Update the canvas position
      this.target.x += dx;
      this.target.y += dy;

      // Update the start position for the next move
      this.canvasDrag.startX = e.clientX;
      this.canvasDrag.startY = e.clientY;

      this.animate();
    } else if (this.selectedTool === Tools.Interact && this.selection.active) {
      if (this.selection.isMultiSelect) {
        // We're doing a box selection, just need to update the render
        this.render();
      } else if (this.selection.isResizing) {
        if (
          this.selection.resizeHandle === "start" ||
          this.selection.resizeHandle === "end"
        ) {
          const p = this.snapPoint(pos, e);
          this.resizeLine(p.x, p.y);
        } else {
          this.detachSelectedLines();
          const p = this.snapPoint(pos, e);
          this.resizeGroup(p.x, p.y, e);
        }
      } else if (this.selection.isDragging) {
        this.detachSelectedLines();
        // Everything below moves relative to pos: shifting it snaps the lot.
        const snap = this.dragSnap(pos, e);
        pos.x += snap.x;
        pos.y += snap.y;
        // Move primary selected shape
        if (this.selection.selectedShape) {
          const offset = this.selection.shapeOffsets.get(
            this.selection.selectedShape.id
          ) || { x: this.selection.dragOffsetX, y: this.selection.dragOffsetY };
          this.moveShape(
            this.selection.selectedShape,
            pos.x - offset.x,
            pos.y - offset.y
          );
        }

        // Move all other shapes in the selection group with their individual offsets
        this.selection.selectedShapes.forEach((shape) => {
          if (shape !== this.selection.selectedShape) {
            const offset = this.selection.shapeOffsets.get(shape.id) || {
              x: this.selection.dragOffsetX,
              y: this.selection.dragOffsetY,
            };
            this.moveShape(shape, pos.x - offset.x, pos.y - offset.y);
          }
        });
      } else if (this.selection.selectedShape) {
        const handle = this.getBoundingBoxResizeHandle(pos);
        if (handle) {
          this.canvas.style.cursor = this.getCursorForHandle(handle);
        } else {
          this.canvas.style.cursor = "move";
        }
      }
    } else if (this.eraserState.active) {
      if (this.eraseAlong(this.eraserState.last ?? pos, pos)) this.render();
    } else if (this.drawing.active) {
      const end = this.isFreehand() ? pos : this.snapPoint(pos, e);
      this.drawing.lastX = end.x;
      this.drawing.lastY = end.y;
      if (this.isFreehand()) {
        // Skip points closer than ~2 screen px: they're hand jitter, and
        // they'd only make the stroke bigger to store and send.
        const last = this.pencilPoints[this.pencilPoints.length - 1];
        const min = FREEHAND_MIN_STEP / this.current.scale;
        if (!last || Math.hypot(pos.x - last.x, pos.y - last.y) >= min)
          this.pencilPoints.push({ x: pos.x, y: pos.y });
      }
      this.render();
    }
  };

  private onMouseUp = (e: MouseEvent) => {
    const pos = this.getMousePos(e);
    if (this.laserActive) {
      this.laserActive = false;
      this.flushLaser();
      return;
    }

    switch (this.selectedTool) {
      case Tools.Hand:
        this.canvasDrag.active = false;
        this.canvas.style.cursor = "grab";
        this.onStopInteracting();
        break;

      case Tools.Eraser:
        if (this.eraserState.active) {
          // Erase all shapes that were marked for deletion: one undo step.
          this.batch(() =>
            this.eraserState.shapesToErase.forEach((shapeId) => {
              const shape = this.tempShapes.find((s) => s.id === shapeId);
              if (shape) {
                this.eraseShape(shape);
              }
            })
          );
          this.eraserState.active = false;
          this.eraserState.shapesToErase.clear();
          this.onStopInteracting();
          this.render();
        }
        break;

      case Tools.Text:
        // Do nothing on mouse up for text tool
        // text finalization in onMouseDown at next click
        break;

      case Tools.Interact:
        if (this.selection.isMultiSelect) {
          // Finalize box selection
          const startX = Math.min(this.selection.startX, pos.x);
          const startY = Math.min(this.selection.startY, pos.y);
          const endX = Math.max(this.selection.startX, pos.x);
          const endY = Math.max(this.selection.startY, pos.y);

          // Find all shapes within the selection box
          const selectedShapes = this.tempShapes.filter((shape) => {
            return this.isShapeInSelectionBox(
              shape,
              startX,
              startY,
              endX,
              endY
            );
          });

          if (selectedShapes.length > 0) {
            this.selection.selectedShapes = this.expandGroups(selectedShapes);
            this.selection.selectedShape = selectedShapes[0];
          }

          this.onStopInteracting();
          this.selection.isMultiSelect = false;
        } else if (this.selection.isResizing) {
          this.onStopInteracting();
          // Snapshot the whole shape: a resize changes size, not just position.
          this.batch(() => this.selection.selectedShapes.forEach((shape) => {
            const original = this.originalShapes.get(shape.id);
            if (!original) return;
            const after = JSON.stringify(shape.shape);
            if (after === JSON.stringify(original.shape)) return;
            this.addToHistory({
              type: "update",
              payload: shape,
              before: original.shape,
              after: JSON.parse(after),
            });
          }));
          this.originalShapes.clear();
        } else if (this.selection.isDragging) {
          this.onStopInteracting();
          // History for all selected shapes: one undo step.
          this.batch(() => this.selection.selectedShapes.forEach((shape) => {
            const oldPos = this.originalPositions.get(shape.id) || {
              x: 0,
              y: 0,
            };
            const newPos = this.getShapePosition(shape);
            // A connector that came loose: snapshot it so undo re-attaches.
            const before = this.bindSnapshots.get(shape.id);
            if (before && JSON.stringify(before) !== JSON.stringify(shape.shape)) {
              this.addToHistory({
                type: "update",
                payload: shape,
                before,
                after: JSON.parse(JSON.stringify(shape.shape)),
              });
              return;
            }
            // A click without movement (e.g. the first half of a double-click)
            // is not a move.
            if (oldPos.x === newPos.x && oldPos.y === newPos.y) return;
            this.addToHistory({
              type: "move",
              payload: shape,
              oldPosition: oldPos,
              newPosition: newPos,
            });
          }));
          this.originalPositions.clear();
        }
        if (this.carried.length) {
          // Carried shapes moved with their frame; the selection is the frame again.
          const carried = new Set(this.carried);
          this.selection.selectedShapes = this.selection.selectedShapes.filter((s) => !carried.has(s));
          this.carried = [];
        }

        this.selection.isDragging = false;
        this.selection.isResizing = false;
        this.bindSnapshots.clear();
        this.detachPending = false;
        this.guides = [];
        this.dragStartBox = undefined;
        this.bindHints = [];
        this.originalPositions.clear();
        this.selection.originalBoundingBox = undefined;
        // Repaint so the drag box disappears and the selection handles show.
        this.render();
        break;

      default:
        if (this.drawing.active) {
          this.drawing.active = false;
          this.onStopInteracting();

          // create shape and add to tempShapes
          const shape = this.createShape();
          if (shape && !this.isTap(shape)) {
            const id = `${Math.random() * 11}`;
            const payload: Payload = {
              function: "draw",
              shape: shape,
              id,
              ...this.styleFor(shape),
              z: this.nextZ(),
              timestamp: Date.now(),
            };
            if (isFrame(shape)) payload.fill = "none"; // its look is its own

            this.addToHistory({
              type: "draw",
              payload,
            });

            this.sendShape(payload);
            this.tempShapes.push(payload);
            this.finishedShape(payload);
          }
        }
        break;
    }
  };

  // --- Live cursors (sent throttled; relayed by the server, never stored) ---
  /** Sends now or never: cursors, lasers, views. Shape writes go through sendShape. */
  private sendRaw(message: object) {
    this.conn.send(message);
  }

  // --- Saving: the outbox ---

  /**
   * Queues a shape write and sends it if the link is up. It stays queued
   * until the server echoes it back, so nothing is lost to a dropped link:
   * it goes again on the next rejoin.
   */
  private sendShape(message: { id?: string; function?: string }) {
    const id = String(message.id ?? "");
    const fn = String(message.function ?? "");
    // Only the latest position of a shape matters: an older queued move is replaced.
    if (fn === "move") this.outbox = this.outbox.filter((o) => !(o.fn === "move" && o.id === id));
    this.outbox.push({ id, fn, text: JSON.stringify(message), sentAt: 0 });
    this.flushOutbox();
  }

  /** Sends what's unsent, and re-sends what's gone unconfirmed too long. */
  private flushOutbox(force = false) {
    const now = Date.now();
    for (const item of this.outbox) {
      if (!force && item.sentAt && now - item.sentAt < RESEND_AFTER_MS) continue;
      if (!this.conn.send({ type: "chat", roomId: this.roomId, message: item.text })) break;
      item.sentAt = now;
    }
    this.emitSync();
  }

  /** The server echoed a write: if it was ours, it's saved. */
  private confirm(text: unknown) {
    const i = this.outbox.findIndex((o) => o.text === text);
    if (i === -1) return;
    this.outbox.splice(i, 1);
    this.emitSync();
  }

  /** Tells the UI how saving is going (only when that changes). */
  private emitSync() {
    const now = Date.now();
    const stale = this.outbox.some((o) => !o.sentAt || now - o.sentAt >= RESEND_AFTER_MS);
    const pending = this.unsaved;
    const key = `${pending}:${stale}:${this.resyncing}`;
    if (key === this.lastSyncKey) return;
    this.lastSyncKey = key;
    this.onRoomEvent?.({ type: "sync", pending, stale, resyncing: this.resyncing });
  }

  /**
   * Writes not yet confirmed, and pictures not yet stored: the page warns
   * before closing while there are any.
   */
  public get unsaved(): number {
    return this.outbox.length + this.uploads.length;
  }
  /** Whether a write of this shape is still waiting to be saved. */
  public unsavedShape(id: string): boolean {
    return this.outbox.some((o) => o.id === id);
  }


  /**
   * Back in the room after a drop: send what's waiting, then reload the
   * board, which may have changed while we were away.
   */
  private async rejoined() {
    // Our old connection is gone for everyone; so are theirs, to us.
    this.peers.clear();
    this.cursors.clear();
    this.following = null;
    this.emitPresence();
    // A presentation: ours ended with the old connection, so start it
    // again; one we followed is resent with the presence, if it's still on.
    if (this.presenting && !this.watching) {
      this.sendRaw({ type: "present", roomId: this.roomId, frameId: this.presenting });
    } else {
      this.onPresenter(null);
    }
    this.sendRaw({ type: "presence-request", roomId: this.roomId });
    this.lastViewportKey = "";
    this.queueViewport();

    this.resyncing = true;
    this.flushOutbox(true);
    this.onOnline();
    const start = Date.now();
    while (this.outbox.length && Date.now() - start < REJOIN_SETTLE_MS) {
      await new Promise((r) => setTimeout(r, 100));
    }
    try {
      this.reconcile(this.processShapes(await loadShapes(this.roomId)));
    } catch {
      // Couldn't load: keep what's on screen; the next rejoin tries again.
    }
    this.resyncing = false;
    this.emitSync();
  }

  /**
   * Makes the board match the server's, except shapes with writes still
   * waiting, which keep their local state. Shapes are updated in place, as
   * the selection holds references to them.
   */
  private reconcile(server: Payload[]) {
    const waiting = new Set(this.outbox.map((o) => o.id));
    const local = new Map(this.tempShapes.map((s) => [s.id, s]));
    const next: Payload[] = [];
    for (const s of server) {
      const mine = local.get(s.id);
      if (mine && !waiting.has(s.id)) Object.assign(mine, s);
      if (mine) next.push(mine);
      else if (!waiting.has(s.id)) next.push(s);
    }
    const onServer = new Set(server.map((s) => s.id));
    for (const s of this.tempShapes) if (!onServer.has(s.id) && waiting.has(s.id)) next.push(s);
    this.tempShapes = next;
    const kept = new Set(next);
    const sel = this.selection.selectedShapes.filter((s) => kept.has(s));
    if (sel.length !== this.selection.selectedShapes.length) {
      this.selection.selectedShapes = sel;
      this.selection.selectedShape = sel[0];
    }
    this.render(); // also reports the selection count
  }

  private queueCursor(pos: { x: number; y: number }) {
    this.pendingCursor = pos;
    const wait =
      CURSOR_SEND_INTERVAL_MS - (performance.now() - this.lastCursorSent);
    if (wait <= 0) this.flushCursor();
    else if (this.cursorTimer === undefined) {
      // Trailing send so the final resting position always arrives.
      this.cursorTimer = window.setTimeout(() => this.flushCursor(), wait);
    }
  }

  private flushCursor() {
    if (this.cursorTimer !== undefined) {
      clearTimeout(this.cursorTimer);
      this.cursorTimer = undefined;
    }
    const pos = this.pendingCursor;
    if (!pos) return;
    this.pendingCursor = undefined;
    this.lastCursorSent = performance.now();
    this.sendRaw({ type: "cursor", roomId: this.roomId, x: pos.x, y: pos.y });
  }

  private onMouseLeave = () => {
    this.pointer = null;
    if (this.laserActive) {
      this.laserActive = false;
      this.flushLaser();
    }
    if (this.cursorTimer !== undefined) clearTimeout(this.cursorTimer);
    this.cursorTimer = undefined;
    this.pendingCursor = undefined;
    this.sendRaw({ type: "cursor-leave", roomId: this.roomId });
  };

  /** Outlines the shapes a connector end is about to attach to. */
  private drawBindHints() {
    const active =
      this.drawing.active ||
      (this.selection.isResizing &&
        (this.selection.resizeHandle === "start" || this.selection.resizeHandle === "end"));
    if (!active || !this.bindHints.length) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = selectionColor(0.9);
    ctx.lineWidth = 2 / this.current.scale;
    ctx.setLineDash([]);
    for (const id of this.bindHints) {
      const p = this.tempShapes.find((s) => s.id === id);
      if (!p) continue;
      if (p.shape.type === "text") {
        const b = this.getShapeBoundingBox(p)!;
        const m = 4 / this.current.scale;
        ctx.strokeRect(b.minX - m, b.minY - m, b.maxX - b.minX + 2 * m, b.maxY - b.minY + 2 * m);
      } else {
        this.traceShape(p.shape);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // --- Laser pointer ---
  private laserPoint(pos: { x: number; y: number }, start = false) {
    this.addLaserPoint("self", { x: pos.x, y: pos.y, t: performance.now(), start });
    this.laserOutbox.push(start ? { x: pos.x, y: pos.y, start: true } : { x: pos.x, y: pos.y });
    const wait = LASER_SEND_INTERVAL_MS - (performance.now() - this.lastLaserSent);
    if (wait <= 0) this.flushLaser();
    else if (this.laserTimer === undefined)
      this.laserTimer = window.setTimeout(() => this.flushLaser(), wait);
  }

  private flushLaser() {
    if (this.laserTimer !== undefined) clearTimeout(this.laserTimer);
    this.laserTimer = undefined;
    if (!this.laserOutbox.length) return;
    this.lastLaserSent = performance.now();
    this.sendRaw({ type: "laser", roomId: this.roomId, points: this.laserOutbox });
    this.laserOutbox = [];
  }

  private addLaserPoint(key: string, point: LaserPoint) {
    let trail = this.lasers.get(key);
    if (!trail) this.lasers.set(key, (trail = []));
    trail.push(point);
    this.scheduleLaserFrame();
  }

  /** Keeps rendering while any trail is still fading. */
  private scheduleLaserFrame() {
    if (this.laserFrame !== undefined || !this.lasers.size) return;
    this.laserFrame = requestAnimationFrame(() => {
      this.laserFrame = undefined;
      this.render();
    });
  }

  /** Trails in world space: a soft glow under a bright core, both fading with age. */
  private drawLasers() {
    const now = performance.now();
    const ctx = this.ctx;
    const scale = this.current.scale;
    for (const [key, trail] of this.lasers) {
      const live = trail.filter((p) => now - p.t < LASER_FADE_MS);
      if (!live.length) {
        this.lasers.delete(key);
        continue;
      }
      this.lasers.set(key, live);
      ctx.save();
      // Flat ends: round caps on see-through segments overlap at every joint
      // and show as beads along the trail.
      ctx.lineCap = "butt";
      for (const [width, alpha, rgb] of [
        [10, 0.25, LASER_RGB],
        [3, 1, "255, 214, 214"],
      ] as const) {
        for (let i = 1; i < live.length; i++) {
          const a = live[i - 1]!;
          const b = live[i]!;
          if (b.start) continue;
          const life = 1 - (now - b.t) / LASER_FADE_MS;
          ctx.strokeStyle = `rgba(${rgb}, ${alpha * life})`;
          ctx.lineWidth = (width * (0.4 + 0.6 * life)) / scale;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      // A dot at the tip while the pointer is held still.
      const tip = live[live.length - 1]!;
      const tipLife = 1 - (now - tip.t) / LASER_FADE_MS;
      ctx.fillStyle = `rgba(${LASER_RGB}, ${0.9 * tipLife})`;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 4 / scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    this.scheduleLaserFrame();
  }

  /** Pointer + name tag for each collaborator, drawn in screen space. */
  private drawRemoteCursors() {
    if (!this.cursors.size) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.lineJoin = "round";
    ctx.font = "600 12px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    for (const c of this.cursors.values()) {
      const x = c.x * this.current.scale + this.current.x;
      const y = c.y * this.current.scale + this.current.y;
      if (x < -50 || y < -50 || x > this.canvas.width + 50 || y > this.canvas.height + 50)
        continue;

      // Arrow pointer, tip at (x, y)
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + 17);
      ctx.lineTo(x + 4.5, y + 12.5);
      ctx.lineTo(x + 8, y + 19.5);
      ctx.lineTo(x + 10.5, y + 18.5);
      ctx.lineTo(x + 7, y + 11.5);
      ctx.lineTo(x + 12.5, y + 11.5);
      ctx.closePath();
      ctx.fillStyle = c.color;
      ctx.fill();
      ctx.strokeStyle = "#1B1A1F";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Name tag
      const label = c.username;
      const w = ctx.measureText(label).width + 12;
      const lx = x + 12;
      const ly = y + 18;
      ctx.beginPath();
      ctx.roundRect(lx, ly, w, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#1B1A1F";
      ctx.fillText(label, lx + 6, ly + 10.5);
    }
    ctx.restore();
  }

  // --- Event Handlers ---
  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.presenting) return; // the frame fills the screen
    this.stopFollowing();
    const pos = this.getMousePos(e);
    if (e.ctrlKey) {
      const delta = e.deltaY > 0 ? 0.95 : 1.05;
      const newScale = this.target.scale * delta;
      this.target.scale = Math.min(Math.max(newScale, MIN_SCALE), MAX_SCALE);
      const mouseX = e.clientX - this.canvas.getBoundingClientRect().left;
      const mouseY = e.clientY - this.canvas.getBoundingClientRect().top;
      const prevWorldX = (mouseX - this.current.x) / this.current.scale;
      const prevWorldY = (mouseY - this.current.y) / this.current.scale;
      const newWorldX = (mouseX - this.target.x) / this.target.scale;
      const newWorldY = (mouseY - this.target.y) / this.target.scale;
      this.target.x += (newWorldX - prevWorldX) * this.target.scale;
      this.target.y += (newWorldY - prevWorldY) * this.target.scale;
    } else {
      this.target.y += -e.deltaY;
      this.target.x += -e.deltaX;
      this.target.scale = this.current.scale;
    }
    this.animate();
  };

  private animate = () => {
    const lerp = (a: number, b: number) => a + (b - a) * 0.25;
    this.current.scale = lerp(this.current.scale, this.target.scale);
    this.current.x = lerp(this.current.x, this.target.x);
    this.current.y = lerp(this.current.y, this.target.y);
    this.render();
    const dx = Math.abs(this.current.x - this.target.x);
    const dy = Math.abs(this.current.y - this.target.y);
    const ds = Math.abs(this.current.scale - this.target.scale);
    if (
      dx > 0.1 ||
      dy > 0.1 ||
      ds > 0.001 ||
      this.drawing.active ||
      this.canvasDrag.active
    ) {
      this.frame = requestAnimationFrame(this.animate);
    }
  };

  private eraseShape(tempShape: Payload) {
    const index = this.tempShapes.indexOf(tempShape);
    if (index !== -1) {
      this.addToHistory({
        type: "erase",
        payload: tempShape,
      });
      this.tempShapes.splice(index, 1);
      const eraseMessage = {
        function: "erase",
        id: tempShape.id,
        timestamp: Date.now(),
      };
      this.sendShape(eraseMessage);
      this.render();
    }
  }

  private isShapeInSelectionBox(
    payload: Payload,
    startX: number,
    startY: number,
    endX: number,
    endY: number
  ): boolean {
    if (!payload || !payload.shape) return false;
    const { shape } = payload;
    switch (shape.type) {
      case "rect": {
        const r = normRect(shape);
        return (
          r.x >= startX && r.x + r.w <= endX && r.y >= startY && r.y + r.h <= endY
        );
      }
      case "ellipse":
        return (
          shape.x - shape.rx >= startX &&
          shape.x + shape.rx <= endX &&
          shape.y - shape.ry >= startY &&
          shape.y + shape.ry <= endY
        );
      case "line":
        return (
          shape.x >= startX &&
          shape.x <= endX &&
          shape.y >= startY &&
          shape.y <= endY &&
          shape.x2 >= startX &&
          shape.x2 <= endX &&
          shape.y2 >= startY &&
          shape.y2 <= endY
        );
      case "pencil":
        if (!shape.points || shape.points.length === 0) return false;
        for (const point of shape.points) {
          if (
            point.x < startX ||
            point.x > endX ||
            point.y < startY ||
            point.y > endY
          ) {
            return false;
          }
        }
        return true;
      case "text": {
        const b = this.getShapeBoundingBox(payload)!;
        return (
          b.minX >= startX && b.maxX <= endX && b.minY >= startY && b.maxY <= endY
        );
      }
      default:
        return false;
    }
  }

  private createShape(): Shapes | null {
    const { startX, startY, lastX, lastY } = this.drawing;
    switch (this.selectedTool) {
      case Tools.Rect:
      case Tools.RoundRect:
      case Tools.Diamond:
      case Tools.Triangle: {
        // Not a module-level map: Tools comes from Canvas.tsx, which imports
        // this file, so the enum isn't defined yet when this module loads.
        const kind: RectKind | undefined =
          this.selectedTool === Tools.RoundRect
            ? "rounded"
            : this.selectedTool === Tools.Diamond
              ? "diamond"
              : this.selectedTool === Tools.Triangle
                ? "triangle"
                : undefined;
        return {
          type: "rect",
          x: Math.min(startX, lastX),
          y: Math.min(startY, lastY),
          width: Math.abs(lastX - startX),
          height: Math.abs(lastY - startY),
          ...(kind && { kind }),
        };
      }
      case Tools.Frame: {
        const n = this.tempShapes.filter((s) => isFrame(s.shape)).length + 1;
        return {
          type: "rect",
          kind: "frame",
          x: Math.min(startX, lastX),
          y: Math.min(startY, lastY),
          width: Math.abs(lastX - startX),
          height: Math.abs(lastY - startY),
          label: `Frame ${n}`,
        };
      }
      case Tools.Ellipse:
        return {
          type: "ellipse",
          x: (startX + lastX) / 2,
          y: (startY + lastY) / 2,
          rx: Math.abs(lastX - startX) / 2,
          ry: Math.abs(lastY - startY) / 2,
        };
      case Tools.Line:
      case Tools.Arrow: {
        const line: LineShape = {
          type: "line",
          x: startX,
          y: startY,
          x2: lastX,
          y2: lastY,
          ...(this.selectedTool === Tools.Arrow && { arrowEnd: true }),
        };
        // Starting or ending on a shape attaches that end: a connector.
        const from = this.findBindTarget({ x: startX, y: startY });
        const to = this.findBindTarget({ x: lastX, y: lastY });
        if (from) line.startBind = from.id;
        if (to && to.id !== from?.id) line.endBind = to.id;
        this.bindHints = [line.startBind, line.endBind].filter((b): b is string => !!b);
        this.resolveConnector(line, new Map(this.tempShapes.map((s) => [s.id, s])));
        return line;
      }
      case Tools.Pencil:
        return {
          type: "pencil",
          points: this.pencilPoints,
        };
      case Tools.Highlighter:
        return {
          type: "pencil",
          points: this.pencilPoints,
          highlight: true,
        };
    }
    return null;
  }

  private isFreehand(): boolean {
    return (
      this.selectedTool === Tools.Pencil ||
      this.selectedTool === Tools.Highlighter
    );
  }

  /** The width a shape is actually drawn at (highlighter marks are wider). */
  private drawnWidth(payload: Payload): number {
    const w = this.styleOf(payload).strokeWidth;
    return payload.shape.type === "pencil" && payload.shape.highlight
      ? highlightWidth(w)
      : w;
  }

  // --- Rendering ---
  /**
   * Draws one shape with the context's current stroke/fill settings.
   * `color` overrides the fill colour (the eraser marks shapes gray);
   * `fill: false` draws the outline only (halo).
   */
  private drawShape(
    tempShape: Payload,
    opts: { fill?: boolean; color?: string } = {}
  ): void {
    if (tempShape.function === "draw" || tempShape.function === "move") {
      const { shape } = tempShape;

      switch (shape.type) {
        case "rect":
        case "ellipse":
          if (isImage(shape)) {
            this.drawImageShape(tempShape, opts);
            break;
          }
          if (isSticky(shape)) {
            this.drawSticky(tempShape, opts);
            break;
          }
          if (isFrame(shape)) {
            this.drawFrame(tempShape, opts);
            break;
          }
          if (opts.fill !== false) this.fillShape(tempShape, opts.color);
          this.traceShape(shape);
          this.ctx.stroke();
          // Not in the selection halo, and not while the textarea shows it.
          if (opts.fill !== false && tempShape.id !== this.editor?.labelOf) {
            this.drawLabel(shape, this.styleOf(tempShape).fill !== "none");
          }
          break;
        case "line":
          this.ctx.beginPath();
          this.ctx.moveTo(shape.x, shape.y);
          this.ctx.lineTo(shape.x2, shape.y2);
          this.ctx.stroke();
          if (shape.arrowEnd) {
            this.drawArrowHead(
              shape.x,
              shape.y,
              shape.x2,
              shape.y2,
              this.styleOf(tempShape).strokeWidth
            );
          }
          break;
        case "pencil":
          if (shape.points && shape.points.length > 0) {
            this.ctx.save();
            // The halo (fill: false) stays at full strength.
            if (shape.highlight && opts.fill !== false)
              this.ctx.globalAlpha *= HIGHLIGHT_ALPHA;
            this.traceFreehand(shape.points);
            this.ctx.stroke();
            this.ctx.restore();
          }
          break;
        case "text": {
          if (this.lodStep && shape.fontSize * this.current.scale < LEGIBLE_TEXT_PX) {
            // Unreadably small: a faint bar where the text is, from cached bounds.
            const b = this.cullBox(tempShape);
            if (b) {
              this.ctx.save();
              this.ctx.globalAlpha *= 0.35;
              this.ctx.fillRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
              this.ctx.restore();
            }
            break;
          }
          const t = this.textLayout(shape);
          this.ctx.font = this.textFont(t.fontSize);
          this.ctx.textBaseline = "alphabetic";
          this.ctx.textAlign = "left";
          t.lines.forEach((line, i) => {
            this.ctx.fillText(line, shape.x, shape.y + i * t.lineHeight + t.baseline);
          });
          break;
        }
      }
    }
  }

  /**
   * A smooth path through freehand points: each point becomes the control
   * point of a curve between the midpoints on either side of it. Applies to
   * every stroke, old ones included; the stored points don't change.
   */
  private traceFreehand(pts: Point[]) {
    const ctx = this.ctx;
    // Zoomed out, points closer than a pixel can't be told apart: skip them
    // (ends kept, so loops still close and nothing moves).
    if (this.lodStep && pts.length > 8) {
      const step = this.lodStep;
      const kept: Point[] = [pts[0]!];
      for (let i = 1; i < pts.length - 1; i++) {
        const p = pts[i]!;
        const k = kept[kept.length - 1]!;
        if (Math.abs(p.x - k.x) >= step || Math.abs(p.y - k.y) >= step) kept.push(p);
      }
      kept.push(pts[pts.length - 1]!);
      pts = kept;
    }
    ctx.beginPath();
    const first = pts[0]!;
    ctx.moveTo(first.x, first.y);
    if (pts.length < 3) {
      // One point draws a dot (round cap); two, a straight segment.
      const last = pts[pts.length - 1]!;
      ctx.lineTo(last.x, last.y);
      return;
    }
    const last = pts[pts.length - 1]!;
    // A stroke that ends where it began is a loop: smooth across the join
    // too, so it has no corner there.
    if (Math.hypot(last.x - first.x, last.y - first.y) <= 3 / this.current.scale) {
      const ring = pts.slice(0, -1);
      const n = ring.length;
      const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const start = mid(ring[n - 1]!, ring[0]!);
      ctx.moveTo(start.x, start.y);
      for (let i = 0; i < n; i++) {
        const m = mid(ring[i]!, ring[(i + 1) % n]!);
        ctx.quadraticCurveTo(ring[i]!.x, ring[i]!.y, m.x, m.y);
      }
      ctx.closePath();
      return;
    }
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i]!;
      const next = pts[i + 1]!;
      ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
    }
    ctx.lineTo(last.x, last.y);
  }

  /** Puts a rect-family or ellipse outline in the current path. */
  private traceShape(shape: Shapes) {
    const ctx = this.ctx;
    ctx.beginPath();
    if (shape.type === "ellipse") {
      ctx.ellipse(shape.x, shape.y, Math.abs(shape.rx), Math.abs(shape.ry), 0, 0, Math.PI * 2);
      return;
    }
    if (shape.type !== "rect") return;
    const pts = polygonOf(shape);
    if (pts) {
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.closePath();
      return;
    }
    const { x, y, w, h } = normRect(shape);
    if (shape.kind === "rounded") ctx.roundRect(x, y, w, h, cornerRadius(w, h));
    else ctx.rect(x, y, w, h);
  }

  private fillShape(payload: Payload, colorOverride?: string) {
    const { fill, fillColor, strokeWidth } = this.styleOf(payload);
    if (fill === "none" || !isFillable(payload.shape)) return;
    const ctx = this.ctx;
    const base = colorOverride ?? fillColor;
    ctx.save();
    this.traceShape(payload.shape);
    // Zoomed out until pattern lines are under ~3px apart, they blur into a
    // tint anyway: draw the tint, and skip generating the pattern.
    const blurred = this.lodStep > 0 && Math.max(7, strokeWidth * 3.5) * this.current.scale < 3;
    if (fill === "solid" || blurred) {
      ctx.fillStyle = solidFillColor(base);
      ctx.fill();
    } else if (fill === "rough" || fill === "scribble") {
      const b = this.getShapeBoundingBox(payload);
      if (b) {
        ctx.clip();
        this.drawRough(b, payload.id, base, strokeWidth);
      }
    } else {
      // Hatch: diagonal strokes clipped to the shape, spaced by stroke width.
      const b = this.getShapeBoundingBox(payload);
      if (b) {
        ctx.clip();
        const gap = Math.max(7, strokeWidth * 3.5);
        const h = b.maxY - b.minY;
        ctx.strokeStyle = base;
        ctx.lineWidth = Math.max(1, strokeWidth * 0.5);
        ctx.beginPath();
        for (let x = b.minX - h; x <= b.maxX; x += gap) {
          ctx.moveTo(x, b.maxY);
          ctx.lineTo(x + h, b.minY);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * Hand-drawn hachure: parallel slanted pen lines, each a little bowed and
   * uneven in spacing, drawn twice with a small offset like a quick sketch.
   * Seeded by shape id, so it's the same on every client and every frame.
   */
  private drawRough(
    b: { minX: number; minY: number; maxX: number; maxY: number },
    seed: string,
    color: string,
    strokeWidth: number
  ) {
    const ctx = this.ctx;
    const rand = seededRandom(seed);
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    // Half the diagonal: rotated lines this long cover the whole box.
    const r = Math.hypot(b.maxX - b.minX, b.maxY - b.minY) / 2 + 4;
    const gap = Math.max(8, strokeWidth * 4);
    const wobble = Math.max(1, strokeWidth * 0.6); // how far a pass strays

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.72 + (rand() - 0.5) * 0.12); // about -41deg, like a right hand
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, strokeWidth * 0.5);
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let y = -r + gap / 2; y < r; y += gap) {
      const base = y + (rand() - 0.5) * gap * 0.3;
      for (let pass = 0; pass < 2; pass++) {
        const j = () => (rand() - 0.5) * wobble * 2;
        const x0 = -r + j() * 3;
        const x1 = r + j() * 3;
        const y0 = base + j();
        const y1 = base + j();
        // A slight sideways bow, as a hand-drawn line never stays straight.
        const bow = (rand() - 0.5) * Math.min(gap * 0.6, r * 0.04 + wobble);
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo((x0 + x1) / 2 + j(), (y0 + y1) / 2 + bow, x1, y1);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // Two strokes back from the tip; head size grows with stroke width.
  private drawArrowHead(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    strokeWidth: number
  ) {
    const length = Math.hypot(x2 - x1, y2 - y1);
    if (length === 0) return;
    const head = Math.min(length * 0.5, Math.max(12, strokeWidth * 4));
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const spread = Math.PI / 7;
    this.ctx.beginPath();
    this.ctx.moveTo(
      x2 - head * Math.cos(angle - spread),
      y2 - head * Math.sin(angle - spread)
    );
    this.ctx.lineTo(x2, y2);
    this.ctx.lineTo(
      x2 - head * Math.cos(angle + spread),
      y2 - head * Math.sin(angle + spread)
    );
    this.ctx.stroke();
  }

  /** The drag-to-select rectangle in world coordinates, while one is active. */
  private getMarqueeRect() {
    if (
      this.selectedTool !== Tools.Interact ||
      !this.selection.active ||
      !this.selection.isMultiSelect
    )
      return null;
    const rect = this.canvas.getBoundingClientRect();
    const mouseX = ((window.mouseX || 0) - rect.left - this.current.x) / this.current.scale;
    const mouseY = ((window.mouseY || 0) - rect.top - this.current.y) / this.current.scale;
    const x = Math.min(this.selection.startX, mouseX);
    const y = Math.min(this.selection.startY, mouseY);
    return {
      x,
      y,
      width: Math.abs(mouseX - this.selection.startX),
      height: Math.abs(mouseY - this.selection.startY),
    };
  }

  /** Soft outline drawn *behind* a shape so it reads as selected but keeps its color. */
  private drawSelectionHalo(payload: Payload) {
    const pad = 4 / this.current.scale;
    this.ctx.save();
    this.ctx.globalAlpha = 1;
    if (payload.shape.type === "text") {
      const b = this.getShapeBoundingBox(payload);
      if (b) {
        this.ctx.fillStyle = selectionColor(0.22);
        this.ctx.fillRect(
          b.minX - pad,
          b.minY - pad,
          b.maxX - b.minX + 2 * pad,
          b.maxY - b.minY + 2 * pad
        );
      }
    } else {
      this.ctx.strokeStyle = selectionColor(0.4);
      this.ctx.lineWidth = this.drawnWidth(payload) + 8 / this.current.scale;
      this.drawShape(payload, { fill: false });
    }
    this.ctx.restore();
  }

  private lastSelectionKey = "";
  private lastZoom = 100;
  /** Moves received for shapes not on the canvas yet (see un-erase). */
  private pendingMoves = new Map<string, Payload>();

  // --- Snapping ---
  public setGridSnap(on: boolean): void {
    this.gridSnap = on;
    this.render();
  }

  /** Rounds a pointer position to the grid, when grid snapping is on. */
  private snapPoint(pos: Point, e?: { altKey: boolean }): Point {
    if (!this.gridSnap || e?.altKey) return pos;
    return {
      x: Math.round(pos.x / GRID_SIZE) * GRID_SIZE,
      y: Math.round(pos.y / GRID_SIZE) * GRID_SIZE,
    };
  }

  /**
   * How far to nudge a drag so the selection lines up: with another shape's
   * edge or centre if one is within SNAP_DISTANCE, otherwise with the grid
   * (when on). Sets the guides to draw.
   */
  private dragSnap(pos: Point, e: MouseEvent): Point {
    this.guides = [];
    const start = this.dragStartBox;
    if (!start || e.altKey) return { x: 0, y: 0 };
    const dx = pos.x - this.selection.startX;
    const dy = pos.y - this.selection.startY;
    const box = { minX: start.minX + dx, minY: start.minY + dy, maxX: start.maxX + dx, maxY: start.maxY + dy };
    const mine = [box.minX, (box.minX + box.maxX) / 2, box.maxX];
    const mineY = [box.minY, (box.minY + box.maxY) / 2, box.maxY];
    const selected = new Set(this.selection.selectedShapes.map((s) => s.id));
    const reach = SNAP_DISTANCE / this.current.scale;
    let bestX: { d: number; at: number; other: { minY: number; maxY: number } } | undefined;
    let bestY: { d: number; at: number; other: { minX: number; maxX: number } } | undefined;
    for (const s of this.tempShapes) {
      if (selected.has(s.id)) continue;
      const b = this.getShapeBoundingBox(s);
      if (!b) continue;
      for (const at of [b.minX, (b.minX + b.maxX) / 2, b.maxX]) {
        for (const m of mine) {
          const d = at - m;
          if (Math.abs(d) <= reach && (!bestX || Math.abs(d) < Math.abs(bestX.d)))
            bestX = { d, at, other: b };
        }
      }
      for (const at of [b.minY, (b.minY + b.maxY) / 2, b.maxY]) {
        for (const m of mineY) {
          const d = at - m;
          if (Math.abs(d) <= reach && (!bestY || Math.abs(d) < Math.abs(bestY.d)))
            bestY = { d, at, other: b };
        }
      }
    }
    const grid = (v: number) => (this.gridSnap ? Math.round(v / GRID_SIZE) * GRID_SIZE - v : 0);
    const snapX = bestX ? bestX.d : grid(box.minX);
    const snapY = bestY ? bestY.d : grid(box.minY);
    // Guides run across both shapes, after the nudge.
    const top = box.minY + snapY;
    const bottom = box.maxY + snapY;
    const left = box.minX + snapX;
    const right = box.maxX + snapX;
    if (bestX)
      this.guides.push({ axis: "x", at: bestX.at, from: Math.min(top, bestX.other.minY), to: Math.max(bottom, bestX.other.maxY) });
    if (bestY)
      this.guides.push({ axis: "y", at: bestY.at, from: Math.min(left, bestY.other.minX), to: Math.max(right, bestY.other.maxX) });
    return { x: snapX, y: snapY };
  }

  private drawGuides() {
    if (!this.guides.length || !this.selection.isDragging) return;
    const ctx = this.ctx;
    const pad = 8 / this.current.scale;
    ctx.save();
    ctx.strokeStyle = `rgb(${GUIDE_RGB})`;
    ctx.lineWidth = 1 / this.current.scale;
    ctx.beginPath();
    for (const g of this.guides) {
      if (g.axis === "x") {
        ctx.moveTo(g.at, g.from - pad);
        ctx.lineTo(g.at, g.to + pad);
      } else {
        ctx.moveTo(g.from - pad, g.at);
        ctx.lineTo(g.to + pad, g.at);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Keeps the page's background dots in step with pan and zoom, so they are
   * the snapping grid. Zoomed far out, every 2nd (4th...) dot shows instead.
   */
  private syncDots() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    let step = GRID_SIZE * this.current.scale;
    while (step < 12) step *= 2;
    const key = `${step}|${this.current.x}|${this.current.y}`;
    if (key === this.lastDots) return;
    this.lastDots = key;
    parent.style.backgroundSize = `${step}px ${step}px`;
    // Dots sit at the centre of each tile: shift by half a tile onto world 0.
    parent.style.backgroundPosition = `${this.current.x - step / 2}px ${this.current.y - step / 2}px`;
  }

  private render() {
    this.syncDots();
    // Stable: equal z (old shapes have none) keeps load and arrival order.
    this.tempShapes.sort((a, b) => this.zOf(a) - this.zOf(b));
    // Connectors follow their shapes, however those shapes changed.
    this.resolveAllConnectors();
    this.queueViewport();
    // The level being zoomed to (not every animation frame), as a percentage.
    const zoom = Math.round(this.target.scale * 100);
    if (zoom !== this.lastZoom) {
      this.lastZoom = zoom;
      this.onRoomEvent?.({ type: "zoom", percent: zoom });
    }
    const sel = this.selection.selectedShapes;
    const count = sel.length;
    const firstGroup = sel[0]?.group;
    const oneGroup = !!firstGroup && sel.every((s) => s.group === firstGroup);
    const canGroup = count >= 2 && !oneGroup;
    const canUngroup = sel.some((s) => s.group);
    // Only pictures: colours and widths mean nothing to them.
    const onlyImages = count > 0 && sel.every((s) => isImage(s.shape));
    const selKey = `${count}:${canGroup}:${canUngroup}:${onlyImages}`;
    if (selKey !== this.lastSelectionKey) {
      this.lastSelectionKey = selKey;
      this.onRoomEvent?.({ type: "selection", count, canGroup, canUngroup, onlyImages });
    }
    const { width, height } = this.canvas;

    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, width, height);

    this.ctx.translate(this.current.x, this.current.y);
    this.ctx.scale(this.current.scale, this.current.scale);
    this.ctx.lineCap = "round";
    this.ctx.lineJoin = "round";

    // Draw existing shapes
    // console.log("tempshapes", this.tempShapes);

    // Shapes to highlight: those inside the drag box while dragging,
    // otherwise the current selection.
    const marquee = this.getMarqueeRect();
    const highlighted = new Set<string>(
      marquee
        ? this.tempShapes
            .filter((shape) =>
              this.isShapeInSelectionBox(
                shape,
                marquee.x,
                marquee.y,
                marquee.x + marquee.width,
                marquee.y + marquee.height
              )
            )
            .map((shape) => shape.id)
        : this.selection.selectedShapes.map((shape) => shape.id)
    );

    // The visible world, padded: shapes entirely outside it aren't drawn.
    const sc = this.current.scale;
    const margin = CULL_MARGIN_PX / sc;
    const view: Extent = {
      minX: -this.current.x / sc - margin,
      minY: -this.current.y / sc - margin,
      maxX: (width - this.current.x) / sc + margin,
      maxY: (height - this.current.y) / sc + margin,
    };
    this.lodStep = sc < LOD_BELOW_SCALE ? 1 / sc : 0;

    this.emitFrames();
    const shown = this.presenting ? this.tempShapes.find((s) => s.id === this.presenting) : undefined;
    if (shown) {
      // Presenting: only what's inside the frame shows.
      const f = normRect(shown.shape as RectShape);
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.rect(f.x, f.y, f.w, f.h);
      // A faint panel, so the slide's edges show.
      this.ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
      this.ctx.fill();
      this.ctx.clip();
    }
    // Frames go under everything else, whatever their order.
    const drawOrder = shown
      ? this.tempShapes.filter((s) => !isFrame(s.shape))
      : [...this.tempShapes.filter((s) => isFrame(s.shape)), ...this.tempShapes.filter((s) => !isFrame(s.shape))];
    drawOrder.forEach((tempShape) => {
      // The textarea shows this text while it's being edited.
      if (tempShape.id === this.editor?.shapeId) return;
      if (!this.onScreen(tempShape, view)) return;
      const style = this.styleOf(tempShape);
      const isMarkedForErasure = this.eraserState.shapesToErase.has(
        tempShape.id
      );
      if (highlighted.has(tempShape.id) && !isMarkedForErasure) {
        this.drawSelectionHalo(tempShape);
      }
      this.ctx.lineWidth = this.drawnWidth(tempShape);
      const color = isMarkedForErasure ? "gray" : style.color;
      this.ctx.strokeStyle = color;
      this.ctx.fillStyle = color;
      this.ctx.globalAlpha = isMarkedForErasure ? 0.5 : 1;

      this.drawShape(tempShape, isMarkedForErasure ? { color } : {});
      this.ctx.globalAlpha = 1; // Reset alpha
    });
    if (shown) this.ctx.restore();

    // Draw current shape
    if (this.drawing.active) {
      const shape = this.createShape();
      if (shape) {
        const preview: Payload = {
          function: "draw",
          id: "preview",
          shape,
          ...this.styleFor(shape),
          timestamp: 0,
        };
        this.ctx.strokeStyle = this.style.color;
        this.ctx.fillStyle = this.style.color;
        this.ctx.lineWidth = this.drawnWidth(preview);
        this.drawShape(preview);
      }
    }

    // Drag-to-select box: faint tint with a crisp edge.
    if (marquee) {
      this.ctx.fillStyle = selectionColor(0.08);
      this.ctx.fillRect(marquee.x, marquee.y, marquee.width, marquee.height);
      this.ctx.strokeStyle = selectionColor(0.9);
      this.ctx.lineWidth = 1 / this.current.scale;
      this.ctx.strokeRect(marquee.x, marquee.y, marquee.width, marquee.height);
    }
    this.drawBindHints();
    this.drawGuides();
    this.shapeBoundingBox();
    this.drawPins();
    this.drawLasers();
    this.drawRemoteCursors();
    this.syncTextEditor(); // follow pan and zoom
  }

  // --- Keyboard Events ---
  // Tool keys (V, R, ...) live in the React toolbar, which owns the active tool.
  private onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable)
    )
      return;

    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (this.presenting && this.watching) {
      // Following: the presenter moves; Esc steps out.
      if (e.key === "Escape") {
        e.preventDefault();
        this.followPresentation(false);
      }
      return;
    }
    if (this.presenting) {
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(e.key)) {
        e.preventDefault();
        this.presentStep(1);
      } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) {
        e.preventDefault();
        this.presentStep(-1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.present(null);
      }
      return;
    }
    if (this.readOnly && e.key !== "Escape") return; // every other key edits

    if (mod && key === "z" && !e.shiftKey) {
      e.preventDefault();
      this.undo();
    } else if (mod && (key === "y" || (key === "z" && e.shiftKey))) {
      e.preventDefault();
      this.redo();
    } else if (mod && key === "a") {
      if (this.selectedTool !== Tools.Interact) return;
      e.preventDefault();
      this.selectAll();
    } else if (mod && key === "g") {
      if (!this.selection.selectedShapes.length) return;
      e.preventDefault();
      if (e.shiftKey) this.ungroupSelected();
      else this.groupSelected();
    } else if (mod && key === "d") {
      if (!this.selection.selectedShapes.length) return; // keep browser's Ctrl+D
      e.preventDefault();
      this.duplicateSelected();
    } else if (mod && (e.code === "BracketRight" || e.code === "BracketLeft")) {
      // Ctrl/⌘+] to front, Ctrl/⌘+[ to back (Shift is accepted too).
      if (!this.selection.selectedShapes.length) return;
      e.preventDefault();
      this.reorderSelected(e.code === "BracketRight");
    } else if (!mod && (e.key === "Delete" || e.key === "Backspace")) {
      if (!this.selection.selectedShapes.length) return;
      e.preventDefault();
      this.deleteSelected();
    } else if (e.key === "Enter" && !mod) {
      const [only, ...rest] = this.selection.selectedShapes;
      if (this.selectedTool !== Tools.Interact || rest.length) return;
      if (!only) return;
      if (only.shape.type === "text") {
        e.preventDefault();
        this.openTextEditor(only.shape.x, only.shape.y, only);
      } else if (canHaveLabel(only.shape)) {
        e.preventDefault();
        this.openLabelEditor(only);
      }
    } else if (e.key === "Escape") {
      this.clearSelection();
      this.stopFollowing();
    }
  };

  // --- Text editing ---
  // A real, visible <textarea> sits exactly over the text, so the caret,
  // selection, copy/paste, IME and native undo all just work. The canvas skips
  // drawing the shape being edited until the textarea commits.

  /** Lines, size and baseline of a text shape, measured in its own font. */
  private textLayout(s: { text: string; fontSize: number }) {
    const fontSize = s.fontSize > 0 ? s.fontSize : TEXT_DEFAULT_SIZE;
    const lineHeight = fontSize * TEXT_LINE_HEIGHT;
    const lines = (s.text || "").split("\n");
    this.ctx.save();
    this.ctx.font = this.textFont(fontSize);
    let width = 0;
    for (const line of lines) {
      width = Math.max(width, this.ctx.measureText(line).width);
    }
    const m = this.ctx.measureText("Mg");
    const ascent = m.fontBoundingBoxAscent || fontSize * 0.8;
    const descent = m.fontBoundingBoxDescent || fontSize * 0.2;
    this.ctx.restore();
    // Where a DOM line box puts the baseline, so canvas and textarea line up.
    const baseline = (lineHeight - (ascent + descent)) / 2 + ascent;
    return {
      lines,
      fontSize,
      lineHeight,
      width,
      height: lines.length * lineHeight,
      baseline,
    };
  }

  private textFont(size: number) {
    return `${size}px ${this.fontFamily}`;
  }

  /** The font a shape's label is set in, by size: notes are handwritten. */
  private labelFont(shape: Shapes): (size: number) => string {
    return isSticky(shape)
      ? (size) => `${STICKY_FONT_WEIGHT} ${size}px ${this.handFamily}`
      : (size) => this.textFont(size);
  }

  // --- Shape labels ---

  /** Where a rect/ellipse's label may go, in world units. */
  private labelBox(shape: Shapes): Box | null {
    let b: Box;
    let kind: string;
    if (shape.type === "rect") {
      const r = normRect(shape);
      // A frame's name is above it: that's where it's edited and clicked.
      if (shape.kind === "frame")
        return { x: r.x, y: r.y - FRAME_TAG_H - FRAME_TAG_GAP, w: Math.max(r.w, 40), h: FRAME_TAG_H };
      b = { x: r.x, y: r.y, w: r.w, h: r.h };
      kind = shape.kind ?? "rect";
    } else if (shape.type === "ellipse") {
      const rx = Math.abs(shape.rx);
      const ry = Math.abs(shape.ry);
      b = { x: shape.x - rx, y: shape.y - ry, w: 2 * rx, h: 2 * ry };
      kind = "ellipse";
    } else return null;
    // The part of the box that's inside the outline: a diamond's middle, an
    // ellipse's inscribed rectangle, the wide lower part of a triangle.
    const [fw, fh, top] =
      kind === "diamond"
        ? [0.5, 0.5, 0.25]
        : kind === "ellipse"
          ? [0.7, 0.7, 0.15]
          : kind === "triangle"
            ? [0.5, 0.4, 0.5]
            : [1, 1, 0];
    const w = Math.max(b.w * fw - 2 * LABEL_PAD, 1);
    const h = Math.max(b.h * fh - 2 * LABEL_PAD, 1);
    return { x: b.x + (b.w - w) / 2, y: b.y + b.h * top + (b.h * fh - h) / 2, w, h };
  }

  /** Breaks text into lines no wider than `maxW` at the current font. */
  private wrapLabel(text: string, maxW: number): string[] {
    const ctx = this.ctx;
    const lines: string[] = [];
    for (const paragraph of text.split("\n")) {
      let line = "";
      for (const word of paragraph.split(" ")) {
        const next = line ? `${line} ${word}` : word;
        if (ctx.measureText(next).width <= maxW || !line) {
          line = next;
        } else {
          lines.push(line);
          line = word;
        }
        // A word wider than the shape breaks anywhere.
        while (ctx.measureText(line).width > maxW && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxW) cut--;
          lines.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
      lines.push(line);
    }
    return lines;
  }

  /** Lines and size for a label, shrunk until it fits (down to a minimum). */
  private labelLayout(shape: Shapes, text = (shape as Labelled).label) {
    const box = this.labelBox(shape);
    if (!box || !text) return null;
    this.ctx.save();
    const fontAt = this.labelFont(shape);
    let fontSize = isSticky(shape) ? STICKY_LABEL_SIZE : LABEL_SIZE;
    let lines: string[];
    for (;;) {
      this.ctx.font = fontAt(fontSize);
      lines = this.wrapLabel(text, box.w);
      const fits = lines.length * fontSize * TEXT_LINE_HEIGHT <= box.h;
      if (fits || fontSize <= LABEL_MIN_SIZE) break;
      fontSize = Math.max(LABEL_MIN_SIZE, fontSize * 0.9);
    }
    const m = this.ctx.measureText("Mg");
    this.ctx.restore();
    const lineHeight = fontSize * TEXT_LINE_HEIGHT;
    const ascent = m.fontBoundingBoxAscent || fontSize * 0.8;
    const descent = m.fontBoundingBoxDescent || fontSize * 0.2;
    return {
      box,
      lines,
      fontSize,
      fontAt,
      lineHeight,
      baseline: (lineHeight - (ascent + descent)) / 2 + ascent,
    };
  }

  /**
   * Draws the label centred in its box, in the shape's stroke colour. Over a
   * fill (the same colour) each letter gets an edge of canvas colour, so the
   * words stay readable on hatching.
   */
  private drawLabel(shape: Shapes, onFill: boolean) {
    // Too small to read when zoomed out: skip it, and the costly text layout.
    if (this.lodStep && LABEL_SIZE * this.current.scale < LEGIBLE_TEXT_PX) return;
    const l = this.labelLayout(shape);
    if (!l) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = ctx.strokeStyle; // the fill pass changed fillStyle
    ctx.font = l.fontAt(l.fontSize);
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    const top = l.box.y + (l.box.h - l.lines.length * l.lineHeight) / 2;
    const cx = l.box.x + l.box.w / 2;
    if (onFill) {
      ctx.strokeStyle = `rgb(${CANVAS_RGB.join(",")})`;
      ctx.lineWidth = l.fontSize / 4;
      ctx.lineJoin = "round";
      l.lines.forEach((line, i) => ctx.strokeText(line, cx, top + i * l.lineHeight + l.baseline));
    }
    l.lines.forEach((line, i) => ctx.fillText(line, cx, top + i * l.lineHeight + l.baseline));
    ctx.restore();
  }

  /** Whether `p` is on a shape's label text. */
  private labelHit(shape: Shapes, p: Point): boolean {
    const l = this.labelLayout(shape);
    if (!l) return false;
    const h = l.lines.length * l.lineHeight;
    const top = l.box.y + (l.box.h - h) / 2;
    return p.x >= l.box.x && p.x <= l.box.x + l.box.w && p.y >= top && p.y <= top + h;
  }

  /** The top rect/ellipse whose area contains `pos`: where a label would go. */
  private findLabelTarget(pos: Point): Payload | undefined {
    for (let i = this.tempShapes.length - 1; i >= 0; i--) {
      const shape = this.tempShapes[i]!;
      if (canHaveLabel(shape.shape) && !isFrame(shape.shape) && this.containsPoint(shape, pos)) return shape;
    }
    return undefined;
  }

  private openLabelEditor(target: Payload) {
    if (!canHaveLabel(target.shape)) return;
    this.openTextEditor(0, 0, undefined, target);
  }

  private commitLabel(ed: TextEditor) {
    const target = this.tempShapes.find((s) => s.id === ed.labelOf);
    if (target && canHaveLabel(target.shape) && ed.before) {
      const shape = target.shape as Labelled;
      const text = ed.el.value.trim();
      if ((shape.label ?? "") !== text) {
        if (text) shape.label = text;
        else delete shape.label;
        target.function = "move"; // persists in place
        target.timestamp = Date.now();
        this.sendShapeMessage(target);
        this.addToHistory({
          type: "update",
          payload: target,
          before: ed.before,
          after: JSON.parse(JSON.stringify(target.shape)),
        });
      }
      if (this.selectedTool === Tools.Text || this.selectedTool === Tools.Sticky) this.finishedShape(target);
      else if (this.selectedTool === Tools.Interact) {
        this.selection.selectedShapes = [target];
        this.selection.selectedShape = target;
      }
    }
    this.onStopInteracting();
    this.render();
  }

  // --- Export ---

  /**
   * The drawing as a PNG: the selection if there is one, otherwise
   * everything. Drawn by the same code as the canvas, on its background.
   * Null when there's nothing to export.
   */
  /**
   * What an export covers: the selection or everything, with a margin. Only
   * frames selected: exactly their area, clipped, without the frames.
   */
  private exportArea() {
    const frames = this.selection.selectedShapes.filter((s) => isFrame(s.shape));
    const frameOnly = frames.length > 0 && frames.length === this.selection.selectedShapes.length;
    const picked = new Set(this.selection.selectedShapes.map((s) => s.id));
    let shapes: Payload[];
    let minX: number, minY: number, maxX: number, maxY: number;
    if (frameOnly) {
      const boxes = frames.map((f) => normRect(f.shape as RectShape));
      minX = Math.min(...boxes.map((b) => b.x));
      minY = Math.min(...boxes.map((b) => b.y));
      maxX = Math.max(...boxes.map((b) => b.x + b.w));
      maxY = Math.max(...boxes.map((b) => b.y + b.h));
      const area: Extent = { minX, minY, maxX, maxY };
      shapes = this.tempShapes.filter((s) => !isFrame(s.shape) && this.onScreen(s, area));
    } else {
      shapes = this.tempShapes.filter(
        (s) => (!picked.size || picked.has(s.id)) && (s.function === "draw" || s.function === "move")
      );
      const bounds = this.contentBounds(shapes);
      if (!bounds) return null;
      // Room for frame names, which sit above their frames.
      const nameRoom = shapes.some((s) => isFrame(s.shape)) ? FRAME_TAG_H + FRAME_TAG_GAP : 0;
      minX = bounds.minX - EXPORT_PADDING;
      minY = bounds.minY - EXPORT_PADDING - nameRoom;
      maxX = bounds.maxX + EXPORT_PADDING;
      maxY = bounds.maxY + EXPORT_PADDING;
    }
    // Frames under everything, as on the canvas.
    shapes = [...shapes.filter((s) => isFrame(s.shape)), ...shapes.filter((s) => !isFrame(s.shape))];
    // One frame: its name makes a good file name.
    const name = frames.length === 1 && frameOnly ? frameName(frames[0]!) : null;
    return { shapes, minX, minY, w: maxX - minX, h: maxY - minY, frameOnly, name };
  }

  /** Draws an export area onto `ctx` (a canvas, or an SvgContext), at `scale`. */
  private drawExport(ctx: CanvasRenderingContext2D, area: NonNullable<ReturnType<Game["exportArea"]>>, scale: number) {
    const { minX, minY, w, h } = area;
    ctx.fillStyle = `rgb(${CANVAS_RGB.join(",")})`;
    ctx.fillRect(0, 0, w * scale, h * scale);
    ctx.setTransform(scale, 0, 0, scale, -minX * scale, -minY * scale);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Draw with the normal drawing code, pointed at the export, in full:
    // none of the zoomed-out shortcuts the screen may be using right now.
    const screen = this.ctx;
    const lod = this.lodStep;
    this.ctx = ctx;
    this.lodStep = 0;
    if (area.frameOnly) {
      ctx.beginPath();
      ctx.rect(minX, minY, w, h);
      ctx.clip();
    }
    try {
      for (const s of area.shapes) {
        const color = this.styleOf(s).color;
        ctx.lineWidth = this.drawnWidth(s);
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.globalAlpha = 1;
        this.drawShape(s);
      }
    } finally {
      this.ctx = screen;
      this.lodStep = lod;
    }
  }

  /** The export as a 2x bitmap. */
  private exportCanvas(area: NonNullable<ReturnType<Game["exportArea"]>>) {
    const scale = Math.min(EXPORT_SCALE, EXPORT_MAX_PX / Math.max(area.w, area.h));
    const out = document.createElement("canvas");
    out.width = Math.ceil(area.w * scale);
    out.height = Math.ceil(area.h * scale);
    this.drawExport(out.getContext("2d")!, area, scale);
    return out;
  }

  /**
   * The selection (or a frame's area, or everything) as a file:
   * - png: a 2x bitmap;
   * - svg: vectors and real text, at 1 unit = 1px, with the fonts inlined;
   * - pdf: one page the size of the area (96 px to the inch), holding the 2x
   *   bitmap losslessly.
   * Null on an empty board. `name` is the frame's name when exporting one frame.
   */
  public async exportFile(format: ExportFormat): Promise<{ blob: Blob; name: string | null } | null> {
    if (this.editor) this.commitTextEditor();
    const area = this.exportArea();
    if (!area) return null;
    await this.loadImages(area.shapes);
    if (format === "svg") {
      const svg = new SvgContext(area.w, area.h);
      // Pictures go inside the file, as their own bytes.
      for (const s of area.shapes) {
        const entry = isImage(s.shape) ? this.images.get((s.shape as RectShape).imageId ?? "") : undefined;
        if (entry?.bitmap && entry.blob && !svg.imageSources.has(entry.bitmap)) {
          svg.imageSources.set(entry.bitmap, await dataUrlOf(entry.blob));
        }
      }
      // A file opened elsewhere has no page fonts by these names: say what
      // kind of font each is, in case embedding them fails.
      const families = [this.fontFamily, this.handFamily];
      if (!/\b(sans-serif|serif|monospace|system-ui)\s*$/.test(this.fontFamily)) {
        this.fontFamily = `${families[0]}, system-ui, sans-serif`;
      }
      try {
        this.drawExport(svg as unknown as CanvasRenderingContext2D, area, 1);
      } finally {
        [this.fontFamily, this.handFamily] = families as [string, string];
      }
      const style = await embeddedFonts(svg.fontsUsed);
      return { blob: new Blob([svg.toSvg(style)], { type: "image/svg+xml" }), name: area.name };
    }
    const out = this.exportCanvas(area);
    if (format === "pdf") return { blob: await canvasToPdf(out, area.w * 0.75, area.h * 0.75), name: area.name };
    const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/png"));
    return blob && { blob, name: area.name };
  }

  /** The export as PNG (see exportFile). */
  public async exportPng(): Promise<Blob | null> {
    return (await this.exportFile("png"))?.blob ?? null;
  }

  private findTextAt(pos: { x: number; y: number }): Payload | undefined {
    for (let i = this.tempShapes.length - 1; i >= 0; i--) {
      const shape = this.tempShapes[i]!;
      if (shape.shape?.type === "text" && this.isPointInShape(pos, shape)) {
        return shape;
      }
    }
    return undefined;
  }

  /** New text with its first line centred on the click. */
  private openTextEditorAt(pos: { x: number; y: number }) {
    const fontSize = TEXT_DEFAULT_SIZE / this.current.scale;
    this.openTextEditor(pos.x, pos.y - (fontSize * TEXT_LINE_HEIGHT) / 2);
  }

  private openTextEditor(
    x: number,
    y: number,
    existing?: Payload,
    labelOf?: Payload
  ) {
    if (this.editor) this.commitTextEditor();
    const shape =
      existing?.shape.type === "text" ? (existing.shape as TextProps) : undefined;

    const el = document.createElement("textarea");
    el.value = labelOf
      ? ((labelOf.shape as Labelled).label ?? "")
      : (shape?.text ?? "");
    el.spellcheck = false;
    el.wrap = "off";
    el.setAttribute("aria-label", "Text");
    el.setAttribute("autocapitalize", "off");
    Object.assign(el.style, {
      position: "fixed",
      zIndex: "40",
      margin: "0",
      padding: "0",
      border: "0",
      // Replaces the app-wide focus ring: a faint frame in the selection color.
      boxShadow: "none",
      outline: `1px dashed ${selectionColor(0.6)}`,
      outlineOffset: "4px",
      borderRadius: "2px",
      background: "transparent",
      resize: "none",
      overflow: "hidden",
      whiteSpace: "pre",
    });
    if (labelOf) {
      // Wraps inside the shape, like the drawn label.
      el.wrap = "soft";
      el.setAttribute("aria-label", "Shape label");
      Object.assign(el.style, {
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
        textAlign: "center",
      });
    }

    this.editor = {
      el,
      x,
      y,
      fontSize:
        shape && shape.fontSize > 0
          ? shape.fontSize
          : TEXT_DEFAULT_SIZE / this.current.scale,
      color: labelOf
        ? isSticky(labelOf.shape)
          ? STICKY_INK
          : this.styleOf(labelOf).color
        : existing
          ? this.styleOf(existing).color
          : this.style.color,
      shapeId: existing?.id,
      labelOf: labelOf?.id,
      before: labelOf
        ? JSON.parse(JSON.stringify(labelOf.shape))
        : shape
          ? JSON.parse(JSON.stringify(shape))
          : undefined,
    };
    // Hide the selection box while typing; it comes back on commit.
    this.selection.selectedShapes = [];
    this.selection.selectedShape = undefined;

    el.addEventListener("input", this.onEditorInput);
    el.addEventListener("keydown", this.onEditorKeyDown);
    el.addEventListener("blur", this.onEditorBlur);
    document.body.appendChild(el);
    this.startInteracting();
    this.render();
    // After the click that opened it, or that click takes focus back.
    setTimeout(() => {
      if (this.editor?.el !== el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 0);
  }

  /** Keeps the textarea over the text through typing, pan and zoom. */
  private syncTextEditor() {
    const ed = this.editor;
    if (!ed) return;
    const rect = this.canvas.getBoundingClientRect();
    const scale = this.current.scale;
    if (ed.labelOf) {
      const target = this.tempShapes.find((s) => s.id === ed.labelOf);
      const box = target && this.labelBox(target.shape);
      if (!target || !box) return void this.commitTextEditor(); // erased meanwhile
      const l = this.labelLayout(target.shape, ed.el.value || " ")!;
      const h = l.lines.length * l.lineHeight;
      const style = ed.el.style;
      style.left = `${box.x * scale + this.current.x + rect.left}px`;
      style.top = `${(box.y + (box.h - h) / 2) * scale + this.current.y + rect.top}px`;
      style.font = l.fontAt(l.fontSize * scale);
      style.lineHeight = `${l.lineHeight * scale}px`;
      style.color = ed.color;
      style.caretColor = ed.color;
      style.width = `${box.w * scale}px`;
      style.height = `${h * scale}px`;
      return;
    }
    const t = this.textLayout({ text: ed.el.value, fontSize: ed.fontSize });
    const style = ed.el.style;
    style.left = `${ed.x * scale + this.current.x + rect.left}px`;
    style.top = `${ed.y * scale + this.current.y + rect.top}px`;
    style.font = this.textFont(ed.fontSize * scale); // resets line-height
    style.lineHeight = `${t.lineHeight * scale}px`;
    style.color = ed.color;
    style.caretColor = ed.color;
    // Grow with the text; one spare em keeps the caret from clipping.
    style.width = `${(t.width + ed.fontSize) * scale}px`;
    style.height = `${t.height * scale}px`;
  }

  private onEditorInput = () => this.syncTextEditor();
  private onEditorBlur = () => this.commitTextEditor();
  private onEditorKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation(); // typing must not trigger tool or canvas shortcuts
    if (e.isComposing) return;
    // Enter is a new line; Esc or Ctrl/Cmd+Enter finishes (Ctrl+Z undoes).
    if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      this.commitTextEditor();
    }
  };

  private detachTextEditor(): TextEditor | null {
    const ed = this.editor;
    if (!ed) return null;
    this.editor = null; // first: removing a focused element fires blur
    ed.el.removeEventListener("input", this.onEditorInput);
    ed.el.removeEventListener("keydown", this.onEditorKeyDown);
    ed.el.removeEventListener("blur", this.onEditorBlur);
    ed.el.remove();
    return ed;
  }

  private commitTextEditor(): void {
    const ed = this.detachTextEditor();
    if (!ed) return;
    if (ed.labelOf) return this.commitLabel(ed);
    const text = ed.el.value.replace(/\s+$/, "");
    let result: Payload | undefined;

    if (ed.shapeId) {
      // Gone if someone erased it meanwhile; then there is nothing to save.
      const existing = this.tempShapes.find((s) => s.id === ed.shapeId);
      if (existing?.shape.type === "text" && ed.before) {
        if (!text.trim()) {
          this.eraseShape(existing); // emptied text is deleted (undoable)
        } else {
          if (text !== existing.shape.text) {
            existing.shape.text = text;
            existing.function = "move"; // persists in place
            existing.timestamp = Date.now();
            this.sendShapeMessage(existing);
            this.addToHistory({
              type: "update",
              payload: existing,
              before: ed.before,
              after: JSON.parse(JSON.stringify(existing.shape)),
            });
          }
          result = existing;
        }
      }
    } else if (text.trim()) {
      const payload: Payload = {
        function: "draw",
        id: `${Math.random() * 11}`,
        shape: { type: "text", x: ed.x, y: ed.y, text, fontSize: ed.fontSize },
        strokeWidth: this.style.strokeWidth,
        color: ed.color,
        z: this.nextZ(),
        timestamp: Date.now(),
      };
      this.tempShapes.push(payload);
      this.sendShapeMessage(payload);
      this.addToHistory({ type: "draw", payload });
      result = payload;
    }

    if (result && this.selectedTool === Tools.Text) this.finishedShape(result);
    // With the select tool, leave it selected: ready to move or resize.
    if (result && this.selectedTool === Tools.Interact) {
      this.selection.selectedShapes = [result];
      this.selection.selectedShape = result;
    }
    this.onStopInteracting();
    this.render();
  }

  // Double-click: edit text, or start new text on empty canvas.
  private onDoubleClick = (e: MouseEvent) => {
    if (this.readOnly) return;
    if (this.selectedTool !== Tools.Interact || this.editor) return;
    const pos = this.getMousePos(e);
    const named = this.frameNameAt(pos);
    if (named) return this.openLabelEditor(named);
    const hit = this.findTextAt(pos);
    const container = hit ? undefined : this.findLabelTarget(pos);
    if (hit?.shape.type === "text") {
      this.openTextEditor(hit.shape.x, hit.shape.y, hit);
    } else if (container) {
      this.openLabelEditor(container);
    } else if (!this.findShapeAtPosition(pos)) {
      this.openTextEditorAt(pos);
    }
  };

  // --- Helper Methods ---
  private getShapePosition(payload: Payload): { x: number; y: number } {
    if (!payload || !payload.shape) {
      return { x: 0, y: 0 };
    }
    const { shape } = payload;
    switch (shape.type) {
      case "rect":
      case "line":
      case "text":
      case "ellipse":
        return { x: shape.x, y: shape.y };
      case "pencil":
        return shape.points?.[0]
          ? { x: shape.points[0].x, y: shape.points[0].y }
          : { x: 0, y: 0 };
      default:
        return { x: 0, y: 0 };
    }
  }

  private lastHitPos?: { x: number; y: number };

  /**
   * Marks every shape within ERASER_RADIUS of the path from `from` to `to`
   * for erasing: checked along the way, so a fast swipe misses nothing small.
   * Any shape, selected or not, and never cycling like a click does.
   */
  private eraseAlong(from: Point, to: Point): boolean {
    this.eraserState.last = to;
    const r = ERASER_RADIUS / this.current.scale;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / r));
    const samples = Array.from({ length: steps + 1 }, (_, i) => ({
      x: from.x + ((to.x - from.x) * i) / steps,
      y: from.y + ((to.y - from.y) * i) / steps,
    }));
    let added = false;
    for (const shape of this.tempShapes) {
      if (!shape.shape || this.eraserState.shapesToErase.has(shape.id)) continue;
      if (samples.some((p) => this.isPointInShape(p, shape, r))) {
        this.eraserState.shapesToErase.add(shape.id);
        added = true;
      }
    }
    return added;
  }

  /** A shape-tool tap: smaller than MIN_SHAPE_SIZE on screen. Freehand dots count. */
  private isTap(shape: Shapes): boolean {
    const min = MIN_SHAPE_SIZE / this.current.scale;
    switch (shape.type) {
      case "rect":
        return Math.max(Math.abs(shape.width), Math.abs(shape.height)) < min;
      case "ellipse":
        return Math.max(Math.abs(shape.rx), Math.abs(shape.ry)) * 2 < min;
      case "line":
        return Math.hypot(shape.x2 - shape.x, shape.y2 - shape.y) < min;
      default:
        return false;
    }
  }

  private findShapeAtPosition(pos: {
    x: number;
    y: number;
  }): Payload | undefined {
    // First check if any currently selected shape is at this position
    for (const selectedShape of this.selection.selectedShapes) {
      if (this.isPointInShape(pos, selectedShape)) {
        return selectedShape;
      }
    }
    // A frame's name is its handle: its inside is mostly other shapes' room.
    const named = this.frameNameAt(pos);
    if (named) return named;
    // Repeated clicks on one spot cycle through the shapes stacked there; a
    // click anywhere else starts again from the top one.
    const last = this.lastHitPos;
    this.lastHitPos = { x: pos.x, y: pos.y };
    const tol = 4 / this.current.scale;
    if (!last || Math.abs(last.x - pos.x) > tol || Math.abs(last.y - pos.y) > tol)
      this.lastSelectedShapeIndex = -1;
    // If no selected shape is at this position, find all other shapes
    const shapesAtPosition: Payload[] = [];
    for (let i = this.tempShapes.length - 1; i >= 0; i--) {
      const shape = this.tempShapes[i];
      if (!shape || !shape.shape) continue;
      if (this.selection.selectedShapes.some((s) => s.id === shape.id)) {
        continue;
      }
      if (this.isPointInShape(pos, shape)) {
        shapesAtPosition.push(shape);
      }
    }
    if (shapesAtPosition.length === 0) {
      this.lastSelectedShapeIndex = -1;
      return undefined;
    }
    const currentIndex =
      this.lastSelectedShapeIndex >= 0 &&
      this.lastSelectedShapeIndex < shapesAtPosition.length
        ? this.lastSelectedShapeIndex
        : -1;
    this.lastSelectedShapeIndex = (currentIndex + 1) % shapesAtPosition.length;
    return shapesAtPosition[this.lastSelectedShapeIndex];
  }

  // find shape at mouse position/selection,
  // to be used by findShapeAtPosition
  private isPointInShape(
    point: { x: number; y: number },
    payload: Payload,
    /** Extra reach in world units (the eraser's radius). */
    pad = 0
  ): boolean {
    if (!payload || !payload.shape) return false;
    const { shape } = payload;
    const strokeWidth = 7 + pad; // hit distance from a line or outline
    // Outlines are picked near the edge; filled shapes anywhere inside.
    const filled = this.styleOf(payload).fill !== "none" || isImage(shape);
    const edge = strokeWidth + this.styleOf(payload).strokeWidth / 2;
    // A label is part of its shape: clicking the words picks the shape.
    if (this.labelHit(shape, point)) return true;
    switch (shape.type) {
      case "rect": {
        const pts = polygonOf(shape);
        if (pts) {
          if (filled && pointInPolygon(point, pts)) return true;
          return pts.some(
            (p, i) => distToSegment(point, p, pts[(i + 1) % pts.length]!) <= edge
          );
        }
        const { x, y, w, h } = normRect(shape);
        const withinX = point.x >= x - edge && point.x <= x + w + edge;
        const withinY = point.y >= y - edge && point.y <= y + h + edge;
        if (filled && withinX && withinY) return true;
        const nearX = Math.abs(point.x - x) <= edge || Math.abs(point.x - (x + w)) <= edge;
        const nearY = Math.abs(point.y - y) <= edge || Math.abs(point.y - (y + h)) <= edge;
        return (nearX && withinY) || (nearY && withinX);
      }
      case "ellipse": {
        // Distance from the border, approximated in normalized space.
        const rx = Math.abs(shape.rx) || 1;
        const ry = Math.abs(shape.ry) || 1;
        const dx = (point.x - shape.x) / rx;
        const dy = (point.y - shape.y) / ry;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (filled && dist <= 1) return true;
        return Math.abs(dist - 1) * Math.max(rx, ry) <= edge;
      }
      case "line": {
        const dx = shape.x2 - shape.x;
        const dy = shape.y2 - shape.y;
        const length = Math.sqrt(dx * dx + dy * dy);
        // A zero-length line (an old tap) is hit near its point.
        if (length === 0) return Math.hypot(point.x - shape.x, point.y - shape.y) <= strokeWidth;
        const t = Math.max(
          0,
          Math.min(
            1,
            ((point.x - shape.x) * dx + (point.y - shape.y) * dy) /
              (length * length)
          )
        );
        const projX = shape.x + t * dx;
        const projY = shape.y + t * dy;
        return Math.hypot(point.x - projX, point.y - projY) <= strokeWidth;
      }
      case "pencil": {
        const reach = shape.highlight
          ? Math.max(strokeWidth, this.drawnWidth(payload) / 2 + pad)
          : strokeWidth;
        // A dot (a tap, or points all in one place) is hit near the point.
        const near = (p: Point) => Math.hypot(point.x - p.x, point.y - p.y) <= reach;
        if (shape.points.length === 1 && near(shape.points[0]!)) return true;
        for (let i = 1; i < shape.points.length; i++) {
          const p1 = shape.points[i - 1];
          const p2 = shape.points[i];
          if (!p1 || !p2) continue;
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const length = Math.sqrt(dx * dx + dy * dy);
          if (length === 0) {
            if (near(p1)) return true;
            continue;
          }
          const t = Math.max(
            0,
            Math.min(
              1,
              ((point.x - p1.x) * dx + (point.y - p1.y) * dy) /
                (length * length)
            )
          );
          const projX = p1.x + t * dx;
          const projY = p1.y + t * dy;
          if (Math.hypot(point.x - projX, point.y - projY) <= reach) {
            return true;
          }
        }
        return false;
      }
      case "text": {
        const b = this.getShapeBoundingBox(payload)!;
        return (
          point.x >= b.minX - pad &&
          point.x <= b.maxX + pad &&
          point.y >= b.minY - pad &&
          point.y <= b.maxY + pad
        );
      }
    }
    return false;
  }

  // cleans up all Event listeners at disconnection/return statement
  private getShapeBoundingBox(
    shape: Payload
  ): { minX: number; minY: number; maxX: number; maxY: number } | null {
    if (!shape.shape) return null;

    const s = shape.shape;
    switch (s.type) {
      case "rect": {
        const r = normRect(s);
        return { minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h };
      }
      case "ellipse":
        return {
          minX: s.x - s.rx,
          minY: s.y - s.ry,
          maxX: s.x + s.rx,
          maxY: s.y + s.ry,
        };
      case "line":
        return {
          minX: Math.min(s.x, s.x2),
          minY: Math.min(s.y, s.y2),
          maxX: Math.max(s.x, s.x2),
          maxY: Math.max(s.y, s.y2),
        };
      case "pencil":
        if (!s.points || s.points.length === 0) return null;
        let minX = Infinity,
          minY = Infinity,
          maxX = -Infinity,
          maxY = -Infinity;
        for (const p of s.points) {
          minX = Math.min(minX, p.x);
          minY = Math.min(minY, p.y);
          maxX = Math.max(maxX, p.x);
          maxY = Math.max(maxY, p.y);
        }
        return { minX, minY, maxX, maxY };
      case "text": {
        const t = this.textLayout(s);
        return { minX: s.x, minY: s.y, maxX: s.x + t.width, maxY: s.y + t.height };
      }
      default:
        return null;
    }
  }

  private getOverallBoundingBox(): {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  } | null {
    if (this.selection.selectedShapes.length === 0) {
      return null;
    }

    let overallBBox = {
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    };

    for (const shape of this.selection.selectedShapes) {
      const bbox = this.getShapeBoundingBox(shape);
      if (bbox) {
        overallBBox.minX = Math.min(overallBBox.minX, bbox.minX);
        overallBBox.minY = Math.min(overallBBox.minY, bbox.minY);
        overallBBox.maxX = Math.max(overallBBox.maxX, bbox.maxX);
        overallBBox.maxY = Math.max(overallBBox.maxY, bbox.maxY);
      }
    }

    if (!isFinite(overallBBox.minX)) {
      return null;
    }
    return overallBBox;
  }

  private isInsideSelectionBox(pos: { x: number; y: number }): boolean {
    if (!this.selection.selectedShapes.length) return false;
    const b = this.getOverallBoundingBox();
    if (!b) return false;
    const m = 10 / this.current.scale; // the dashed box sits this far out
    return pos.x >= b.minX - m && pos.x <= b.maxX + m && pos.y >= b.minY - m && pos.y <= b.maxY + m;
  }

  private getBoundingBoxResizeHandle(pos: { x: number; y: number }): string {
    const sel = this.selection.selectedShapes;
    if (sel.length === 0) return "";
    // A single line shows (and uses) its endpoint handles instead.
    if (sel.length === 1 && sel[0]!.shape.type === "line") return "";

    const overallBBox = this.getOverallBoundingBox();
    if (!overallBBox) return "";

    const handleSize = 8 / this.current.scale;
    const margin = 10 / this.current.scale;
    const x = overallBBox.minX - margin;
    const y = overallBBox.minY - margin;
    const width = overallBBox.maxX - overallBBox.minX + 2 * margin;
    const height = overallBBox.maxY - overallBBox.minY + 2 * margin;

    // Only the 8 drawn handles resize. The sides themselves don't: an
    // outlined shape is grabbed by its edge, which sits right next to them.
    const handles: [string, number, number][] = [
      ["nw", x, y],
      ["ne", x + width, y],
      ["sw", x, y + height],
      ["se", x + width, y + height],
      ["n", x + width / 2, y],
      ["s", x + width / 2, y + height],
      ["w", x, y + height / 2],
      ["e", x + width, y + height / 2],
    ];
    for (const [name, hx, hy] of handles) {
      if (Math.abs(pos.x - hx) <= handleSize && Math.abs(pos.y - hy) <= handleSize)
        return name;
    }
    return "";
  }

  private getLineResizeHandle(pos: { x: number; y: number }): string {
    const selectedShape = this.selection.selectedShapes[0];
    if (
      this.selection.selectedShapes.length !== 1 ||
      !selectedShape ||
      selectedShape.shape?.type !== "line"
    )
      return "";

    const line = selectedShape.shape as any;
    const handleSize = 10 / this.current.scale;

    if (Math.hypot(pos.x - line.x, pos.y - line.y) <= handleSize / 2)
      return "start";
    if (Math.hypot(pos.x - line.x2, pos.y - line.y2) <= handleSize / 2)
      return "end";

    return "";
  }

  private shapeBoundingBox() {
    if (
      this.selection.selectedShapes.length === 0 ||
      this.selection.isMultiSelect
    ) {
      return;
    }

    const overallBBox = this.getOverallBoundingBox();
    if (!overallBBox) {
      return;
    }

    const margin = 10 / this.current.scale;
    const x = overallBBox.minX - margin;
    const y = overallBBox.minY - margin;
    const width = overallBBox.maxX - overallBBox.minX + 2 * margin;
    const height = overallBBox.maxY - overallBBox.minY + 2 * margin;

    this.ctx.strokeStyle = selectionColor(0.9);
    this.ctx.lineWidth = 1 / this.current.scale;
    this.ctx.setLineDash([4 / this.current.scale, 2 / this.current.scale]);
    this.ctx.strokeRect(x, y, width, height);
    this.ctx.setLineDash([]);

    const selectedShape = this.selection.selectedShapes[0];
    if (
      this.selection.selectedShapes.length === 1 &&
      selectedShape &&
      selectedShape.shape?.type === "line"
    ) {
      const line = selectedShape.shape as any;
      const handleSize = 10 / this.current.scale;

      this.ctx.fillStyle = "white";
      this.ctx.strokeStyle = selectionColor(0.9);
      this.ctx.lineWidth = 1 / this.current.scale;

      // Start point handle
      this.ctx.beginPath();
      this.ctx.arc(line.x, line.y, handleSize / 2, 0, Math.PI * 2);
      this.ctx.fill();
      this.ctx.stroke();

      // End point handle
      this.ctx.beginPath();
      this.ctx.arc(line.x2, line.y2, handleSize / 2, 0, Math.PI * 2);
      this.ctx.fill();
      this.ctx.stroke();
    } else {
      // Draw resize handles for bounding box
      const handleSize = 8 / this.current.scale;
      const handles = {
        nw: { x: x, y: y },
        n: { x: x + width / 2, y: y },
        ne: { x: x + width, y: y },
        w: { x: x, y: y + height / 2 },
        e: { x: x + width, y: y + height / 2 },
        sw: { x: x, y: y + height },
        s: { x: x + width / 2, y: y + height },
        se: { x: x + width, y: y + height },
      };

      this.ctx.fillStyle = "white";
      this.ctx.strokeStyle = selectionColor(0.9);
      this.ctx.lineWidth = 1 / this.current.scale;

      for (const key in handles) {
        const pos = handles[key as keyof typeof handles];
        this.ctx.beginPath();
        this.ctx.arc(pos.x, pos.y, handleSize / 2, 0, Math.PI * 2);
        this.ctx.fill();
        this.ctx.stroke();
      }
    }
  }
  cleanup() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    clearInterval(this.outboxTick);
    window.removeEventListener("online", this.onOnline);
    for (const entry of this.images.values()) clearTimeout(entry.retry);
    this.conn.onMessage = undefined;
    this.conn.onRejoin = undefined;
    this.canvas.removeEventListener("mousedown", this.onMouseDown);
    this.canvas.removeEventListener("mousemove", this.onMouseMove);
    this.canvas.removeEventListener("mouseup", this.onMouseUp);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("mouseleave", this.onMouseLeave);
    this.canvas.removeEventListener("dblclick", this.onDoubleClick);
    document.removeEventListener("keydown", this.onKeyDown);
    document.removeEventListener("copy", this.onCopy);
    document.removeEventListener("cut", this.onCut);
    document.removeEventListener("paste", this.onPaste);
    this.canvas.removeEventListener("dragover", this.onDragOver);
    this.canvas.removeEventListener("drop", this.onDrop);
    clearInterval(this.cursorPurge);
    if (this.cursorTimer !== undefined) clearTimeout(this.cursorTimer);
    if (this.laserTimer !== undefined) clearTimeout(this.laserTimer);
    if (this.laserFrame !== undefined) cancelAnimationFrame(this.laserFrame);
    clearTimeout(this.viewportTimer);
    // Remove touch events
    this.canvas.removeEventListener("touchstart", this.onTouchStart);
    this.canvas.removeEventListener("touchmove", this.onTouchMove);
    this.canvas.removeEventListener("touchend", this.onTouchEnd);
    this.canvas.removeEventListener("touchcancel", this.onTouchEnd);
    this.commitTextEditor(); // don't lose text typed right before leaving
  }

  // --- Zoom ---

  /** Zooms to `scale`, keeping the world point under `at` (screen px) still. */
  private zoomTo(scale: number, at?: Point) {
    const s = Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE);
    const p = at ?? { x: this.canvas.width / 2, y: this.canvas.height / 2 };
    const worldX = (p.x - this.target.x) / this.target.scale;
    const worldY = (p.y - this.target.y) / this.target.scale;
    this.target.scale = s;
    this.target.x = p.x - worldX * s;
    this.target.y = p.y - worldY * s;
    this.animate();
  }

  public zoomIn(): void {
    this.stopFollowing();
    const next = ZOOM_STEPS.find((s) => s > this.target.scale + 0.001);
    this.zoomTo(next ?? MAX_SCALE);
  }

  public zoomOut(): void {
    this.stopFollowing();
    const prev = [...ZOOM_STEPS].reverse().find((s) => s < this.target.scale - 0.001);
    this.zoomTo(prev ?? MIN_SCALE);
  }

  /** Back to 100%, around the middle of the screen. */
  public resetZoom(): void {
    this.stopFollowing();
    this.zoomTo(1);
  }

  /** Frames every shape, never zooming in past 100%. Empty board: re-center. */
  public zoomToFit(): void {
    this.stopFollowing();
    const b = this.contentBounds(this.tempShapes);
    if (!b) return this.recenterCanvas();
    const w = Math.max(b.maxX - b.minX, 1);
    const h = Math.max(b.maxY - b.minY, 1);
    const scale = Math.min(
      Math.max(this.canvas.width - 2 * FIT_MARGIN, 1) / w,
      Math.max(this.canvas.height - 2 * FIT_MARGIN, 1) / h,
      1
    );
    this.target.scale = Math.max(scale, MIN_SCALE);
    this.target.x = this.canvas.width / 2 - ((b.minX + b.maxX) / 2) * this.target.scale;
    this.target.y = this.canvas.height / 2 - ((b.minY + b.maxY) / 2) * this.target.scale;
    this.animate();
  }

  /** Bounds of the given shapes in world units, strokes included. */
  private contentBounds(shapes: Payload[]) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of shapes) {
      if (s.function !== "draw" && s.function !== "move") continue;
      const b = this.getShapeBoundingBox(s);
      if (!b) continue;
      const half = this.drawnWidth(s) / 2;
      minX = Math.min(minX, b.minX - half);
      minY = Math.min(minY, b.minY - half);
      maxX = Math.max(maxX, b.maxX + half);
      maxY = Math.max(maxY, b.maxY + half);
    }
    return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
  }

  /** A shape's bounds for culling, cached for the costly kinds. */
  private cullBox(p: Payload): Extent | null {
    const s = p.shape;
    if (!s) return null;
    if (s.type !== "pencil" && s.type !== "text") return this.getShapeBoundingBox(p);
    // Checked field by field, nothing allocated: this runs per shape per frame.
    let pts: Point[] | null = null, n = 0, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, text = "";
    if (s.type === "text") {
      a = s.x; b = s.y; c = s.fontSize; text = s.text;
    } else {
      pts = s.points;
      n = pts.length;
      if (!n) return null;
      const p0 = pts[0]!, pm = pts[n >> 1]!, pz = pts[n - 1]!;
      a = p0.x; b = p0.y; c = pm.x; d = pm.y; e = pz.x; f = pz.y;
    }
    const hit = this.boundsCache.get(p);
    const k = hit?.key;
    if (k && k.shape === s && k.pts === pts && k.n === n && k.a === a && k.b === b && k.c === c && k.d === d && k.e === e && k.f === f && k.text === text)
      return hit!.box;
    const box = this.getShapeBoundingBox(p);
    this.boundsCache.set(p, { key: { shape: s, pts, n, a, b, c, d, e, f, text }, box });
    return box;
  }

  /** Whether any of the shape could show in `view` (world units). Unknown bounds: yes. */
  private onScreen(p: Payload, view: Extent): boolean {
    const b = this.cullBox(p);
    if (!b) return true;
    const pad = this.drawnWidth(p);
    return b.maxX + pad >= view.minX && b.minX - pad <= view.maxX && b.maxY + pad >= view.minY && b.minY - pad <= view.maxY;
  }

  public recenterCanvas() {
    this.stopFollowing();
    this.target.x = 0;
    this.target.y = 0;
    this.target.scale = 1;
    this.animate();
  }

  // --- Touch ---
  // One finger acts as the mouse. Two fingers pinch-zoom and pan, and cancel
  // whatever the first finger had started (a stroke or shape isn't kept).

  /** Set while two fingers are down: their spread and midpoint last frame. */
  private pinch: { dist: number; mid: Point } | null = null;
  /** After a pinch, ignore the fingers left until all of them lift. */
  private touchesSpent = false;
  /** The single finger that's acting as the mouse, if any. */
  private touchMouse: Point | null = null;

  private touchMouseEvent(type: string, p: Point) {
    this.canvas.dispatchEvent(
      new MouseEvent(type, { clientX: p.x, clientY: p.y, button: 0, bubbles: true, cancelable: true })
    );
  }

  /** Spread and midpoint (canvas px) of the first two touches. */
  private pinchOf(e: TouchEvent): { dist: number; mid: Point } | null {
    const a = e.touches[0];
    const b = e.touches[1];
    if (!a || !b) return null;
    const rect = this.canvas.getBoundingClientRect();
    return {
      dist: Math.max(Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), 1),
      mid: {
        x: (a.clientX + b.clientX) / 2 - rect.left,
        y: (a.clientY + b.clientY) / 2 - rect.top,
      },
    };
  }

  /** A second finger landed: drop what the first one started. */
  private cancelTouchGesture() {
    const at = this.touchMouse;
    this.touchMouse = null;
    if (!at) return;
    if (this.drawing.active) {
      this.drawing.active = false;
      this.pencilPoints = [];
      this.guides = [];
      this.bindHints = [];
      this.onStopInteracting();
    } else if (this.eraserState.active) {
      this.eraserState.active = false;
      this.eraserState.shapesToErase.clear();
      this.onStopInteracting();
    } else if (this.laserActive) {
      this.laserActive = false;
      this.flushLaser();
    } else {
      // Select and Hand: end where the finger is; it has barely moved.
      this.touchMouseEvent("mouseup", at);
    }
    this.render();
  }

  private onTouchStart = (e: TouchEvent) => {
    e.preventDefault();
    if (e.touches.length >= 2) {
      this.stopFollowing();
      this.cancelTouchGesture();
      this.pinch = this.pinchOf(e);
      this.touchesSpent = true;
      return;
    }
    if (this.touchesSpent) return;
    const touch = e.touches[0];
    if (!touch) return;
    this.touchMouse = { x: touch.clientX, y: touch.clientY };
    this.touchMouseEvent("mousedown", this.touchMouse);
  };

  private onTouchMove = (e: TouchEvent) => {
    e.preventDefault();
    if (this.pinch) {
      const next = this.pinchOf(e);
      if (!next) return;
      // Keep the world point under the old midpoint under the new one: the
      // spread changing zooms, the midpoint moving pans. No easing: it
      // follows the fingers.
      const scale = Math.min(
        Math.max(this.target.scale * (next.dist / this.pinch.dist), MIN_SCALE),
        MAX_SCALE
      );
      const worldX = (this.pinch.mid.x - this.target.x) / this.target.scale;
      const worldY = (this.pinch.mid.y - this.target.y) / this.target.scale;
      this.target = { scale, x: next.mid.x - worldX * scale, y: next.mid.y - worldY * scale };
      this.current = { ...this.target };
      this.pinch = next;
      this.render();
      return;
    }
    if (this.touchesSpent || !this.touchMouse) return;
    const touch = e.touches[0];
    if (!touch) return;
    this.touchMouse = { x: touch.clientX, y: touch.clientY };
    this.touchMouseEvent("mousemove", this.touchMouse);
  };

  private onTouchEnd = (e: TouchEvent) => {
    e.preventDefault();
    if (e.touches.length < 2) this.pinch = null;
    if (e.touches.length === 0) this.touchesSpent = false;
    if (!this.touchMouse) return;
    const lift = e.changedTouches[0];
    this.touchMouseEvent("mouseup", lift ? { x: lift.clientX, y: lift.clientY } : this.touchMouse);
    this.touchMouse = null;
  };
}
