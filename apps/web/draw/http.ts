import { authedRequest } from "../src/lib/auth";

// shapes
/**
 * Rectangles, plus shapes drawn inside a rectangle's box. A variant is a `kind`
 * rather than a new `type` so moving, resizing and syncing are shared, and an
 * older client still draws something sensible (a plain rectangle).
 */
/**
 * "frame": a named area (the label is its name) to export or present on its
 * own. Drawn under everything, with the name above its top-left corner.
 * "sticky": a sticky note. An opaque square in `fillColor` with dark text (the
 * label); its fill style and line colour don't apply.
 * "image": a picture (`imageId`, stored by the HTTP API) stretched to the
 * box. No label, no fill, no outline. Old clients draw an empty rectangle.
 */
export type RectKind = "rounded" | "diamond" | "triangle" | "sticky" | "frame" | "image";
interface RectProps {
  type: "rect";
  x: number;
  y: number;
  width: number; // may be negative on old data: use normalized bounds
  height: number;
  kind?: RectKind;
  /**
   * Text inside the shape: centred, wrapped to the shape and shrunk to fit.
   * It lives in the shape, so it moves, resizes and syncs with it. Old
   * clients ignore it.
   */
  label?: string;
  /** kind "image": the picture, by its id in the room (GET /room/:roomId/images/:id). */
  imageId?: string;
}
interface EllipseProps {
  type: "ellipse";
  x: number;
  y: number;
  rx: number;
  ry: number;
  /**
   * Text inside the shape (see RectProps.label).
   */
  label?: string;
}
interface LineProps {
  type: "line";
  x: number;
  y: number;
  x2: number;
  y2: number;
  /** Draw an arrowhead at (x2, y2). Old clients ignore it and draw a plain line. */
  arrowEnd?: boolean;
  /**
   * Connector ends: the id of the shape each end is attached to. The stored
   * coordinates are the last computed ones, so old clients draw a plain line.
   */
  startBind?: string;
  endBind?: string;
}
interface PencilProps {
  type: "pencil";
  points: { x: number; y: number }[];
  /** Highlighter: wide and see-through. Old clients draw a normal pencil line. */
  highlight?: boolean;
}
export interface TextProps {
  type: "text";
  x: number;
  y: number;
  text: string;
  fontSize: number;
}
export type Shapes =
  | RectProps
  | EllipseProps
  | LineProps
  | PencilProps
  | TextProps;
export interface Payload {
  id: string;
  function: "draw" | "erase" | "move";
  shape: Shapes;
  /** Stroke (and text) color. Missing on shapes drawn before styling existed. */
  color?: string;
  /** Stroke width in canvas units. Missing on shapes drawn before styling existed. */
  strokeWidth?: number;
  /** Interior of rect/ellipse shapes. Missing means no fill. */
  fill?: FillStyle;
  /** Fill colour. Missing means the fill follows the stroke colour. */
  fillColor?: string;
  /**
   * Stacking order: higher draws on top. Missing means 0; ties keep load
   * order. New shapes get one above the current top.
   */
  z?: number;
  /**
   * Shapes sharing a group id select and move as one (Ctrl+G). Missing: not
   * grouped. Old clients ignore it, and keep it when they save the shape.
   */
  group?: string;
  timestamp: number;
}

/**
 * "rough" is a hand-drawn hachure. "scribble" was its predecessor: still read
 * from stored shapes and drawn as rough, but no longer offered. Older clients
 * draw an unknown fill as hatch.
 */
export type FillStyle = "none" | "solid" | "hatch" | "rough" | "scribble";

export interface ShapeStyle {
  color: string;
  strokeWidth: number;
  fill: FillStyle;
  fillColor: string;
}

// Shapes saved before styling existed render exactly as they used to.
export const LEGACY_STYLE: ShapeStyle = {
  color: "#FFFFFF",
  strokeWidth: 1.5,
  fill: "none",
  fillColor: "#FFFFFF",
};

// actions
export type ActionType = "draw" | "erase" | "move";
export interface Command {
  execute(): void;
  undo(): void;
}
export interface DrawAction {
  type: "draw";
  payload: Payload;
}
export interface EraseAction {
  type: "erase";
  payload: Payload;
}
export interface MoveAction {
  type: "move";
  payload: Payload;
  oldPosition: {
    x: number;
    y: number;
  };
  newPosition: {
    x: number;
    y: number;
  };
}
export interface StyleAction {
  type: "style";
  payload: Payload;
  oldStyle: ShapeStyle;
  newStyle: ShapeStyle;
}
/** Whole-shape snapshot: resizes and text edits change more than position. */
export interface UpdateAction {
  type: "update";
  payload: Payload;
  before: Shapes;
  after: Shapes;
}
/** Bring to front / send to back. */
export interface OrderAction {
  type: "order";
  payload: Payload;
  before: number;
  after: number;
}
/** Group or ungroup: a shape's group id before and after (undefined: none). */
export interface RegroupAction {
  type: "regroup";
  payload: Payload;
  before?: string;
  after?: string;
}
/** Several actions that undo and redo as one step (a multi-shape move, a paste). */
export interface BatchAction {
  type: "batch";
  actions: Action[];
}
export type Action =
  | RegroupAction
  | BatchAction
  | DrawAction
  | EraseAction
  | MoveAction
  | StyleAction
  | UpdateAction
  | OrderAction;

