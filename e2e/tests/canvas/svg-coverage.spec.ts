import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createRoom, signup } from "../../lib/api";
import { button, gotoCanvas, signInContext, trackErrors } from "../../lib/canvas";
import { insertStoredShape } from "../../lib/db";

/**
 * Every kind of shape, each with its own look (fills, labels, arrowheads,
 * connectors, highlighter), laid out on a grid: 5 columns of 200 x 180.
 */
function board() {
  const shapes: Record<string, unknown>[] = [];
  let n = 0;
  const cell = () => {
    const i = n++;
    return { x: 100 + (i % 5) * 200, y: 100 + Math.floor(i / 5) * 180 };
  };
  const add = (shape: Record<string, unknown>, style: Record<string, unknown> = {}) =>
    shapes.push({
      id: `s${shapes.length}`,
      function: "draw",
      shape,
      color: "#F4F0E4",
      strokeWidth: 2,
      timestamp: 1,
      z: shapes.length,
      ...style,
    });
  const box = (extra: Record<string, unknown> = {}, style: Record<string, unknown> = {}) => {
    const { x, y } = cell();
    add({ type: "rect", x, y, width: 150, height: 110, ...extra }, style);
  };

  for (const fill of ["none", "solid", "hatch", "rough", "scribble"])
    box({}, { fill, fillColor: "#3D6BFF", color: "#FF5A3C" });
  box({ kind: "rounded", label: "Rounded" }, { fill: "solid", fillColor: "#2FBF8A" });
  box({ kind: "diamond", label: "Diamond" }, { fill: "hatch", fillColor: "#FFC23D" });
  box({ kind: "triangle", label: "Tri" }, { fill: "rough", fillColor: "#FF5A3C" });
  box({ kind: "sticky", label: "Sticky note text" }, { fillColor: "#FFC23D" });
  box({ label: "A label that wraps onto lines" }, { strokeWidth: 4 });
  for (const fill of ["none", "solid", "rough"]) {
    const { x, y } = cell();
    add({ type: "ellipse", x: x + 75, y: y + 55, rx: 75, ry: 55, ...(fill === "none" && { label: "Oval" }) }, {
      fill,
      fillColor: "#2FBF8A",
    });
  }
  {
    const { x, y } = cell();
    add({ type: "line", x, y, x2: x + 150, y2: y + 110 }, { strokeWidth: 3 });
  }
  {
    const { x, y } = cell();
    add({ type: "line", x, y: y + 110, x2: x + 150, y2: y, arrowEnd: true }, { color: "#FFC23D" });
  }
  {
    // A connector: an arrow bound to two small boxes.
    const { x, y } = cell();
    const a = `s${shapes.length}`;
    add({ type: "rect", x, y, width: 40, height: 40 });
    const b = `s${shapes.length}`;
    add({ type: "rect", x: x + 110, y: y + 70, width: 40, height: 40 });
    add({ type: "line", x: x + 40, y: y + 20, x2: x + 110, y2: y + 90, arrowEnd: true, startBind: a, endBind: b });
  }
  {
    const { x, y } = cell();
    const points = Array.from({ length: 30 }, (_, i) => ({ x: x + i * 5, y: y + 55 + Math.sin(i / 3) * 40 }));
    add({ type: "pencil", points }, { color: "#3D6BFF", strokeWidth: 3 });
  }
  {
    const { x, y } = cell();
    const points = Array.from({ length: 30 }, (_, i) => ({ x: x + i * 5, y: y + 55 + Math.cos(i / 4) * 30 }));
    add({ type: "pencil", points, highlight: true }, { color: "#FFC23D", strokeWidth: 3 });
  }
  {
    const { x, y } = cell();
    add({ type: "text", x, y: y + 20, text: "Plain text\non two lines", fontSize: 24 });
  }
  {
    // A frame, with its name strip, around a grouped pair.
    const { x, y } = cell();
    add({ type: "rect", x, y: y + 10, width: 150, height: 100, kind: "frame", label: "Frame" });
    add({ type: "rect", x: x + 15, y: y + 30, width: 50, height: 60 }, { group: "g1", fill: "solid", fillColor: "#FF5A3C" });
    add({ type: "ellipse", x: x + 110, y: y + 60, rx: 25, ry: 30 }, { group: "g1" });
  }
  return shapes;
}

