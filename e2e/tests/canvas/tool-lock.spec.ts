import { expect, test } from "@playwright/test";
import { storedShapes } from "../../lib/db";
import { button, drag, gotoCanvas, isPressed, newCanvas, trackErrors } from "../../lib/canvas";

test("tool lock: hand over to Select after a shape, unless locked", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  const shapes = () => storedShapes(room.id);
  const lock = button(page, "Keep tool active");

  await test.step("unlocked by default: one-shot tools hand over to Select", async () => {
    await expect(lock).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("r"); await drag(page, [200, 200], [350, 300]);
    expect(await isPressed(page, "Select")).toBe(true);
    await expect(button(page, "To front"), "with the new shape selected").toHaveCount(1);
    await drag(page, [275, 200], [325, 250]);
    await expect.poll(() => shapes()[0]!.shape.x, "and it can be dragged straight away").toBe(250);
    await page.keyboard.press("a"); await drag(page, [500, 200], [650, 260]);
    expect(await isPressed(page, "Select"), "arrow too").toBe(true);
    await page.keyboard.press("t");
    await page.mouse.click(500, 500);
    await expect(page.locator("textarea")).toBeFocused(); // it takes focus just after opening
    await page.keyboard.type("hi");
    await page.keyboard.press("Escape");
    await expect.poll(() => shapes().some((r) => r.shape.type === "text")).toBe(true);
    expect(await isPressed(page, "Select"), "text too").toBe(true);
  });

  await test.step("the pencil stays on either way", async () => {
    await page.keyboard.press("p");
    await drag(page, [700, 400], [800, 450]);
    await drag(page, [700, 480], [800, 520]);
    expect(await isPressed(page, "Pencil")).toBe(true);
    await expect.poll(() => shapes().filter((r) => r.shape.type === "pencil").length).toBe(2);
  });

  await test.step("locked (Q): the tool stays for the next shape", async () => {
    await page.keyboard.press("q");
    await expect(lock).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("o");
    await drag(page, [200, 450], [300, 550]);
    await drag(page, [320, 450], [420, 550]);
    expect(await isPressed(page, "Ellipse")).toBe(true);
    await expect.poll(() => shapes().filter((r) => r.shape.type === "ellipse").length).toBe(2);
  });

  await test.step("the lock is remembered; clicking unlocks", async () => {
    await gotoCanvas(page, room.id);
    await expect(lock).toHaveAttribute("aria-pressed", "true");
    await lock.click();
    await expect(lock).toHaveAttribute("aria-pressed", "false");
  });

  expect(errors).toEqual([]);
});
