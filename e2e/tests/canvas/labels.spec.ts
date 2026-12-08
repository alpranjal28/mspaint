import { expect, test, type Page } from "@playwright/test";
import { storedShapes } from "../../lib/db";
import { drag, gotoCanvas, newCanvas, parkPointer, trackErrors } from "../../lib/canvas";

/** Pixels drawn (alpha > 0) inside a CSS-pixel box of the canvas. */
const inkIn = (page: Page, x: number, y: number, w: number, h: number) =>
  page.evaluate(
    ([x, y, w, h]) => {
      const d = devicePixelRatio;
      const c = document.querySelector("canvas")!.getContext("2d")!;
      const data = c.getImageData(x * d, y * d, w * d, h * d).data;
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
      return n;
    },
    [x, y, w, h]
  );

test("shape labels: typed into the shape, moving and syncing with it", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  const shapes = () => storedShapes(room.id);
  const editor = page.locator("textarea[aria-label='Shape label']");

  await test.step("Enter on a new shape types its label", async () => {
    await page.keyboard.press("r");
    await drag(page, [300, 250], [500, 370]); // then Select, with it selected
    await parkPointer(page);
    expect(await inkIn(page, 320, 270, 160, 80), "empty inside").toBe(0);
    await page.keyboard.press("Enter");
    await expect(editor).toBeFocused();
    await page.keyboard.type("Build it");
    await page.keyboard.press("Escape");
    await expect.poll(() => shapes()[0]?.shape.label).toBe("Build it");
    expect(shapes().filter((s) => s.shape.type === "text"), "no separate text shape").toHaveLength(0);
    expect(await inkIn(page, 320, 270, 160, 80), "label drawn inside").toBeGreaterThan(50);
  });

  await test.step("clicking the words picks the shape; the label moves with it", async () => {
    await drag(page, [400, 310], [600, 460]); // grab the label itself, outline rect
    await expect.poll(() => shapes()[0]!.shape).toMatchObject({ x: 500, y: 400, label: "Build it" });
    await parkPointer(page);
    expect(await inkIn(page, 320, 270, 160, 80), "old spot empty").toBe(0);
    expect(await inkIn(page, 520, 420, 160, 80), "label at new spot").toBeGreaterThan(50);
  });

  await test.step("a long label wraps and shrinks to stay inside", async () => {
    await page.mouse.dblclick(600, 460);
    await expect(editor).toHaveValue("Build it");
    await page.waitForTimeout(150);
    await page.keyboard.press("Control+a");
    await page.keyboard.type("Ship the new onboarding flow before the end of the sprint, then celebrate");
    await page.keyboard.press("Escape");
    await expect.poll(() => shapes()[0]!.shape.label).toMatch(/^Ship the new/);
    await page.keyboard.press("Escape"); // drop the selection box and handles
    await parkPointer(page);
    // Nothing outside the outline (stroke and halo excluded).
    const outside =
      (await inkIn(page, 440, 380, 50, 160)) + (await inkIn(page, 710, 380, 50, 160)) +
      (await inkIn(page, 480, 340, 240, 50)) + (await inkIn(page, 480, 535, 240, 50));
    expect(outside).toBe(0);
  });

  await test.step("undo restores the earlier label, then none", async () => {
    await page.mouse.click(600, 400); // select it again (its top edge)
    await page.keyboard.press("Control+z");
    await expect.poll(() => shapes()[0]!.shape.label).toBe("Build it");
    await page.keyboard.press("Control+z"); // the move
    await page.keyboard.press("Control+z"); // the first label
    await expect.poll(() => shapes()[0]!.shape.label).toBeUndefined();
    await page.keyboard.press("Control+Shift+z");
    await expect.poll(() => shapes()[0]!.shape.label).toBe("Build it");
  });

  await test.step("the Text tool labels the shape it clicks inside", async () => {
    await page.keyboard.press("o");
    await drag(page, [900, 300], [1100, 420]); // ellipse, outlined
    await page.keyboard.press("t");
    await page.mouse.click(1000, 360);
    await expect(editor).toBeVisible();
    await page.waitForTimeout(150);
    await page.keyboard.type("Ship");
    await page.keyboard.press("Escape");
    await expect.poll(() => shapes().find((s) => s.shape.type === "ellipse")?.shape.label).toBe("Ship");
    expect(shapes().filter((s) => s.shape.type === "text")).toHaveLength(0);
  });

  await test.step("someone else sees the labels", async () => {
    const viewer = await page.context().newPage();
    await gotoCanvas(viewer, room.id);
    await parkPointer(viewer);
    expect(await inkIn(viewer, 960, 340, 80, 40), "ellipse label").toBeGreaterThan(30);
    await viewer.close();
  });

  await test.step("emptying a label removes it", async () => {
    await page.keyboard.press("v");
    await page.mouse.dblclick(1000, 360);
    await page.waitForTimeout(150);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Escape");
    await expect.poll(() => shapes().find((s) => s.shape.type === "ellipse")?.shape.label).toBeUndefined();
  });

  expect(errors).toEqual([]);
});
