/**
 * A stand-in for CanvasRenderingContext2D that writes SVG: hand it to the
 * normal drawing code (Game swaps `this.ctx`, as for PNG export) and every
 * shape comes out as vector paths and real text.
 *
 * It covers what Game's drawing uses: paths (lines, quadratic curves, arcs,
 * ellipses, rects, rounded rects), fill and stroke, dashes, caps and joins,
 * alpha, linear gradients, drop shadows, clipping, transforms and text. Path
 * points are transformed as they're added, so arcs under rotation stay exact
 * (they become Béziers). Anything else on the 2D API isn't implemented; add
 * it here before drawing code starts using it.
 */

type Matrix = [number, number, number, number, number, number];
type Paint = string | SvgGradient;

interface State {
  m: Matrix;
  fillStyle: Paint;
  strokeStyle: Paint;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  dash: number[];
  globalAlpha: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  clip: string | null;
}

const fmt = (n: number) => (Math.abs(n) < 1e-6 ? "0" : String(Math.round(n * 100) / 100));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A colour as SVG wants it: an opaque colour and a separate opacity. */
export function splitColor(c: string): { color: string; alpha: number } {
  const s = c.trim().toLowerCase();
  if (s === "transparent" || s === "none") return { color: "none", alpha: 0 };
  const rgba = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (rgba) {
    const a = rgba[4] === undefined ? 1 : rgba[4].endsWith("%") ? parseFloat(rgba[4]) / 100 : parseFloat(rgba[4]);
    return { color: `rgb(${rgba[1]},${rgba[2]},${rgba[3]})`, alpha: a };
  }
  const hex = /^#([0-9a-f]{3,8})$/.exec(s);
  if (hex) {
    let h = hex[1]!;
    if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join("");
    const alpha = h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1;
    return { color: `#${h.slice(0, 6)}`, alpha };
  }
  return { color: c, alpha: 1 };
}

export class SvgGradient {
  stops: { offset: number; color: string }[] = [];
  constructor(
    readonly x0: number,
    readonly y0: number,
    readonly x1: number,
    readonly y1: number
  ) {}
  addColorStop(offset: number, color: string) {
    this.stops.push({ offset, color });
  }
}

/** Where `p` lands under `m`. */
const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

export class SvgContext {
  private state: State = {
    m: [1, 0, 0, 1, 0, 0],
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    dash: [],
    globalAlpha: 1,
    font: "10px sans-serif",
    textAlign: "start",
    textBaseline: "alphabetic",
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    clip: null,
  };
  private stack: State[] = [];
  /** The current path, in output coordinates. */
  private d: string[] = [];
  private start: [number, number] | null = null;
  private last: [number, number] | null = null;
  private body: string[] = [];
  private defs: string[] = [];
  private ids = 0;
  private filters = new Map<string, string>();
  /** Font families used by text, for embedding. */
  readonly fontsUsed = new Set<string>();
  /** Pictures drawn with drawImage, as data URLs (the caller fills this in first). */
  readonly imageSources = new Map<unknown, string>();
  /** Text is measured by a real canvas: the layout must match the screen's. */
  private measurer = document.createElement("canvas").getContext("2d")!;

  constructor(
    readonly width: number,
    readonly height: number
  ) {}

