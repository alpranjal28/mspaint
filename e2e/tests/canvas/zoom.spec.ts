import { expect, test, type Page } from "@playwright/test";
import { insertStoredShape } from "../../lib/db";
import { drag, gotoCanvas, newCanvas, parkPointer, trackErrors } from "../../lib/canvas";

/** The zoom level the bar shows, e.g. 125. */
const shown = async (page: Page) =>
  Number((await page.locator("[role=group][aria-label=Zoom] button[aria-label*='%']:visible").first().textContent())!.replace("%", ""));
const zoomButton = (page: Page, label: string) =>
  page.locator(`[role=group][aria-label=Zoom] button[aria-label='${label}']:visible`);

/** Pixels drawn (alpha > 0) in a CSS-pixel box of the canvas. */
const inkIn = (page: Page, x: number, y: number, w: number, h: number) =>
  page.evaluate(([x, y, w, h]) => {
    const data = document.querySelector("canvas")!.getContext("2d")!.getImageData(x, y, w, h).data;
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
    return n;
  }, [x, y, w, h]);

test("zoom controls: steps, reset, keys and fit", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);

  await test.step("buttons step through levels; the level resets on click", async () => {
    expect(await shown(page)).toBe(100);
    await zoomButton(page, "Zoom in").click();
    await expect.poll(() => shown(page)).toBe(125);
    await zoomButton(page, "Zoom in").click();
    await expect.poll(() => shown(page)).toBe(150);
    await page.locator("[role=group][aria-label=Zoom] button[aria-label^='Zoom 150%']").click();
    await expect.poll(() => shown(page)).toBe(100);
    await zoomButton(page, "Zoom out").click();
    await expect.poll(() => shown(page)).toBe(75);
  });

  await test.step("keys: + and -, Shift+0 for 100%", async () => {
    await page.keyboard.press("-");
    await expect.poll(() => shown(page)).toBe(50);
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    await expect.poll(() => shown(page)).toBe(100);
    await page.keyboard.press("+");
    await page.keyboard.press("Shift+Digit0");
    await expect.poll(() => shown(page)).toBe(100);
  });

  await test.step("zooming keeps the middle of the screen in place", async () => {
    await page.keyboard.press("r");
    await drag(page, [580, 360], [620, 400]); // a small square in the middle
    await page.keyboard.press("Escape");
    for (let i = 0; i < 3; i++) await page.keyboard.press("+"); // to 200%
    await expect.poll(() => shown(page)).toBe(200);
    await parkPointer(page);
    await page.waitForTimeout(500); // the zoom eases in
    // 40px square at 2x: edges about 40px either side of the middle.
    expect(await inkIn(page, 555, 335, 10, 90), "left edge at 2x").toBeGreaterThan(0);
    expect(await inkIn(page, 590, 370, 20, 20), "still empty inside").toBe(0);
  });

  await test.step("Ctrl+wheel zoom shows up in the bar", async () => {
    await page.keyboard.press("Shift+Digit0");
    await page.mouse.move(600, 380);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 300);
    await page.keyboard.up("Control");
    await expect.poll(() => shown(page)).toBeLessThan(100);
  });

  await test.step("Fit frames a drawing bigger than the screen", async () => {
    insertStoredShape(room.id, {
      id: "big", function: "draw", color: "#FFFFFF", strokeWidth: 2, fill: "none", timestamp: 1,
      shape: { type: "rect", x: -1000, y: -600, width: 4000, height: 2400 },
    } as any);
    await gotoCanvas(page, room.id); // load it
    await page.locator("button[aria-label='Fit']:visible").click();
    // 1200x760 screen, 80px margins: min(1040/4002, 600/2402) = 25%.
    await expect.poll(() => shown(page)).toBe(25);
    await parkPointer(page);
    await page.waitForTimeout(600);
    // Its outline is now on screen: the left edge about 100px from the left.
    expect(await inkIn(page, 90, 300, 30, 100), "left edge visible").toBeGreaterThan(0);
  });

  expect(errors).toEqual([]);
});

test("Fit never zooms in past 100%, and centres a small drawing (Shift+1)", async ({ page }) => {
  const errors = trackErrors(page);
  await newCanvas(page);
  await page.keyboard.press("r");
  await drag(page, [100, 100], [140, 140]);
  await page.keyboard.press("Shift+Digit1");
  await page.waitForTimeout(600);
  expect(await shown(page)).toBe(100);
  await page.keyboard.press("Escape");
  await parkPointer(page);
  expect(await inkIn(page, 570, 350, 60, 60), "small shape centred").toBeGreaterThan(0);
  expect(await inkIn(page, 90, 90, 60, 60), "no longer top-left").toBe(0);
  expect(errors).toEqual([]);
});
