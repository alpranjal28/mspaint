import { expect, test } from "@playwright/test";
import { button, drag, newCanvas } from "../../lib/canvas";
import { storedShapes } from "../../lib/db";

test("the canvas fills the window after it's resized (fullscreen to split screen and back)", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const { room } = await newCanvas(page);

  const fills = async (width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const c = document.querySelector("canvas")!;
          const r = c.getBoundingClientRect();
          // Its box covers the window, and its pixels match its box.
          return [r.width, r.height, c.width, c.height];
        })
      )
      .toEqual([width, height, width, height]);
  };

  await test.step("half width: the bottom half still draws", async () => {
    await fills(960, 1080);
    await button(page, "Rectangle").click();
    await drag(page, [300, 850], [500, 980]);
    await expect.poll(() => storedShapes(room.id).length).toBe(1);
  });

  await test.step("shorter and wider again: still the whole window", async () => {
    await fills(1400, 700);
    await fills(1920, 1080);
    await button(page, "Rectangle").click();
    await drag(page, [1500, 850], [1700, 1000]);
    await expect.poll(() => storedShapes(room.id).length).toBe(2);
  });
});
