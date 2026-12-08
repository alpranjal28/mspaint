// The shapes of Game's own state.
import { type Payload, type Shapes } from "./http";

export interface SelectionState {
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

export interface TextEditor {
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

export interface Guide {
  axis: "x" | "y"; // "x": a vertical line at x = at
  at: number;
  from: number;
  to: number;
}

export interface LaserPoint {
  x: number; // world coordinates
  y: number;
  t: number; // performance.now() when drawn (or received)
  start?: boolean; // first point of a new stroke: not joined to the previous
}

// Live cursors of other people in the room.
export interface RemoteCursor {
  x: number; // world coordinates
  y: number;
  username: string;
  color: string;
  lastSeen: number;
}

/** What part of the canvas someone is looking at (screen px, like `current`). */
export type Viewport = { x: number; y: number; scale: number; width: number; height: number };
/** Someone else in the room (one entry per tab), for the presence list. */
export interface Peer {
  userId: string;
  username: string;
  color: string;
  viewport: Viewport | null;
}

/** What a cached pencil/text extent depends on: the objects, and points or text that move in place. */
export type Fingerprint = { shape: unknown; pts: unknown; n: number; a: number; b: number; c: number; d: number; e: number; f: number; text: string };
