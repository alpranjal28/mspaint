import { expect, test, type Page } from "@playwright/test";
import { newCanvas, settled, stroke, trackErrors } from "../../lib/canvas";

/** Counts animation frames and board draws (each draw clears the canvas first). */
async function startCounting(page: Page) {
  await page.evaluate(() => {
    const w = window as any;
    w.__frames = 0;
    w.__draws = 0;
    if (w.__counting) return;
    w.__counting = true;
    const tick = () => {
      w.__frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    const ctx = document.querySelector("canvas")!.getContext("2d")!;
    const clear = ctx.clearRect.bind(ctx);
    ctx.clearRect = (x: number, y: number, width: number, height: number) => {
      w.__draws++;
      clear(x, y, width, height);
    };
  });
}
const counts = (page: Page) =>
  page.evaluate(() => ({ frames: (window as any).__frames as number, draws: (window as any).__draws as number }));

/** Moves the pointer `n` times, then holds still for a moment: what's drawn per frame meanwhile. */
async function drawsPerFrameAfter(page: Page, n: number) {
  for (let i = 1; i <= n; i++) await page.mouse.move(600 + i * 2, 400 + i);
  await startCounting(page);
  await page.waitForTimeout(500);
  const { frames, draws } = await counts(page);
  expect(frames).toBeGreaterThan(5);
  return draws / frames;
}

test("a long pan or stroke draws the board once a frame, not once per pointer move", async ({ page }) => {
  const errors = trackErrors(page);
  await newCanvas(page);

  await test.step("panning with the hand", async () => {
    await page.keyboard.press("h");
    await page.mouse.move(600, 400);
    await page.mouse.down();
    expect(await drawsPerFrameAfter(page, 60)).toBeLessThanOrEqual(1.5);
    await page.mouse.up();
    await settled(page);
  });

  await test.step("drawing a pencil stroke", async () => {
    await page.keyboard.press("p");
    await page.mouse.move(600, 400);
    await page.mouse.down();
    expect(await drawsPerFrameAfter(page, 60)).toBeLessThanOrEqual(1.5);
    await page.mouse.up();
    await settled(page);
  });

  await test.step("zooming with the wheel, many notches", async () => {
    await page.mouse.move(600, 400);
    for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -40);
    await startCounting(page);
    await page.waitForTimeout(150);
    const { frames, draws } = await counts(page);
    expect(draws / Math.max(1, frames)).toBeLessThanOrEqual(1.5);
    await settled(page);
  });

  await test.step("strokes still draw and save as before", async () => {
    await stroke(page, [[300, 300], [360, 340], [420, 300]]);
  });
  expect(errors).toEqual([]);
});