async function exportBoard(page: Page, format: "png" | "svg") {
  const download = page.waitForEvent("download", { timeout: 10_000 });
  if (format === "png") {
    await button(page, "Export").click();
  } else {
    await button(page, "Export as").click();
    await page.getByRole("menu", { name: "Export as" }).getByRole("menuitem", { name: /^svg/i }).click();
  }
  return readFileSync((await (await download).path())!);
}

/**
 * Draws both files at the PNG's size (2x) and compares them in 64px tiles
 * (32 world units): per tile, the share of pixels that differ clearly, and
 * the share the PNG has ink in (anything but the background). A pixel
 * differs when nothing within 2px of it in the other image is close: text
 * and curves land a pixel apart now and then, a missing shape doesn't.
 */
function compare(page: Page, png: Buffer, svg: Buffer) {
  return page.evaluate(
    async ([png, svg]) => {
      const load = async (src: string) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        return img;
      };
      const a = await load(`data:image/png;base64,${png}`);
      const b = await load(`data:image/svg+xml;base64,${svg}`);
      const [w, h] = [a.naturalWidth, a.naturalHeight];
      const read = (img: HTMLImageElement) => {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d")!;
        ctx.drawImage(img, 0, 0, w, h);
        return ctx.getImageData(0, 0, w, h).data;
      };
      const [pa, pb] = [read(a), read(b)];
      const T = 64;
      const tiles: { x: number; y: number; diff: number; ink: number }[] = [];
      let total = 0;
      for (let ty = 0; ty < h; ty += T)
        for (let tx = 0; tx < w; tx += T) {
          let diff = 0;
          let ink = 0;
          let count = 0;
          for (let y = ty; y < Math.min(ty + T, h); y++)
            for (let x = tx; x < Math.min(tx + T, w); x++) {
              const i = (y * w + x) * 4;
              const near = (p: Uint8ClampedArray, q: Uint8ClampedArray) => {
                for (let dy = -2; dy <= 2; dy++)
                  for (let dx = -2; dx <= 2; dx++) {
                    const [nx, ny] = [x + dx, y + dy];
                    if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
                    const j = (ny * w + nx) * 4;
                    if (Math.max(Math.abs(p[i]! - q[j]!), Math.abs(p[i + 1]! - q[j + 1]!), Math.abs(p[i + 2]! - q[j + 2]!)) <= 64)
                      return true;
                  }
                return false;
              };
              if (!near(pa, pb) || !near(pb, pa)) diff++;
              if (Math.abs(pa[i]! - pa[0]!) + Math.abs(pa[i + 1]! - pa[1]!) + Math.abs(pa[i + 2]! - pa[2]!) > 48) ink++;
              count++;
            }
          total += diff;
          tiles.push({ x: tx, y: ty, diff: diff / count, ink: ink / count });
        }
      return { size: [w, h, b.naturalWidth * 2, b.naturalHeight * 2], tiles, total: total / (w * h) };
    },
    [png.toString("base64"), svg.toString("base64")] as const
  );
}

test("SVG export draws every kind of shape as the PNG does", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  const user = await signup("exporter");
  const room = await createRoom(user.token);
  const shapes = board();
  for (const s of shapes) insertStoredShape(room.id, s as Parameters<typeof insertStoredShape>[1]);
  await signInContext(page.context(), user);
  await gotoCanvas(page, room.id);
  await page.keyboard.press("v");
  await page.keyboard.press("Control+a");
  await expect(page.getByRole("button", { name: "Group", exact: true })).toBeVisible();

  const png = await exportBoard(page, "png");
  const svg = await exportBoard(page, "svg");
  const text = svg.toString("utf8");
  expect(text, "no raster fallbacks: it's all vectors").not.toContain("<image");
  const r = await compare(page, png, svg);
  expect(r.size[2], "the same area").toBe(r.size[0]);
  expect(r.size[3]).toBe(r.size[1]);

  // Every cell of the board has something in it, so no tile is skipped over.
  const drawn = r.tiles.filter((t) => t.ink > 0.01);
  expect(drawn.length).toBeGreaterThan(60);
  const worst = [...r.tiles].sort((a, b) => b.diff - a.diff).slice(0, 5);
  console.log("svg vs png:", { total: r.total, worst });
  // A shape, fill, arrowhead or label missing or misplaced differs by far
  // more than this in its tile.
  expect(r.total, "overall").toBeLessThan(0.002);
  for (const t of r.tiles) expect(t.diff, `tile at ${t.x / 2}, ${t.y / 2} (1x)`).toBeLessThan(0.05);

  expect(errors).toEqual([]);
});
