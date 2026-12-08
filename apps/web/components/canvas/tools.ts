import {
  ArrowUpRight,
  Circle,
  Diamond,
  Eraser,
  Frame,
  Hand,
  Highlighter,
  type LucideIcon,
  MessageCircle,
  Minus,
  MousePointer2,
  Pencil,
  Square,
  SquareRoundCorner,
  StickyNote,
  Triangle,
  Type,
  WandSparkles,
} from "lucide-react";

export enum Tools {
  Rect = "rect",
  Ellipse = "ellipse",
  Pencil = "pencil",
  Highlighter = "highlighter",
  Line = "line",
  Interact = "interact",
  Eraser = "eraser",
  Hand = "hand",
  Text = "text",
  Arrow = "arrow",
  RoundRect = "roundrect",
  Diamond = "diamond",
  Triangle = "triangle",
  Laser = "laser",
  Sticky = "sticky",
  Frame = "frame",
  Comment = "comment",
}

export type ToolDef = { tool: Tools; label: string; icon: LucideIcon; shortcut: string };

export const NAV_TOOLS: ToolDef[] = [
  { tool: Tools.Hand, label: "Hand", icon: Hand, shortcut: "H" },
  { tool: Tools.Interact, label: "Select", icon: MousePointer2, shortcut: "V" },
];
export const DRAW_TOOLS: ToolDef[] = [
  { tool: Tools.Text, label: "Text", icon: Type, shortcut: "T" },
  { tool: Tools.Sticky, label: "Sticky note", icon: StickyNote, shortcut: "N" },
  { tool: Tools.Line, label: "Line", icon: Minus, shortcut: "L" },
  { tool: Tools.Arrow, label: "Arrow", icon: ArrowUpRight, shortcut: "A" },
  { tool: Tools.Pencil, label: "Pencil", icon: Pencil, shortcut: "P" },
  { tool: Tools.Highlighter, label: "Highlighter", icon: Highlighter, shortcut: "M" },
  { tool: Tools.Laser, label: "Laser", icon: WandSparkles, shortcut: "K" },
  { tool: Tools.Comment, label: "Comment", icon: MessageCircle, shortcut: "C" },
];
export const SHAPE_TOOLS: ToolDef[] = [
  { tool: Tools.Rect, label: "Rectangle", icon: Square, shortcut: "R" },
  { tool: Tools.RoundRect, label: "Rounded", icon: SquareRoundCorner, shortcut: "U" },
  { tool: Tools.Ellipse, label: "Ellipse", icon: Circle, shortcut: "O" },
  { tool: Tools.Diamond, label: "Diamond", icon: Diamond, shortcut: "D" },
  { tool: Tools.Triangle, label: "Triangle", icon: Triangle, shortcut: "G" },
  { tool: Tools.Frame, label: "Frame", icon: Frame, shortcut: "F" },
];
export const SHAPE_TOOL_SET = new Set(SHAPE_TOOLS.map((d) => d.tool));

/**
 * Tools of one family share a slot in the bar: it shows the last one used,
 * and a menu holds the rest. Shortcuts still pick any of them directly.
 */
export type ToolGroupDef = { id: string; label: string; tools: ToolDef[] };
export type ToolItem = ToolDef | ToolGroupDef;
export const isGroup = (i: ToolItem): i is ToolGroupDef => "tools" in i;
export const pick = (defs: ToolDef[], ...tools: Tools[]) => tools.map((t) => defs.find((d) => d.tool === t)!);
export const DRAW_ITEMS: ToolItem[] = [
  ...pick(DRAW_TOOLS, Tools.Text, Tools.Sticky),
  { id: "lines", label: "Lines", tools: pick(DRAW_TOOLS, Tools.Line, Tools.Arrow) },
  { id: "pens", label: "Pens", tools: pick(DRAW_TOOLS, Tools.Pencil, Tools.Highlighter) },
  ...pick(DRAW_TOOLS, Tools.Laser, Tools.Comment),
];
// The two shapes used most have their own buttons; the third slot holds the rest.
export const SHAPE_ITEMS: ToolItem[] = [
  ...pick(SHAPE_TOOLS, Tools.Rect, Tools.Ellipse),
  { id: "shapes", label: "Shapes", tools: pick(SHAPE_TOOLS, Tools.RoundRect, Tools.Diamond, Tools.Triangle) },
  ...pick(SHAPE_TOOLS, Tools.Frame),
];
export const GROUP_OF = new Map(
  [...DRAW_ITEMS, ...SHAPE_ITEMS].filter(isGroup).flatMap((g) => g.tools.map((d) => [d.tool, g.id] as const))
);
export const ERASE_TOOLS: ToolDef[] = [
  { tool: Tools.Eraser, label: "Eraser", icon: Eraser, shortcut: "E" },
];

export const TOOL_BY_KEY = new Map(
  [...NAV_TOOLS, ...DRAW_TOOLS, ...SHAPE_TOOLS, ...ERASE_TOOLS].map((d) => [
    d.shortcut.toLowerCase(),
    d.tool,
  ])
);

// What a view-only member gets: look around, and point.
// Commenting doesn't change the drawing: viewers may.
export const VIEW_TOOLS = new Set<Tools>([Tools.Hand, Tools.Laser, Tools.Comment]);
