import { expect, test } from "@playwright/test";
import { storedShapes } from "../../lib/db";
import { button, drag, isPressed, newCanvas, parkPointer, pixel, trackErrors } from "../../lib/canvas";

test("sticky notes: one click places a note, ready to type", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  const notes = () => storedShapes(room.id).filter((s) => s.shape.kind === "sticky");
  const editor = page.locator("textarea[aria-label='Shape label']");

  await test.step("N, click: a yellow note, with the text editor open", async () => {
    await page.keyboard.press("n");
    await expect(page.getByRole("radiogroup", { name: "Note colour" })).toBeVisible();
    await page.mouse.click(400, 300);
    await expect(editor).toBeFocused();
    await page.keyboard.type("Ship it");
    await page.keyboard.press("Escape");
    await expect.poll(() => notes()[0]?.shape.label).toBe("Ship it");
    expect(notes()[0]).toMatchObject({
      fill: "solid",
      fillColor: "#FFD43B",
      shape: { type: "rect", kind: "sticky", x: 300, y: 200, width: 200, height: 200 },
    });
    expect(await isPressed(page, "Select"), "then Select, like other shapes").toBe(true);
    await parkPointer(page);
    const [r, g, b] = await pixel(page, 320, 220);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeGreaterThan(180);
    expect(b, "opaque yellow").toBeLessThan(120);
    // Paper, not a plain square (deselected, so no outline covers it):
    // the bottom-right corner is folded up...
    await page.mouse.click(1000, 600);
    await parkPointer(page);
    const [cr, cg] = await pixel(page, 498, 398);
    expect(cr + cg, "the folded-away corner shows the canvas").toBeLessThan(200);
    const [fr, fg] = await pixel(page, 480, 380);
    expect(fr, "the fold's underside: a darker yellow").toBeLessThan(r - 20);
    expect(fg).toBeGreaterThan(100);
    // ...and taped on: a pale strip across the top edge, above the note.
    const [tr, tg, tb] = await pixel(page, 400, 196);
    expect(Math.min(tr, tg, tb), "tape over the canvas").toBeGreaterThan(90);
  });

  await test.step("the note colour is remembered for the next note", async () => {
    await page.keyboard.press("n");
    await button(page, "Blue note").click();
    await page.mouse.click(800, 300);
    await page.keyboard.press("Escape");
    await expect.poll(() => notes().length).toBe(2);
    expect(notes()[1]!.fillColor).toBe("#4DABF7");
    await page.reload();
    await page.locator("canvas").waitFor();
    await page.keyboard.press("n");
    await expect(button(page, "Blue note")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("v");
  });

  await test.step("a note moves by its middle, and Enter edits its text", async () => {
    await page.waitForTimeout(500);
    await drag(page, [400, 380], [450, 430]);
    await expect.poll(() => notes()[0]?.shape.x).toBe(350);
    await page.keyboard.press("Enter");
    await expect(editor).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.type("!");
    await page.keyboard.press("Escape");
    await expect.poll(() => notes()[0]?.shape.label).toBe("Ship it!");
  });

  expect(errors).toEqual([]);
});