  // --- State ---
  get fillStyle() { return this.state.fillStyle as string; }
  set fillStyle(v: Paint) { this.state.fillStyle = v; }
  get strokeStyle() { return this.state.strokeStyle as string; }
  set strokeStyle(v: Paint) { this.state.strokeStyle = v; }
  get lineWidth() { return this.state.lineWidth; }
  set lineWidth(v: number) { if (Number.isFinite(v) && v > 0) this.state.lineWidth = v; }
  get lineCap() { return this.state.lineCap; }
  set lineCap(v: CanvasLineCap) { this.state.lineCap = v; }
  get lineJoin() { return this.state.lineJoin; }
  set lineJoin(v: CanvasLineJoin) { this.state.lineJoin = v; }
  get globalAlpha() { return this.state.globalAlpha; }
  set globalAlpha(v: number) { if (v >= 0 && v <= 1) this.state.globalAlpha = v; }
  get font() { return this.state.font; }
  set font(v: string) { this.state.font = v; }
  get textAlign() { return this.state.textAlign; }
  set textAlign(v: CanvasTextAlign) { this.state.textAlign = v; }
  get textBaseline() { return this.state.textBaseline; }
  set textBaseline(v: CanvasTextBaseline) { this.state.textBaseline = v; }
  get shadowColor() { return this.state.shadowColor; }
  set shadowColor(v: string) { this.state.shadowColor = v; }
  get shadowBlur() { return this.state.shadowBlur; }
  set shadowBlur(v: number) { this.state.shadowBlur = v; }
  get shadowOffsetX() { return this.state.shadowOffsetX; }
  set shadowOffsetX(v: number) { this.state.shadowOffsetX = v; }
  get shadowOffsetY() { return this.state.shadowOffsetY; }
  set shadowOffsetY(v: number) { this.state.shadowOffsetY = v; }

  save() {
    this.stack.push({ ...this.state, m: [...this.state.m] as Matrix, dash: [...this.state.dash] });
  }
  restore() {
    const s = this.stack.pop();
    if (s) this.state = s;
  }
  setLineDash(segments: number[]) {
    this.state.dash = segments.filter((n) => Number.isFinite(n) && n >= 0);
  }
  getLineDash() {
    return [...this.state.dash];
  }

