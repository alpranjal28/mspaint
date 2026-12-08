// Drawing helpers that need only a context: the canvas, an export canvas,
// or an SvgContext.
import { cornerRadius, normRect, polygonOf } from "./geometry";
import { type Shapes } from "./http";
import { seededRandom } from "./paint";

/** Puts a rect-family or ellipse outline in the current path. */
export function traceShape(ctx: CanvasRenderingContext2D, shape: Shapes) {
  ctx.beginPath();
  if (shape.type === "ellipse") {
    ctx.ellipse(shape.x, shape.y, Math.abs(shape.rx), Math.abs(shape.ry), 0, 0, Math.PI * 2);
    return;
  }
  if (shape.type !== "rect") return;
  const pts = polygonOf(shape);
  if (pts) {
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    return;
  }
  const { x, y, w, h } = normRect(shape);
  if (shape.kind === "rounded") ctx.roundRect(x, y, w, h, cornerRadius(w, h));
  else ctx.rect(x, y, w, h);
}

/** A strip of frosted tape centred on (cx, cy), with torn short ends. */
export function drawTape(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, angle: number) {
  const teeth = 4;
  const jag = Math.min(3, h / 6);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(-w / 2, -h / 2);
  ctx.lineTo(w / 2, -h / 2);
  for (let i = 1; i <= teeth; i++) ctx.lineTo(w / 2 + (i % 2 ? -jag : 0), -h / 2 + (h * i) / teeth);
  ctx.lineTo(-w / 2, h / 2);
  for (let i = 1; i <= teeth; i++) ctx.lineTo(-w / 2 + (i % 2 ? jag : 0), h / 2 - (h * i) / teeth);
  ctx.closePath();
  ctx.shadowColor = "rgba(0, 0, 0, 0.18)";
  ctx.shadowBlur = 2;
  ctx.fillStyle = "rgba(244, 240, 228, 0.62)";
  ctx.fill();
  ctx.restore();
}

// Two strokes back from the tip; head size grows with stroke width.
export function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  strokeWidth: number
) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length === 0) return;
  const head = Math.min(length * 0.5, Math.max(12, strokeWidth * 4));
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const spread = Math.PI / 7;
  ctx.beginPath();
  ctx.moveTo(
    x2 - head * Math.cos(angle - spread),
    y2 - head * Math.sin(angle - spread)
  );
  ctx.lineTo(x2, y2);
  ctx.lineTo(
    x2 - head * Math.cos(angle + spread),
    y2 - head * Math.sin(angle + spread)
  );
  ctx.stroke();
}

/**
 * Hand-drawn hachure: parallel slanted pen lines, each a little bowed and
 * uneven in spacing, drawn twice with a small offset like a quick sketch.
 * Seeded by shape id, so it's the same on every client and every frame.
 */
export function drawRough(
  ctx: CanvasRenderingContext2D,
  b: { minX: number; minY: number; maxX: number; maxY: number },
  seed: string,
  color: string,
  strokeWidth: number
) {
  const rand = seededRandom(seed);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  // Half the diagonal: rotated lines this long cover the whole box.
  const r = Math.hypot(b.maxX - b.minX, b.maxY - b.minY) / 2 + 4;
  const gap = Math.max(8, strokeWidth * 4);
  const wobble = Math.max(1, strokeWidth * 0.6); // how far a pass strays

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.72 + (rand() - 0.5) * 0.12); // about -41deg, like a right hand
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, strokeWidth * 0.5);
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let y = -r + gap / 2; y < r; y += gap) {
    const base = y + (rand() - 0.5) * gap * 0.3;
    for (let pass = 0; pass < 2; pass++) {
      const j = () => (rand() - 0.5) * wobble * 2;
      const x0 = -r + j() * 3;
      const x1 = r + j() * 3;
      const y0 = base + j();
      const y1 = base + j();
      // A slight sideways bow, as a hand-drawn line never stays straight.
      const bow = (rand() - 0.5) * Math.min(gap * 0.6, r * 0.04 + wobble);
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo((x0 + x1) / 2 + j(), (y0 + y1) / 2 + bow, x1, y1);
    }
  }
  ctx.stroke();
  ctx.restore();
}

/** Breaks text into lines no wider than `maxW` at the current font. */
export function wrapLabel(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= maxW || !line) {
        line = next;
      } else {
        lines.push(line);
        line = word;
      }
      // A word wider than the shape breaks anywhere.
      while (ctx.measureText(line).width > maxW && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxW) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    lines.push(line);
  }
  return lines;
}
