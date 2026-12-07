import { expect, test } from "@playwright/test";
import { insertStoredShape, storedShapes } from "../../lib/db";
import { button, drag, gotoCanvas, isPressed, newCanvas, parkPointer, trackErrors } from "../../lib/canvas";

test("rough fill: stored, stable between frames, and the retired scribble draws as rough", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page, { toolLock: true });

  await page.keyboard.press("r");
  await button(page, "Rough fill").click();
  expect(await isPressed(page, "Rough fill")).toBe(true);
  await drag(page, [240, 160], [420, 300]);
  await page.keyboard.press("o"); await drag(page, [480, 160], [660, 300]);
  await page.keyboard.press("d"); await drag(page, [720, 140], [900, 320]);
  await expect.poll(() => storedShapes(room.id).map((r) => r.fill)).toEqual(["rough", "rough", "rough"]);

  await parkPointer(page);
  const frame = () => page.evaluate(() => document.querySelector("canvas")!.toDataURL());
  const first = await frame();
  await page.waitForTimeout(300);
  expect(await frame(), "the same wobble every frame").toBe(first);

  insertStoredShape(room.id, {
    id: "old-scribble",
    function: "draw",
    shape: { type: "rect", x: 920, y: 400, width: 200, height: 200 },
    color: "#FF6B6B",
    strokeWidth: 2,
    fill: "scribble",
    timestamp: 1,
  });
  await gotoCanvas(page, room.id);
  await parkPointer(page);
  const filled = await page.evaluate(() => {
    const g = document.querySelector("canvas")!.getContext("2d")!;
    let n = 0;
    for (let x = 930; x < 1110; x += 3)
      for (let y = 410; y < 590; y += 3) if (g.getImageData(x * devicePixelRatio, y * devicePixelRatio, 1, 1).data[3]! > 60) n++;
    return n;
  });
  expect(filled, "an old scribble-filled shape is drawn filled").toBeGreaterThan(150);
  expect(errors).toEqual([]);
});
