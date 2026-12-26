// Colours, and small helpers for drawing.

import { type Theme } from "../src/lib/theme";

/** What each theme draws with. `canvas` and `chalk` match --board and --chalk in globals.css. */
const THEMES: Record<Theme, { canvas: number[]; chalk: string; selection: string; solid: number; laserCore: string; noteShadow: number }> = {
  dark: { canvas: [0x17, 0x16, 0x1b], chalk: "255, 255, 255", selection: "124, 156, 255", solid: 0.35, laserCore: "255, 214, 214", noteShadow: 0.4 },
  light: { canvas: [0xf5, 0xf0, 0xe6], chalk: "27, 26, 31", selection: "47, 91, 255", solid: 0.22, laserCore: "214, 30, 30", noteShadow: 0.22 },
};
export const canvasColor = (theme: Theme) => `rgb(${THEMES[theme].canvas.join(",")})`;
/** Faint lines, names and tints that belong to the board, not to a shape. */
export const chalkColor = (theme: Theme, alpha: number) => `rgba(${THEMES[theme].chalk}, ${alpha})`;
// One accent for everything selection-related (halo, marquee, bounding box,
// handles), so a shape's own colour stays visible.
export const selectionColor = (theme: Theme, alpha: number) => `rgba(${THEMES[theme].selection}, ${alpha})`;
export const laserCore = (theme: Theme) => THEMES[theme].laserCore;
export const noteShadow = (theme: Theme) => `rgba(0, 0, 0, ${THEMES[theme].noteShadow})`;

const channels = (color: string): number[] | null => {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** The palette on the light board: the same hues, dark enough to read (4.5:1). */
const ON_LIGHT = new Map([
  ["#FFFFFF", "#1B1A1F"],
  ["#FF6B6B", "#CC2838"],
  ["#FFA94D", "#C2410C"],
  ["#FFD43B", "#8F6400"],
  ["#51CF66", "#287D3A"],
  ["#4DABF7", "#1A6AB8"],
  ["#B197FC", "#6741D9"],
  ["#868E96", "#5C636A"],
]);
const luminance = (rgb: number[]) => {
  const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

/**
 * How a stored colour is drawn. Shapes keep the colour they were given, the
 * dark board's, so people on either theme share a room; the light board
 * draws it darker, and white as ink. Never store the result.
 */
export function boardColor(color: string, theme: Theme): string {
  if (theme === "dark") return color;
  const key = color.toUpperCase();
  const known = ON_LIGHT.get(key);
  if (known) return known;
  // Not from the palette (older or imported): darken it until it reads.
  let rgb = channels(color);
  if (!rgb) return color;
  const paper = luminance(THEMES.light.canvas) + 0.05;
  while (paper / (luminance(rgb) + 0.05) < 4.5) rgb = rgb.map((c) => c * 0.92);
  const drawn = `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
  if (ON_LIGHT.size < 500) ON_LIGHT.set(key, drawn);
  return drawn;
}

// "Solid" is the fill colour mixed into the canvas colour: opaque (it covers
// what's behind) yet softer than an outline of the same colour, so edges read.
export function solidFillColor(color: string, theme: Theme): string {
  const rgb = channels(color);
  if (!rgb) return color;
  const { canvas, solid } = THEMES[theme];
  return `rgb(${rgb.map((c, i) => Math.round(canvas[i]! + (c - canvas[i]!) * solid)).join(", ")})`;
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
