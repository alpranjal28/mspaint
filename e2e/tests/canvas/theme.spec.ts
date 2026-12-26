import { expect, test, type Page } from "@playwright/test";
import { button, drag, gotoCanvas, newCanvas, parkPointer, pixel, settled, signInContext, trackErrors } from "../../lib/canvas";
import { insertStoredShape, storedShapes } from "../../lib/db";

const board = (page: Page) => page.evaluate(() => document.documentElement.dataset.board ?? "dark");
const boardBackground = (page: Page) => page.locator("main").evaluate((el) => getComputedStyle(el).backgroundColor);
const PAPER = "rgb(245, 240, 230)";
const SLATE = "rgb(23, 22, 27)";

async function pick(page: Page, theme: "Dark" | "Light" | "System") {
  await page.locator("button[aria-label^='Theme:']:visible").click();
  await page.getByRole("menuitemradio", { name: theme }).click();
  await expect(page.locator(`button[aria-label='Theme: ${theme}']:visible`)).toBeVisible();
}

const block = (id: string, x: number, color: string) => ({
  id,
  function: "draw",
  shape: { type: "rect", x, y: 300, width: 100, height: 100 },
  color,
  fillColor: color,
  fill: "none",
  strokeWidth: 8,
  timestamp: 1,
});

test("dark by default; light and system are picked from a menu and remembered", async ({ page }) => {
  const errors = trackErrors(page);
  await page.emulateMedia({ colorScheme: "light" });
  const { room } = await newCanvas(page);
  expect(await boardBackground(page), "dark, even on a device set to light").toBe(SLATE);

  await test.step("light, and still light after a reload", async () => {
    await pick(page, "Light");
    expect(await boardBackground(page)).toBe(PAPER);
    await gotoCanvas(page, room.id);
    expect(await boardBackground(page)).toBe(PAPER);
  });

  await test.step("system follows the device, live", async () => {
    await pick(page, "System");
    expect(await board(page)).toBe("light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => boardBackground(page)).toBe(SLATE);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => boardBackground(page)).toBe(PAPER);
  });

  await test.step("another tab follows the pick", async () => {
    const other = await page.context().newPage();
    await gotoCanvas(other, room.id);
    await pick(page, "Dark");
    await expect.poll(() => board(other)).toBe("dark");
    await other.close();
  });

  await test.step("the menu works from the keyboard", async () => {
    await button(page, "Theme: Dark").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitemradio", { name: "Dark" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(button(page, "Theme: Light")).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu", { name: "Theme" })).toHaveCount(0);
    await expect(button(page, "Theme: Light")).toBeFocused();
  });
  expect(errors).toEqual([]);
});

test("a light board draws darker colours, but stores and shares the same ones", async ({ page, browser }) => {
  const { user, room } = await newCanvas(page);
  insertStoredShape(room.id, block("white", 300, "#FFFFFF"));
  insertStoredShape(room.id, block("yellow", 500, "#FFD43B"));
  insertStoredShape(room.id, block("custom", 700, "#EEEEEE")); // not from the palette
  await gotoCanvas(page, room.id);
  await parkPointer(page);
  const rgb = async (p: Page, x: number, y: number) => (await pixel(p, x, y)).slice(0, 3);
  expect(await rgb(page, 300, 350)).toEqual([255, 255, 255]);

  await test.step("existing shapes, without a reload", async () => {
    await pick(page, "Light");
    await parkPointer(page);
    expect(await rgb(page, 300, 350), "white draws as ink").toEqual([0x1b, 0x1a, 0x1f]);
    expect(await rgb(page, 500, 350), "yellow draws darker").toEqual([0x8f, 0x64, 0x00]);
    expect(Math.max(...(await rgb(page, 700, 350))), "a pale custom colour is darkened").toBeLessThan(130);
  });

  await test.step("a new shape is stored in the shared colour; someone on dark sees it white", async () => {
    await expect(button(page, "Black stroke")).toHaveCount(0); // Hand has no style panel
    await page.keyboard.press("r");
    await expect(button(page, "Black stroke")).toBeVisible();
    await drag(page, [300, 500], [420, 600]);
    await expect.poll(() => storedShapes(room.id).length).toBe(4);
    expect(storedShapes(room.id)[3]!.color).toBe("#FFFFFF");

    const context = await browser.newContext({ viewport: page.viewportSize() });
    await signInContext(context, user);
    const dark = await context.newPage();
    await gotoCanvas(dark, room.id);
    await parkPointer(dark);
    expect(await boardBackground(dark)).toBe(SLATE);
    expect(await rgb(dark, 300, 350)).toEqual([255, 255, 255]);
    expect(Math.min(...(await rgb(dark, 300, 550))), "the new shape").toBeGreaterThan(200);
    await context.close();
  });
});

test("exports match the theme on show", async ({ page }) => {
  const { room } = await newCanvas(page);
  insertStoredShape(room.id, block("white", 300, "#FFFFFF"));
  await gotoCanvas(page, room.id);
  const svg = async () => {
    await button(page, "Export as").click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: /SVG/ }).click()]);
    const chunks: Buffer[] = [];
    for await (const c of await download.createReadStream()) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString().replace(/\s/g, "").toLowerCase();
  };
  const dark = await svg();
  expect(dark).toContain("rgb(23,22,27)");
  expect(dark).toContain("#ffffff");
  await pick(page, "Light");
  await settled(page);
  const light = await svg();
  expect(light).toContain("rgb(245,240,230)");
  expect(light).toContain("#1b1a1f");
  expect(light).not.toContain("#ffffff");
});

test("on a phone the theme button is on screen and its menu fits", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await newCanvas(page);
  await page.locator("button[aria-label^='Theme:']:visible").click();
  for (const el of [page.locator("button[aria-label^='Theme:']:visible"), page.getByRole("menu", { name: "Theme" })]) {
    await expect(el).toBeInViewport({ ratio: 1 });
  }
  await page.getByRole("menuitemradio", { name: "Light" }).click();
  expect(await boardBackground(page)).toBe(PAPER);
});
