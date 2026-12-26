import { useState } from "react";
import { type FillStyle } from "../../draw/http";
import { Divider } from "./controls";
import { boardColor } from "../../draw/paint";
import { useTheme } from "../../src/lib/theme";
import { PANEL } from "./styles";

// Stored as is, whatever the theme: light enough to read on the dark canvas,
// and drawn darker on the light one (boardColor).
export const PALETTE = [
  { name: "White", value: "#FFFFFF" },
  { name: "Red", value: "#FF6B6B" },
  { name: "Orange", value: "#FFA94D" },
  { name: "Yellow", value: "#FFD43B" },
  { name: "Green", value: "#51CF66" },
  { name: "Blue", value: "#4DABF7" },
  { name: "Violet", value: "#B197FC" },
  { name: "Gray", value: "#868E96" },
];
export const WIDTHS = [
  { name: "Thin", value: 2 },
  { name: "Medium", value: 4 },
  { name: "Bold", value: 8 },
];
export const FILLS: { name: string; value: FillStyle }[] = [
  { name: "No fill", value: "none" },
  { name: "Solid fill", value: "solid" },
  { name: "Hatched fill", value: "hatch" },
  { name: "Rough fill", value: "rough" },
];

/** A small preview of a fill style: outline in `color`, interior in `fillColor`. */
export function FillSwatch({
  fill,
  color,
  fillColor = color,
}: {
  fill: FillStyle;
  color: string;
  fillColor?: string;
}) {
  const background =
    fill === "solid"
      ? { backgroundColor: `color-mix(in srgb, ${fillColor} 45%, transparent)` }
      : fill === "hatch"
        ? {
            backgroundImage: `repeating-linear-gradient(-45deg, ${fillColor} 0 1.5px, transparent 1.5px 4.5px)`,
          }
        : {};
  return (
    <span
      className="relative h-5 w-5 overflow-hidden rounded-[5px] border-2"
      style={{ borderColor: color, ...background }}
    >
      {(fill === "rough" || fill === "scribble") && (
        <svg viewBox="0 0 16 16" className="absolute inset-0 h-full w-full" aria-hidden>
          {/* Doubled, slightly bowed slanted strokes: a sketched hachure. */}
          <path
            d="M-2 7 Q3 2.5 7 -2 M-1.5 8 Q3.5 3 7.5 -1.5 M-2 14 Q6 7 14 -2 M-1 14.8 Q6.5 7.5 14.5 -1 M4 18 Q11 11 18 4 M4.8 18.4 Q11.5 11.5 18.5 4.6"
            fill="none"
            stroke={fillColor}
            strokeWidth="1"
            strokeLinecap="round"
          />
        </svg>
      )}
      {fill === "none" && (
        <span
          className="absolute left-1/2 top-1/2 h-[2px] w-[140%] -translate-x-1/2 -translate-y-1/2 -rotate-45"
          style={{ backgroundColor: color }}
        />
      )}
    </span>
  );
}

export type ColorTarget = "stroke" | "fill";

/** Colours a note can be: all light enough for its dark text. */
export const NOTE_COLORS = PALETTE.filter((c) => c.name !== "Gray");

