// Copy and paste: shapes go on the clipboard as tagged JSON text, so they
// paste into any room, in any tab (and are plain text everywhere else).
import { type Payload } from "./http";

export const CLIPBOARD_TYPE = "draw.app/shapes";
/** A paste is someone else's text: at most this many shapes, and this much text. */
export const PASTE_MAX_SHAPES = 2000;
export const PASTE_MAX_TEXT = 10_000;

/**
 * Shapes from clipboard text, and the room they were copied in (missing on
 * copies from before images), or null if it isn't ours. Checked: it may
 * come from anywhere.
 */
export function readClipboardShapes(text: string): { shapes: Payload[]; room?: number } | null {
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

export const isTypingIn = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
};
