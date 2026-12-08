import { authedRequest } from "../src/lib/auth";

// shapes
/**
 * Rectangles, plus shapes drawn inside a rectangle's box. A variant is a `kind`
 * rather than a new `type` so moving, resizing and syncing are shared, and an
 * older client still draws something sensible (a plain rectangle).
 */
export type RectKind = "rounded" | "diamond" | "triangle";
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
export type Action =
  | DrawAction
  | EraseAction
  | MoveAction
  | StyleAction
  | UpdateAction
  | OrderAction;

/** The room's shapes. Never fails: an error gives an empty list. */
export default async function getExistingShapes(roomId: number): Promise<Payload[]> {
  try {
    return await fetchShapes(roomId);
  } catch (error: any) {
    console.log("Error fetching shapes:", error);
    return [];
  }
}

/** The room's shapes, or a thrown error: for resyncs, where "empty" and "failed" differ. */
export async function fetchShapes(roomId: number): Promise<Payload[]> {
  // 401s are refreshed/redirected inside authedRequest.
  const data = await authedRequest<{ messages: any[] }>({
    method: "GET",
    url: `/room/${roomId}`,
  });

  const erasedDataFilter = data.messages.filter(
    (message: any) => message.erased !== true
  );
  const newdata = erasedDataFilter.map((message: any) =>
    JSON.parse(message.message)
  );

  // const data = res.data.messages.map((message: any) => JSON.parse(message.message));
  // console.log("raw data from server/db", data);

  const validPayloads = newdata.filter((item: any) => {
    return (
      // validation
      item &&
      typeof item === "object" &&
      item.function &&
      (item.function === "draw" ||
        item.function === "erase" ||
        item.function === "move") &&
      item.id &&
      (item.function === "erase" ||
        (item.function === "move" && item.shape) ||
        (item.shape && item.shape.type))
    );
  });

  return validPayloads as Payload[];
}
