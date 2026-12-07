import { expect, test } from "@playwright/test";
import { storedShapes } from "../../lib/db";
import { button, drag, gotoCanvas, isPressed, newCanvas, pixel, trackErrors } from "../../lib/canvas";

const onGrid = (v: number) => Math.abs(v / 24 - Math.round(v / 24)) < 1e-6;

test("snapping: to other shapes, to the grid, and Alt to skip", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page, { toolLock: true });
  const shapes = () => storedShapes(room.id);
  const dots = () => page.evaluate(() => getComputedStyle(document.querySelector("canvas")!.parentElement!).backgroundPosition);

  await test.step("the background dots pan with the canvas", async () => {
    const before = await dots();
    await page.keyboard.press("h");
    await drag(page, [600, 400], [650, 430]);
    expect(await dots()).not.toBe(before);
    await page.waitForTimeout(500); // let the pan settle
  });

  let off = { x: 0, y: 0 }; // screen minus world, after the pan
  await test.step("edges line up with another shape's, with a guide", async () => {
    await page.keyboard.press("r");
    await drag(page, [200, 150], [400, 250]);
    await drag(page, [600, 400], [760, 520]);
    await expect.poll(() => shapes().length).toBe(2);
    const [A, B] = shapes().map((r) => r.shape);
    off = { x: 200 - A.x, y: 150 - A.y };
    expect(A.width).toBeCloseTo(200, 1);
    await page.keyboard.press("v");
    const bx = B.x + off.x;
    const by = B.y + off.y;
    await page.mouse.move(bx + 80, by); // B's top edge
    await page.mouse.down();
    await page.mouse.move(bx + 80 - (B.x - A.x) + 4, by - 20, { steps: 8 }); // left edge 4px off A's
    const guide = await pixel(page, 200, 300);
    await page.mouse.up();
    await expect.poll(() => shapes()[1]!.shape.x).toBeCloseTo(A.x, 3);
    expect(guide[0], "pink guide").toBeGreaterThan(200);
    expect(guide[1]).toBeLessThan(150);
    expect(guide[3]).toBeGreaterThan(100);
  });

  await test.step("holding Alt doesn't snap", async () => {
    await page.keyboard.press("Escape");
    const b = shapes()[1]!.shape;
    await drag(page, [b.x + off.x + 80, b.y + off.y], [b.x + off.x + 83, b.y + off.y + 30], { modifiers: ["Alt"] });
    await expect.poll(() => shapes()[1]!.shape.x).toBeCloseTo(b.x + 3, 1);
    await page.keyboard.press("Escape");
  });

  await test.step("snap to grid: drawing and moving land on the grid", async () => {
    // Clear the board, so no shape edges compete with the grid.
    await page.keyboard.press("Control+a"); await page.keyboard.press("Delete");
    await expect.poll(() => shapes().length).toBe(0);
    await button(page, "Grid").click();
    expect(await isPressed(page, "Grid")).toBe(true);
    await page.keyboard.press("r"); await drag(page, [203, 557], [351, 689]);
    await expect.poll(() => shapes().length).toBe(1);
    const g = shapes()[0]!.shape;
    for (const v of [g.x, g.y, g.x + g.width, g.y + g.height]) expect(onGrid(v), `${v} on the grid`).toBe(true);
    await page.keyboard.press("v");
    await drag(page, [g.x + off.x + 30, g.y + off.y], [g.x + off.x + 67, g.y + off.y - 11]);
    await expect.poll(() => shapes()[0]!.shape.x).not.toBe(g.x);
    const m = shapes()[0]!.shape;
    expect(onGrid(m.x) && onGrid(m.y), `moved to ${m.x},${m.y}`).toBe(true);
  });

  await test.step("the grid setting is remembered, and Ctrl+' toggles it", async () => {
    await page.keyboard.press("Escape");
    await gotoCanvas(page, room.id);
    expect(await isPressed(page, "Grid")).toBe(true);
    await page.keyboard.press("Control+'");
    expect(await isPressed(page, "Grid")).toBe(false);
  });

  expect(errors).toEqual([]);
});
