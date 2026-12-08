// What kind of shape a payload is, and what that kind can do.
import { type Payload, type Shapes } from "./http";

export type Labelled = { label?: string };
export const canHaveLabel = (s: Shapes) => (s.type === "rect" && s.kind !== "image") || s.type === "ellipse";

export const isFillable = (shape: Shapes) => (shape.type === "rect" && shape.kind !== "image") || shape.type === "ellipse";

export type LineShape = Extract<Shapes, { type: "line" }>;
export type RectShape = Extract<Shapes, { type: "rect" }>;

export const isSticky = (s: Shapes) => s.type === "rect" && s.kind === "sticky";

export const newGroupId = () => `g${Math.random().toString(36).slice(2, 12)}`;

export const isImage = (s: Shapes) => s.type === "rect" && s.kind === "image";

export const isFrame = (s: Shapes) => s.type === "rect" && s.kind === "frame";

/** "Frame 2" before "Frame 10": the order frames are presented in. */
export const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const frameName = (p: Payload) => ((p.shape as RectShape).label ?? "").trim() || "Frame";
