// Colours, and small helpers for drawing.

// One accent for everything selection-related (halo, marquee, bounding box,
// handles). Shapes are never recolored, so their own color stays visible.
export const SELECTION_RGB = "124, 156, 255";
export const selectionColor = (alpha: number) => `rgba(${SELECTION_RGB}, ${alpha})`;

// "Solid" is the fill colour mixed into the canvas colour: opaque (it covers
// what's behind) yet darker than an outline of the same colour, so edges read.
export const CANVAS_RGB = [0x17, 0x16, 0x1b];
export const SOLID_FILL_STRENGTH = 0.35;
export function solidFillColor(color: string): string {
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
export function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const highlightWidth = (strokeWidth: number) => strokeWidth * 3 + 10;

/** A small turn for a note's tape, steady per note: -4° to 4°. */
export function tapeAngle(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return (((Math.abs(h) % 81) - 40) / 10) * (Math.PI / 180);
}

export const CURSOR_COLORS = [
  "#FF6B6B", "#FFA94D", "#FCC419", "#51CF66",
  "#22B8CF", "#4DABF7", "#9775FA", "#F06595",
];
// Stable per user, so someone keeps their color across reloads.
export function cursorColorIndex(userId: string) {
  let h = 0;
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h) % CURSOR_COLORS.length;
}
