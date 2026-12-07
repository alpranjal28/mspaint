import { expect, test, type Page } from "@playwright/test";
import { rowCount } from "../../lib/db";
import { button, gotoCanvas, isPressed, newCanvas, parkPointer, trackErrors } from "../../lib/canvas";

/** How many of 51 samples along y=300 (x 300..800) show the laser's red. */
const redAlongPath = (page: Page) =>
  page.evaluate(() => {
    const g = document.querySelector("canvas")!.getContext("2d")!;
    let n = 0;
    for (let x = 300; x <= 800; x += 10) {
      const d = g.getImageData(x * devicePixelRatio, 300 * devicePixelRatio, 1, 1).data;
      if (d[3]! > 40 && d[0]! > 200) n++;
    }
    return n;
  });

test("laser pointer: shown live to others, fades, never saved", async ({ page, context }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  const viewer = await context.newPage();
  viewer.on("pageerror", (e) => errors.push("viewer: " + e.message));
  await gotoCanvas(viewer, room.id);

  await page.keyboard.press("k");
  expect(await isPressed(page, "Laser")).toBe(true);
  await expect(button(page, "White stroke"), "no style panel for the laser").toHaveCount(0);

  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(800, 300, { steps: 25 });
  expect(await redAlongPath(page), "presenter sees the trail").toBeGreaterThan(20);
  await expect.poll(() => redAlongPath(viewer), { timeout: 600, intervals: [30] }).toBeGreaterThan(20);
  await page.mouse.up();

  await page.waitForTimeout(1300);
  await parkPointer(page);
  await expect.poll(() => redAlongPath(page), "fades for the presenter").toBe(0);
  await expect.poll(() => redAlongPath(viewer), "and for the viewer").toBe(0);
  expect(rowCount(room.id), "nothing stored").toBe(0);
  await gotoCanvas(page, room.id);
  expect(await redAlongPath(page), "nothing after reload").toBe(0);
  expect(errors).toEqual([]);
});
