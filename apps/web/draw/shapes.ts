// What a shape is and where: plain functions of a shape's data.
import { FRAME_TAG_GAP, FRAME_TAG_H, LABEL_PAD } from "./constants";
import { type Box, normRect } from "./geometry";
import { LEGACY_STYLE, type Payload, type Shapes, type ShapeStyle } from "./http";

// filter/processing for init
export function processShapes(shapes: Payload[] = []): Payload[] {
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

export function styleOf(payload: Payload): ShapeStyle {
  const color = payload.color ?? LEGACY_STYLE.color;
  return {
    color,
    strokeWidth: payload.strokeWidth ?? LEGACY_STYLE.strokeWidth,
    fill: payload.fill ?? LEGACY_STYLE.fill,
    // Shapes filled before fill colours existed follow their stroke.
    fillColor: payload.fillColor ?? color,
  };
}

export function getShapePosition(payload: Payload): { x: number; y: number } {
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

export function updateShapePosition(shape: Payload, pos: { x: number; y: number }) {
  const { shape: s } = shape;
  const current = getShapePosition(shape);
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

export function calculateShapeOffset(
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

/** Where a rect/ellipse's label may go, in world units. */
export function labelBox(shape: Shapes): Box | null {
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

// cursor style
export function getCursorForHandle(handle: string): string {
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
