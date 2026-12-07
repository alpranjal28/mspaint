import { expect, test } from "@playwright/test";
import { storedShapes } from "../../lib/db";
import { newCanvas, trackErrors } from "../../lib/canvas";

test("text: create, edit, resize, undo, delete by emptying", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  const texts = () => storedShapes(room.id).filter((r) => r.shape.type === "text");
  const editor = page.locator("textarea[aria-label=Text]");

  await test.step("typing creates text; Esc saves it", async () => {
    await page.keyboard.press("t");
    await page.mouse.click(300, 300);
    await expect(editor).toBeVisible();
    await expect(editor).toBeFocused();
    await page.keyboard.type("Hello");
    await page.keyboard.press("Enter"); // a new line, not done
    await page.keyboard.type("sketchbook");
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
    await expect.poll(() => texts()[0]?.shape).toMatchObject({ text: "Hello\nsketchbook", fontSize: 24 });
  });

  await test.step("double-click edits it in place", async () => {
    await page.keyboard.press("v");
    await page.mouse.dblclick(320, 300);
    await expect(editor).toHaveValue("Hello\nsketchbook");
    await page.keyboard.type("!");
    await page.keyboard.press("Escape");
    await expect.poll(() => texts().map((r) => r.shape.text)).toEqual(["Hello\nsketchbook!"]);
  });

  await test.step("the corner handle scales the font; undo restores it", async () => {
    const s = texts()[0]!.shape; // still selected after editing
    const width = await page.evaluate(({ text, fontSize }) => {
      const c = document.createElement("canvas").getContext("2d")!;
      c.font = `${fontSize}px ${getComputedStyle(document.querySelector("canvas")!).fontFamily}`;
      return Math.max(...text.split("\n").map((l: string) => c.measureText(l).width));
    }, s);
    const hx = s.x + width + 10;
    const hy = s.y + s.text.split("\n").length * s.fontSize * 1.25 + 10;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx + 80, hy + 40, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => texts()[0]!.shape.fontSize).toBeGreaterThan(30);
    await page.keyboard.press("Control+z");
    await expect.poll(() => texts()[0]!.shape.fontSize).toBe(24);
    await page.keyboard.press("Control+z");
    await expect.poll(() => texts()[0]!.shape.text).toBe("Hello\nsketchbook");
  });

  await test.step("Enter edits the selected text; emptying it deletes it", async () => {
    await page.mouse.click(320, 300);
    await page.keyboard.press("Enter");
    await expect(editor).toHaveCount(1);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Escape");
    await expect.poll(() => texts().length).toBe(0);
  });

  await test.step("double-clicking empty canvas starts text; clicking away saves it", async () => {
    await page.mouse.dblclick(600, 450);
    await expect(editor).toHaveCount(1);
    await page.waitForTimeout(100);
    await page.keyboard.type("x");
    await page.mouse.click(800, 600);
    await expect.poll(() => texts().map((r) => r.shape.text)).toEqual(["x"]);
  });

  expect(errors).toEqual([]);
});
