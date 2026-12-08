// Plain geometry.
import { type RectKind } from "./http";

export type Box = { x: number; y: number; w: number; h: number };

export type Point = { x: number; y: number };

/** A rect's box with positive width/height (old data may be negative). */
export function normRect(s: { x: number; y: number; width: number; height: number }) {
  return {
    x: Math.min(s.x, s.x + s.width),
    y: Math.min(s.y, s.y + s.height),
    w: Math.abs(s.width),
    h: Math.abs(s.height),
  };
}

/** Corner points of the polygon variants, inside their box. */
export function polygonOf(s: {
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
export function cornerRadius(w: number, h: number) {
  return Math.min(Math.min(w, h) / 4, 32);
}

export function distToSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2
    ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
    : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function pointInPolygon(p: Point, pts: Point[]) {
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

/** World-space extent: min and max corners. */
export type Extent = { minX: number; minY: number; maxX: number; maxY: number };
