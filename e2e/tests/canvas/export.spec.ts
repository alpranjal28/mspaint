import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { drag, newCanvas, trackErrors } from "../../lib/canvas";

const SCALE = 2, PAD = 32;

/** Clicks Export (or presses the shortcut) and returns the PNG's size and some pixels. */
async function exportPng(page: Page, how: "button" | "shortcut" = "button") {
  const download = page.waitForEvent("download", { timeout: 3000 });
  if (how === "button") await page.locator("button[aria-label='Export']:visible").click();
  else await page.keyboard.press("Control+Shift+E");
  const file = await download;
  const bytes = readFileSync((await file.path())!);
  const info = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    return { width: img.width, height: img.height, corner: at(2, 2) };
  }, bytes.toString("base64"));
  return { name: file.suggestedFilename(), bytes, ...info };
}

/** RGBA at an image pixel of a downloaded PNG. */
const pngPixel = (page: Page, bytes: Buffer, x: number, y: number) =>
  page.evaluate(
    async ([b64, x, y]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      return Array.from(ctx.getImageData(x as number, y as number, 1, 1).data);
    },
    [bytes.toString("base64"), x, y] as const
  );

test("export: the board or the selection as a PNG", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page, { toolLock: true });

  await test.step("an empty board downloads nothing", async () => {
    await page.locator("button[aria-label='Export']:visible").click();
    const got = await page.waitForEvent("download", { timeout: 800 }).catch(() => null);
    expect(got).toBeNull();
  });

  // Default stroke 2: the outline reaches 1px past each edge.
  await page.keyboard.press("r");
  await drag(page, [200, 200], [400, 300]);
  await drag(page, [500, 350], [600, 450]);

  await test.step("everything, at 2x, with a margin, on the canvas background", async () => {
    const png = await exportPng(page);
    expect(png.name).toBe(`draw-app-room-${room.id}.png`);
    expect(png.width).toBeCloseTo((400 + 2 + 2 * PAD) * SCALE, -1);
    expect(png.height).toBeCloseTo((250 + 2 + 2 * PAD) * SCALE, -1);
    expect(png.corner).toEqual([0x17, 0x16, 0x1b, 255]); // the dark canvas, opaque
    // The first rectangle's top edge: (200 - 199) world px in, at 2x.
    const edge = await pngPixel(page, png.bytes, (PAD + 1 + 100) * SCALE, (PAD + 1) * SCALE);
    expect(edge[0]).toBeGreaterThan(200); // white stroke
  });

  await test.step("with a selection, only the selection (Ctrl+Shift+E)", async () => {
    await page.keyboard.press("v");
    await page.mouse.click(600, 400); // the second rectangle's right edge
    const png = await exportPng(page, "shortcut");
    expect(png.width).toBeCloseTo((100 + 2 + 2 * PAD) * SCALE, -1);
    expect(png.height).toBeCloseTo((100 + 2 + 2 * PAD) * SCALE, -1);
  });

  expect(errors).toEqual([]);
});
