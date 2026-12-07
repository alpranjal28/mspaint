import { expect, test } from "@playwright/test";
import { insertStoredShape, storedShapes } from "../../lib/db";
import { gotoCanvas, newCanvas, parkPointer, pixel, trackErrors } from "../../lib/canvas";

/** n+1 points around a circle: a coarse, closed polygon. */
const ring = (cx: number, cy: number, r: number, n: number) =>
  Array.from({ length: n + 1 }, (_, i) => ({
    x: Math.round(cx + r * Math.cos((i / n) * 2 * Math.PI)),
    y: Math.round(cy + r * Math.sin((i / n) * 2 * Math.PI)),
  }));

test("pencil strokes are smoothed, old ones included, and jitter isn't recorded", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  // A jagged 12-gon stroke saved before smoothing existed.
  insertStoredShape(room.id, {
    id: "old",
    function: "draw",
    shape: { type: "pencil", points: ring(850, 350, 150, 12) },
    color: "#FFFFFF",
    strokeWidth: 2,
    timestamp: 1,
  });
  await gotoCanvas(page, room.id);

  await page.keyboard.press("p");
  const pts = ring(350, 350, 150, 12);
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  for (const q of pts.slice(1)) await page.mouse.move(q.x, q.y);
  for (let i = 0; i < 10; i++) await page.mouse.move(pts.at(-1)!.x + (i % 2), pts.at(-1)!.y); // 1px wiggles
  await page.mouse.up();
  await expect.poll(() => storedShapes(room.id).length).toBe(2);
  const mine = storedShapes(room.id).find((r) => r.id !== "old")!;
  expect(mine.shape.points.length, "1px jitter isn't recorded").toBeLessThanOrEqual(14);

  await parkPointer(page);
  const a = Math.PI / 12;
  for (const [cx, label] of [[350, "new stroke"], [850, "old stroke"]] as const) {
    // Smoothed: the sharp vertices are rounded off, the closing join included.
    const join = await pixel(page, cx + 150, 350);
    const vertex = await pixel(page, Math.round(cx + 150 * Math.cos(2 * a)), Math.round(350 + 150 * Math.sin(2 * a)));
    expect(join[3], `${label}: no corner at the join`).toBeLessThan(60);
    expect(vertex[3], `${label}: vertices rounded`).toBeLessThan(60);
  }
  let near = 0;
  for (let r = 143; r <= 151; r++)
    near = Math.max(near, (await pixel(page, Math.round(350 + r * Math.cos(a)), Math.round(350 + r * Math.sin(a))))[3]);
  expect(near, "the curve runs close to the true circle").toBeGreaterThan(150);
  expect(errors).toEqual([]);
});