/** With the sticky-note tool: just the colour of the next note. */
export function NoteColorPanel({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className={`${PANEL} flex-col`} role="radiogroup" aria-label="Note colour">
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {NOTE_COLORS.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            onClick={() => onChange(c.value)}
            title={`${c.name} note`}
            aria-label={`${c.name} note`}
            aria-checked={value === c.value}
            className={`grid h-8 w-8 place-items-center rounded-lg transition-colors ${
              value === c.value ? "bg-chalk/15" : "hover:bg-chalk/10"
            }`}
          >
            <span
              className={`h-5 w-5 rounded-[3px] border border-chalk/15 ${
                value === c.value ? "ring-2 ring-mark-sun ring-offset-2 ring-offset-panel" : ""
              }`}
              style={{ backgroundColor: c.value }}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

// Two to a row on phones and short windows, so the whole panel fits between
// the bars; one to a row where there's height for it.
const ROWS = "grid w-full shrink-0 grid-cols-2 gap-1 sm:tall:grid-cols-1";

export function StylePanel({
  color,
  strokeWidth,
  fill,
  fillColor,
  showFill,
  onColor,
  onWidth,
  onFill,
  onFillColor,
}: {
  color: string;
  strokeWidth: number;
  fill: FillStyle;
  fillColor: string;
  showFill: boolean;
  onColor: (c: string) => void;
  onWidth: (w: number) => void;
  onFill: (f: FillStyle) => void;
  onFillColor: (c: string) => void;
}) {
  const [picked, setPicked] = useState<ColorTarget>("stroke");
  const { theme } = useTheme();
  const shown = (c: string) => boardColor(c, theme);
  // The default colour is white on the dark board, ink on the light one.
  const nameOf = (c: { name: string; value: string }) => (c.name === "White" && theme === "light" ? "Black" : c.name);
  // Tools without a fill (pencil, line, text) only ever colour the line.
  const target: ColorTarget = showFill ? picked : "stroke";
  const current = target === "fill" ? fillColor : color;
  const pick = target === "fill" ? onFillColor : onColor;
  const targets: { value: ColorTarget; name: string }[] = [
    { value: "stroke", name: "Line colour" },
    { value: "fill", name: "Fill colour" },
  ];

  return (
    <div className={`${PANEL} flex-col`} role="group" aria-label="Stroke style">
      {showFill && (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-1" role="radiogroup" aria-label="Colour applies to">
            {targets.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={target === t.value}
                onClick={() => setPicked(t.value)}
                title={t.name}
                aria-label={t.name}
                className={`grid h-8 w-8 place-items-center rounded-lg transition-colors ${
                  target === t.value ? "bg-sun" : "hover:bg-chalk/10"
                }`}
              >
                {t.value === "stroke" ? (
                  <span
                    className="h-5 w-5 rounded-full border-[3px]"
                    style={{ borderColor: target === t.value ? "#1B1A1F" : shown(color) }}
                  />
                ) : (
                  <span
                    className="h-5 w-5 rounded-[5px] border-2"
                    style={{
                      borderColor: target === t.value ? "#1B1A1F" : "transparent",
                      backgroundColor: shown(fillColor),
                    }}
                  />
                )}
              </button>
            ))}
          </div>
          <Divider vertical />
        </>
      )}
      <div className="grid shrink-0 grid-cols-2 gap-1">
        {PALETTE.map((c) => (
          <button
            key={c.value}
            type="button"
            onClick={() => pick(c.value)}
            title={nameOf(c)}
            aria-label={`${nameOf(c)} ${target === "fill" ? "fill" : "stroke"}`}
            aria-pressed={current === c.value}
            className={`grid h-8 w-8 place-items-center rounded-lg transition-colors ${
              current === c.value ? "bg-chalk/15" : "hover:bg-chalk/10"
            }`}
          >
            <span
              className={`h-5 w-5 ${target === "fill" ? "rounded-[5px]" : "rounded-full"} ${
                current === c.value ? "ring-2 ring-mark-sun ring-offset-2 ring-offset-panel" : ""
              }`}
              style={{ backgroundColor: shown(c.value) }}
            />
          </button>
        ))}
      </div>
      <Divider vertical />
      <div className={ROWS}>
        {WIDTHS.map((w, i) => (
          <button
            key={w.value}
            type="button"
            onClick={() => onWidth(w.value)}
            title={w.name}
            aria-label={`${w.name} stroke`}
            aria-pressed={strokeWidth === w.value}
            className={`grid h-8 place-items-center rounded-lg ${i === WIDTHS.length - 1 ? "col-span-2 sm:tall:col-span-1" : ""} ${
              strokeWidth === w.value ? "bg-sun" : "hover:bg-chalk/10"
            }`}
          >
            <span
              className="w-5 rounded-full"
              style={{
                height: Math.max(2, w.value * 0.75),
                backgroundColor: strokeWidth === w.value ? "#1B1A1F" : shown(color),
              }}
            />
          </button>
        ))}
      </div>
      {showFill && (
        <>
          <Divider vertical />
          <div className={ROWS}>
            {FILLS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => onFill(f.value)}
                title={f.name}
                aria-label={f.name}
                aria-pressed={fill === f.value}
                className={`grid h-8 place-items-center rounded-lg ${
                  fill === f.value ? "bg-sun" : "hover:bg-chalk/10"
                }`}
              >
                {fill === f.value ? (
                  <FillSwatch fill={f.value} color="#1B1A1F" />
                ) : (
                  <FillSwatch fill={f.value} color={shown(color)} fillColor={shown(fillColor)} />
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