  // --- Transforms ---
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.state.m = [a, b, c, d, e, f];
  }
  transform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.state.m = multiply(this.state.m, [a, b, c, d, e, f]);
  }
  translate(x: number, y: number) {
    this.transform(1, 0, 0, 1, x, y);
  }
  scale(x: number, y: number) {
    this.transform(x, 0, 0, y, 0, 0);
  }
  rotate(r: number) {
    this.transform(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0);
  }
  /** How much the current transform scales lengths (strokes, dashes). */
  private get unit() {
    const [a, b, c, d] = this.state.m;
    return Math.sqrt(Math.abs(a * d - b * c)) || 1;
  }

  // --- Paths ---
  beginPath() {
    this.d = [];
    this.start = this.last = null;
  }
  private pt(x: number, y: number) {
    return apply(this.state.m, x, y);
  }
  moveTo(x: number, y: number) {
    const p = this.pt(x, y);
    this.d.push(`M${fmt(p[0])} ${fmt(p[1])}`);
    this.start = this.last = p;
  }
  lineTo(x: number, y: number) {
    if (!this.last) return this.moveTo(x, y);
    const p = this.pt(x, y);
    this.d.push(`L${fmt(p[0])} ${fmt(p[1])}`);
    this.last = p;
  }
  quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
    if (!this.last) this.moveTo(cx, cy);
    const c = this.pt(cx, cy);
    const p = this.pt(x, y);
    this.d.push(`Q${fmt(c[0])} ${fmt(c[1])} ${fmt(p[0])} ${fmt(p[1])}`);
    this.last = p;
  }
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number) {
    if (!this.last) this.moveTo(c1x, c1y);
    const a = this.pt(c1x, c1y);
    const b = this.pt(c2x, c2y);
    const p = this.pt(x, y);
    this.d.push(`C${fmt(a[0])} ${fmt(a[1])} ${fmt(b[0])} ${fmt(b[1])} ${fmt(p[0])} ${fmt(p[1])}`);
    this.last = p;
  }
  closePath() {
    if (!this.start) return;
    this.d.push("Z");
    this.last = this.start;
  }
  rect(x: number, y: number, w: number, h: number) {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }
  roundRect(x: number, y: number, w: number, h: number, radii: number | number[] = 0) {
    const r0 = Array.isArray(radii) ? (radii[0] ?? 0) : radii;
    const r = Math.max(0, Math.min(r0, Math.abs(w) / 2, Math.abs(h) / 2));
    if (!r) return this.rect(x, y, w, h);
    this.moveTo(x + r, y);
    this.lineTo(x + w - r, y);
    this.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    this.lineTo(x + w, y + h - r);
    this.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    this.lineTo(x + r, y + h);
    this.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    this.lineTo(x, y + r);
    this.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
    this.closePath();
  }
  arc(x: number, y: number, r: number, a0: number, a1: number, ccw = false) {
    this.ellipse(x, y, r, r, 0, a0, a1, ccw);
  }
  /** As Béziers (at most 90° each), transformed point by point: exact under any transform. */
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw = false) {
    const TAU = Math.PI * 2;
    let sweep = a1 - a0;
    if (!ccw && sweep < 0) sweep = (sweep % TAU) + TAU;
    if (ccw && sweep > 0) sweep = (sweep % TAU) - TAU;
    if (!ccw && a1 - a0 >= TAU) sweep = TAU;
    if (ccw && a0 - a1 >= TAU) sweep = -TAU;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const at = (t: number): [number, number] => {
      const px = rx * Math.cos(t);
      const py = ry * Math.sin(t);
      return [x + px * cos - py * sin, y + px * sin + py * cos];
    };
    const d = (t: number): [number, number] => {
      const px = -rx * Math.sin(t);
      const py = ry * Math.cos(t);
      return [px * cos - py * sin, px * sin + py * cos];
    };
    const p0 = at(a0);
    if (this.last) this.lineTo(p0[0], p0[1]);
    else this.moveTo(p0[0], p0[1]);
    const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2)));
    const step = sweep / n;
    const k = (4 / 3) * Math.tan(step / 4);
    for (let i = 0; i < n; i++) {
      const t0 = a0 + i * step;
      const t1 = t0 + step;
      const s = at(t0), e = at(t1), ds = d(t0), de = d(t1);
      this.bezierCurveTo(s[0] + k * ds[0], s[1] + k * ds[1], e[0] - k * de[0], e[1] - k * de[1], e[0], e[1]);
    }
  }

  // --- Painting ---
  private paint(p: Paint): { value: string; alpha: number } {
    if (p instanceof SvgGradient) {
      const id = `g${++this.ids}`;
      const [x1, y1] = this.pt(p.x0, p.y0);
      const [x2, y2] = this.pt(p.x1, p.y1);
      const stops = p.stops
        .map((s) => {
          const c = splitColor(s.color);
          return `<stop offset="${fmt(s.offset)}" stop-color="${c.color}" stop-opacity="${fmt(c.alpha)}"/>`;
        })
        .join("");
      this.defs.push(
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}">${stops}</linearGradient>`
      );
      return { value: `url(#${id})`, alpha: 1 };
    }
    const c = splitColor(String(p));
    return { value: c.color, alpha: c.alpha };
  }
  /** Clip, alpha and shadow: what every element carries. */
  private common(): string {
    const s = this.state;
    let a = "";
    if (s.clip) a += ` clip-path="url(#${s.clip})"`;
    if (s.globalAlpha < 1) a += ` opacity="${fmt(s.globalAlpha)}"`;
    const sh = splitColor(s.shadowColor);
    if (sh.alpha > 0 && (s.shadowBlur > 0 || s.shadowOffsetX || s.shadowOffsetY)) {
      const key = `${sh.color}|${sh.alpha}|${s.shadowBlur}|${s.shadowOffsetX}|${s.shadowOffsetY}`;
      let id = this.filters.get(key);
      if (!id) {
        id = `s${++this.ids}`;
        this.filters.set(key, id);
        // Canvas shadows are in output pixels; so is this document.
        this.defs.push(
          `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="${fmt(s.shadowOffsetX)}" dy="${fmt(s.shadowOffsetY)}" stdDeviation="${fmt(s.shadowBlur / 2)}" flood-color="${sh.color}" flood-opacity="${fmt(sh.alpha)}"/></filter>`
        );
      }
      a += ` filter="url(#${id})"`;
    }
    return a;
  }
  private strokeAttrs(): string {
    const s = this.state;
    const p = this.paint(s.strokeStyle);
    let a = ` fill="none" stroke="${p.value}" stroke-width="${fmt(s.lineWidth * this.unit)}"`;
    if (p.alpha < 1) a += ` stroke-opacity="${fmt(p.alpha)}"`;
    if (s.lineCap !== "butt") a += ` stroke-linecap="${s.lineCap}"`;
    if (s.lineJoin !== "miter") a += ` stroke-linejoin="${s.lineJoin}"`;
    if (s.dash.length) a += ` stroke-dasharray="${s.dash.map((n) => fmt(n * this.unit)).join(" ")}"`;
    return a;
  }
  private fillAttrs(rule?: CanvasFillRule): string {
    const p = this.paint(this.state.fillStyle);
    let a = ` fill="${p.value}"`;
    if (p.alpha < 1) a += ` fill-opacity="${fmt(p.alpha)}"`;
    if (rule === "evenodd") a += ` fill-rule="evenodd"`;
    return a;
  }
  fill(rule?: CanvasFillRule) {
    if (this.d.length) this.body.push(`<path d="${this.d.join("")}"${this.fillAttrs(rule)}${this.common()}/>`);
  }
  stroke() {
    if (this.d.length) this.body.push(`<path d="${this.d.join("")}"${this.strokeAttrs()}${this.common()}/>`);
  }
  fillRect(x: number, y: number, w: number, h: number) {
    const saved = [this.d, this.start, this.last] as const;
    this.beginPath();
    this.rect(x, y, w, h);
    this.fill();
    [this.d, this.start, this.last] = [saved[0], saved[1], saved[2]];
  }
  strokeRect(x: number, y: number, w: number, h: number) {
    const saved = [this.d, this.start, this.last] as const;
    this.beginPath();
    this.rect(x, y, w, h);
    this.stroke();
    [this.d, this.start, this.last] = [saved[0], saved[1], saved[2]];
  }
  /** Nothing is under an export but its own background: a no-op. */
  clearRect() {}
  clip(rule?: CanvasFillRule) {
    if (!this.d.length) return;
    const id = `c${++this.ids}`;
    // Nested clips intersect: the new clip path is itself clipped by the old.
    const parent = this.state.clip ? ` clip-path="url(#${this.state.clip})"` : "";
    this.defs.push(
      `<clipPath id="${id}"${parent}><path d="${this.d.join("")}"${rule === "evenodd" ? ` clip-rule="evenodd"` : ""}/></clipPath>`
    );
    this.state.clip = id;
  }
  createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
    return new SvgGradient(x0, y0, x1, y1);
  }

  // --- Images ---
  /** A picture from imageSources, stretched to the box; anything else is skipped. */
  drawImage(image: unknown, x: number, y: number, w: number, h: number) {
    const src = this.imageSources.get(image);
    if (!src || typeof w !== "number" || typeof h !== "number") return;
    const m = this.state.m.map(fmt).join(" ");
    // Like text: the clip on a group, read in the document's space.
    const common = this.common();
    const el = `<image transform="matrix(${m})" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" preserveAspectRatio="none" href="${src}"/>`;
    this.body.push(common ? `<g${common}>${el}</g>` : el);
  }

  // --- Text ---
  measureText(text: string) {
    this.measurer.font = this.state.font;
    return this.measurer.measureText(text);
  }
  private text(text: string, x: number, y: number, paint: string) {
    const s = this.state;
    // The family is everything after the size ("600 28px Foo, cursive").
    const family = /\d(?:\.\d+)?px(?:\/\S+)?\s+(.+)$/.exec(s.font)?.[1];
    if (family) this.fontsUsed.add(family);
    const anchor = s.textAlign === "center" ? "middle" : s.textAlign === "right" || s.textAlign === "end" ? "end" : "start";
    const baseline =
      s.textBaseline === "middle"
        ? "central"
        : s.textBaseline === "top" || s.textBaseline === "hanging"
          ? "text-before-edge"
          : s.textBaseline === "bottom" || s.textBaseline === "ideographic"
            ? "text-after-edge"
            : "alphabetic";
    const m = s.m.map(fmt).join(" ");
    // Clip, alpha and shadow go on a group around it: on the text itself,
    // the clip path would be read in the text's own (transformed) space.
    const common = this.common();
    const t = `<text transform="matrix(${m})" x="${fmt(x)}" y="${fmt(y)}" style="font: ${esc(s.font)}; white-space: pre" text-anchor="${anchor}" dominant-baseline="${baseline}"${paint}>${esc(text)}</text>`;
    this.body.push(common ? `<g${common}>${t}</g>` : t);
  }
  fillText(text: string, x: number, y: number) {
    this.text(text, x, y, this.fillAttrs());
  }
  strokeText(text: string, x: number, y: number) {
    // Stroke widths in text are in the text's own (transformed) units.
    const unit = this.unit;
    const attrs = this.strokeAttrs().replace(/stroke-width="([\d.]+)"/, (_, w) => `stroke-width="${fmt(Number(w) / unit)}"`);
    this.text(text, x, y, attrs);
  }

  /** The finished document. `style` goes in a <style> (embedded fonts). */
  toSvg(style = ""): string {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(this.width)}" height="${fmt(this.height)}" viewBox="0 0 ${fmt(this.width)} ${fmt(this.height)}">` +
      (style ? `<style>${style}</style>` : "") +
      (this.defs.length ? `<defs>${this.defs.join("")}</defs>` : "") +
      this.body.join("") +
      `</svg>`
    );
  }
}

