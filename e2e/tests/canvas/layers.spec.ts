import { expect, test } from "@playwright/test";
import { insertStoredShape, storedShapes } from "../../lib/db";
import { button, drag, gotoCanvas, newCanvas, parkPointer, pixel, trackErrors } from "../../lib/canvas";

type RGB = [number, number, number, number];
const isBlue = (c: RGB) => c[2] > c[0] + 40;
const isGreen = (c: RGB) => c[1] > c[0] + 40 && c[1] > c[2];
const isRed = (c: RGB) => c[0] > c[2] + 40 && c[0] > c[1] + 20;

test("bring to front and send to back", async ({ page, context }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page, { toolLock: true });
  const shapes = () => storedShapes(room.id);
  // A shape saved before layer order existed (no z), in red.
  insertStoredShape(room.id, {
    id: "legacy",
    function: "draw",
    shape: { type: "rect", x: 600, y: 420, width: 200, height: 150 },
    color: "#FF6B6B",
    strokeWidth: 2,
    fill: "solid",
    timestamp: 1,
  });
  await gotoCanvas(page, room.id);
  const viewer = await context.newPage();
  await gotoCanvas(viewer, room.id);
  const overlap = () => pixel(page, 370, 280);

  await test.step("new shapes stack on top, legacy shapes below", async () => {
    await page.keyboard.press("r"); await button(page, "Solid fill").click();
    await button(page, "Fill colour").click(); await button(page, "Blue fill").click();
    await drag(page, [200, 150], [420, 330]); // A: blue
    await button(page, "Green fill").click(); await drag(page, [320, 230], [540, 410]); // B: green, overlapping A
    await button(page, "Blue fill").click(); await drag(page, [700, 480], [900, 640]); // C: blue, over the legacy shape
    await expect.poll(() => shapes().length).toBe(4);
    const zA = shapes().find((r) => r.shape.x === 200)!.z!;
    const zB = shapes().find((r) => r.fillColor === "#51CF66")!.z!;
    expect(zA).toBeGreaterThanOrEqual(1);
    expect(zB).toBe(zA + 1);
    expect(isBlue(await pixel(page, 750, 520)), "C over the legacy shape").toBe(true);
    expect(isGreen(await overlap()), "B over A").toBe(true);
  });

  await test.step("To front, live for others, and the top shape is the one clicked", async () => {
    await page.keyboard.press("v");
    await expect(button(page, "To front"), "no buttons without a selection").toHaveCount(0);
    await page.mouse.click(250, 200); // A only
    await expect(button(page, "To front")).toHaveCount(1);
    await button(page, "To front").click();
    await expect.poll(async () => isBlue(await overlap())).toBe(true);
    await expect.poll(async () => isBlue(await pixel(viewer, 370, 280))).toBe(true);
    const zB = shapes().find((r) => r.fillColor === "#51CF66")!.z!;
    await expect.poll(() => shapes().find((r) => r.shape.x === 200)!.z!).toBeGreaterThan(zB);

    await page.keyboard.press("Escape");
    await page.mouse.click(370, 280); await page.keyboard.press("Delete");
    await expect.poll(() => shapes().some((r) => r.shape.x === 200), "deletes the top (blue) shape").toBe(false);
    await page.keyboard.press("Control+z"); await page.waitForTimeout(300);
    await page.keyboard.press("Control+z");
    await expect.poll(async () => isGreen(await overlap()), "undo restores the order").toBe(true);
    await parkPointer(page);
    await expect.poll(async () => isGreen(await pixel(viewer, 370, 280)), "for the viewer too").toBe(true);
  });

  await test.step("Ctrl+[ sends to back, below legacy shapes; repeats are no-ops", async () => {
    await page.mouse.click(500, 380);
    await page.keyboard.press("Control+BracketLeft");
    await expect.poll(async () => isBlue(await overlap())).toBe(true);
    // Saves are debounced: poll the database rather than read it once.
    await expect.poll(() => shapes().find((r) => r.fillColor === "#51CF66")!.z!).toBeLessThan(0);
    await page.keyboard.press("Control+BracketLeft");
    await page.keyboard.press("Control+z");
    await expect.poll(async () => isGreen(await overlap()), "one undo reverts it").toBe(true);
  });

  await test.step("order persists", async () => {
    await page.keyboard.press("Escape");
    await page.mouse.click(620, 440);
    await page.keyboard.press("Control+BracketRight");
    await expect.poll(async () => isRed(await pixel(page, 750, 520)), "legacy shape to front").toBe(true);
    await gotoCanvas(page, room.id);
    await parkPointer(page);
    expect(isRed(await pixel(page, 750, 520))).toBe(true);
    expect(isGreen(await overlap())).toBe(true);
  });

  expect(errors).toEqual([]);
});
