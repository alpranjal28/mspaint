import { expect, test } from "@playwright/test";
import { insertStoredShape, storedShapes } from "../../lib/db";
import { button, drag, gotoCanvas, newCanvas, trackErrors } from "../../lib/canvas";

const dot = (id: string, x: number, y: number) => ({
  id, function: "draw", color: "#FFFFFF", strokeWidth: 2, timestamp: 1,
  shape: { type: "pencil", points: [{ x, y }] },
});

test("taps don't leave invisible shapes behind", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page, { toolLock: true });
  for (const key of ["r", "o", "l", "a", "d"]) {
    await page.keyboard.press(key);
    await page.mouse.click(300 + key.charCodeAt(0), 300);
  }
  await page.waitForTimeout(400);
  expect(storedShapes(room.id), "shape-tool taps").toHaveLength(0);
  await page.keyboard.press("p");
  await page.mouse.click(500, 400);
  await expect.poll(() => storedShapes(room.id).length, { message: "a pencil tap is a dot" }).toBe(1);
  expect(errors).toEqual([]);
});

test("the eraser reaches around the pointer, along the whole swipe, at any zoom", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page, { toolLock: true });
  const ids = () => storedShapes(room.id).map((s) => s.id).sort();
  // Hard-to-hit shapes as earlier versions could save them: a one-point
  // stroke, a zero-length line, a 0x0 rectangle; plus dots along a row.
  insertStoredShape(room.id, dot("dot", 300, 200) as any);
  insertStoredShape(room.id, { id: "line0", function: "draw", color: "#FFFFFF", strokeWidth: 2, timestamp: 1, shape: { type: "line", x: 500, y: 200, x2: 500, y2: 200 } } as any);
  insertStoredShape(room.id, { id: "rect0", function: "draw", color: "#FFFFFF", strokeWidth: 2, fill: "none", timestamp: 1, shape: { type: "rect", x: 700, y: 200, width: 0, height: 0 } } as any);
  for (const x of [250, 450, 650, 850]) insertStoredShape(room.id, dot(`row${x}`, x, 400) as any);
  insertStoredShape(room.id, dot("keep", 600, 600) as any);
  await gotoCanvas(page, room.id);
  await page.keyboard.press("e");

  await test.step("passing 8px away erases tiny and zero-size shapes", async () => {
    await drag(page, [250, 208], [750, 208], { steps: 20 });
    await expect.poll(ids).toEqual(["keep", "row250", "row450", "row650", "row850"]);
  });

  await test.step("one fast jump across the row still catches every dot", async () => {
    await page.mouse.move(150, 400);
    await page.mouse.down();
    await page.mouse.move(950, 400, { steps: 1 });
    await page.mouse.up();
    await expect.poll(ids).toEqual(["keep"]);
  });

  await test.step("zoomed out, the reach is still 10 screen px", async () => {
    await page.keyboard.press("-");
    await page.keyboard.press("-"); // 50%: the dot at world (600,600) is near screen (600,570)
    await page.waitForTimeout(500);
    // Centre-anchored zoom: screen = 600 + (600-600)*0.5, 380 + (600-380)*0.5 = (600, 490).
    await drag(page, [560, 498], [640, 498], { steps: 10 }); // 8 screen px away
    await expect.poll(ids).toEqual([]);
  });

  expect(errors).toEqual([]);
});

test("the eraser takes everything under it, not just the selected shape", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page, { toolLock: true });
  await page.keyboard.press("r");
  await drag(page, [300, 300], [500, 400]);
  await drag(page, [300, 300], [520, 420]); // overlapping at the top-left corner
  await page.keyboard.press("v");
  await page.mouse.click(400, 300); // select one of them
  await page.keyboard.press("e");
  await page.mouse.click(300, 350); // both left edges are here
  await expect.poll(() => storedShapes(room.id).length).toBe(0);
  expect(errors).toEqual([]);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 760 } });
  test("the eraser is in the side column", async ({ page }) => {
    await newCanvas(page);
    await expect(button(page, "Eraser")).toBeInViewport();
    await button(page, "Eraser").click();
    await expect(page.locator("button[aria-label='Eraser'][aria-pressed=true]:visible")).toHaveCount(1);
  });
});