/**
 * @font-face rules for the families the page loaded under these names
 * (next/font gives them hashed names), with the font files inlined, so the
 * SVG looks the same on a machine without them. Only the Latin subsets.
 */
export async function embeddedFonts(families: Iterable<string>): Promise<string> {
  const wanted = new Set<string>();
  for (const f of families) for (const name of f.split(",")) wanted.add(name.trim().replace(/^['"]|['"]$/g, ""));
  const rules: { rule: CSSFontFaceRule; base: string }[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue; // another origin's sheet
    }
    for (const r of Array.from(list)) {
      if (!(r instanceof CSSFontFaceRule)) continue;
      const family = r.style.getPropertyValue("font-family").trim().replace(/^['"]|['"]$/g, "");
      const range = r.style.getPropertyValue("unicode-range");
      // The Latin subset, which starts at U+0 ("U+0-FF", or "U+0000-00FF"),
      // or a face with no range at all.
      if (wanted.has(family) && (!range || /(^|,)\s*U\+0+-/i.test(range))) {
        // Its URLs are relative to the stylesheet, not the page.
        rules.push({ rule: r, base: sheet.href ?? document.baseURI });
      }
    }
  }
  const out: string[] = [];
  for (const { rule: r, base } of rules) {
    const src = r.style.getPropertyValue("src");
    const url = /url\(["']?([^"')]+)["']?\)/.exec(src)?.[1];
    if (!url) continue;
    try {
      const res = await fetch(new URL(url, base));
      if (!res.ok) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const type = url.endsWith(".woff2") ? "font/woff2" : url.endsWith(".woff") ? "font/woff" : "font/ttf";
      const props = ["font-family", "font-style", "font-weight", "font-display", "unicode-range"]
        .map((p) => [p, r.style.getPropertyValue(p)] as const)
        .filter(([, v]) => v)
        .map(([p, v]) => `${p}:${v}`)
        .join(";");
      out.push(`@font-face{${props};src:url(data:${type};base64,${btoa(bin)})}`);
    } catch {
      // The font just won't be embedded: viewers fall back to the generic family.
    }
  }
  return out.join("");
}