/** Stored payloads that parse and look like shapes; anything else is dropped. */
export function parseStored(messages: string[]): Payload[] {
  const out: Payload[] = [];
  for (const m of messages) {
    let item: any;
    try {
      item = JSON.parse(m);
    } catch {
      continue;
    }
    if (
      item &&
      typeof item === "object" &&
      item.id &&
      (item.function === "draw" || item.function === "move") &&
      item.shape &&
      item.shape.type
    )
      out.push(item as Payload);
  }
  return out;
}

/**
 * Loads the room's live shapes a page at a time (`GET /room/:id/shapes`),
 * handing each page to `onPage` as it arrives so a big room starts drawing
 * at once. Resolves with them all; throws if a page fails.
 */
export async function loadShapes(
  roomId: number,
  onPage?: (page: Payload[]) => void,
  /** Checked between pages: true stops the load (the canvas went away). */
  cancelled?: () => boolean
): Promise<Payload[]> {
  const all: Payload[] = [];
  let after = 0;
  for (;;) {
    if (cancelled?.()) return all;
    // 401s are refreshed/redirected inside authedRequest.
    const data = await authedRequest<{ shapes: string[]; next: number | null }>({
      method: "GET",
      url: `/room/${roomId}/shapes?after=${after}`,
    });
    const page = parseStored(data.shapes);
    all.push(...page);
    onPage?.(page);
    if (data.next === null) return all;
    after = data.next;
  }
}

// --- Comments ---

/** A comment pinned to a shape. A thread is a root (parentId null) and its replies. */
export interface RoomComment {
  id: string;
  shapeId: string;
  parentId: string | null;
  body: string;
  author: { id: string; username: string };
  createdAt: string;
  /** On a thread's root only. */
  resolved: boolean;
  resolvedBy: string | null;
  resolvedAt: string | null;
  /** People @mentioned (room members), by id: usernames aren't unique. */
  mentions?: Person[];
}

export type Person = { id: string; username: string };

/** A room's comments, oldest first, and who's asking (for delete rights). Throws on failure. */
export function fetchComments(roomId: number) {
  return authedRequest<{
    comments: RoomComment[];
    me: { id: string; owner: boolean };
    /** Who can be @mentioned: the owner and approved members. */
    people: Person[];
    /** Comments mentioning me that I haven't seen. */
    unread: string[];
  }>({
    method: "GET",
    url: `/room/${roomId}/comments`,
  });
}

/** Marks my @mentions in these comments (or all, in this room) as seen. */
export function markMentionsRead(roomId: number, commentIds?: string[]) {
  return authedRequest<{ unread: string[] }>({
    method: "POST",
    url: `/room/${roomId}/mentions/read`,
    data: commentIds ? { commentIds } : {},
  });
}

/** An image as stored: its id, and its size in pixels as the server read it. */
export type StoredImage = { id: string; mime: string; width: number; height: number };

/**
 * An upload that failed. `retry`: worth trying again (no answer, a server
 * error, too many at once: after `waitMs`); otherwise the server refused it
 * (too big, not an image, a viewer) and `message` says why.
 */
export class UploadError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
    readonly waitMs = 0
  ) {
    super(message);
  }
}

/**
 * Stores a picture in the room: as `imageId` (client-made, so re-sending is
 * safe), or under a new id. Throws UploadError.
 */
export async function uploadImage(roomId: number, file: Blob, imageId?: string): Promise<StoredImage> {
  try {
    return await authedRequest<StoredImage>({
      method: imageId ? "PUT" : "POST",
      url: `/room/${roomId}/images${imageId ? `/${imageId}` : ""}`,
      data: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
    });
  } catch (err) {
    const status = statusOf(err);
    const retryAfter = Number((err as { response?: { headers?: Record<string, string> } })?.response?.headers?.["retry-after"]);
    const retry = status === null || status >= 500 || status === 429;
    throw new UploadError(
      messageOf(err) ?? "The image couldn't be saved",
      retry,
      status === 429 && Number.isFinite(retryAfter) ? retryAfter * 1000 : 0
    );
  }
}

/** A room's picture, as a blob. Throws; statusOf() tells a 404 (not uploaded yet, or gone) apart. */
export function fetchImage(roomId: number, imageId: string): Promise<Blob> {
  return authedRequest<Blob>({ method: "GET", url: `/room/${roomId}/images/${imageId}`, responseType: "blob" });
}

/** The HTTP status of a failed request, or null when there was no answer (offline). */
export function statusOf(err: unknown): number | null {
  return (err as { response?: { status?: number } })?.response?.status ?? null;
}

/** The API's `{ message }`, from a failed request, if it sent one. */
function messageOf(err: unknown): string | null {
  const data = (err as { response?: { data?: { message?: unknown } } })?.response?.data;
  return typeof data?.message === "string" ? data.message : null;
}
