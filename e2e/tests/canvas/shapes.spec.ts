import { expect, test } from "@playwright/test";
import { storedShapes } from "../../lib/db";
import { button, drag, isPressed, newCanvas, settled, trackErrors } from "../../lib/canvas";

test("flowchart shapes and fill styles: drawing, hit-testing, restyling, resizing", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  const shapes = () => storedShapes(room.id);

  await test.step("shortcuts pick the new shape tools", async () => {
    for (const [key, label] of [["u", "Rounded"], ["d", "Diamond"], ["g", "Triangle"]] as const) {
      await page.keyboard.press(key);
      expect(await isPressed(page, label), `${key} selects ${label}`).toBe(true);
    }
  });

  await test.step("each kind and fill is stored", async () => {
    await page.keyboard.press("r"); await button(page, "Solid fill").click(); await drag(page, [240, 200], [380, 300]);
    await page.keyboard.press("u"); await button(page, "Hatched fill").click(); await drag(page, [420, 200], [560, 300]);
    await page.keyboard.press("o"); await button(page, "Solid fill").click(); await drag(page, [600, 200], [740, 300]);
    await page.keyboard.press("d"); await button(page, "Hatched fill").click(); await drag(page, [780, 200], [920, 300]);
    await page.keyboard.press("g"); await button(page, "No fill").click(); await drag(page, [1100, 440], [960, 340]); // drawn up-left
    await page.keyboard.press("l"); await drag(page, [240, 420], [400, 460]);
    await expect
      .poll(() => shapes().map((r) => `${r.shape.type}${r.shape.kind ? ":" + r.shape.kind : ""}/${r.fill ?? "-"}`).join(" "))
      .toBe("rect/solid rect:rounded/hatch ellipse/solid rect:diamond/hatch rect:triangle/none line/-");
    const tri = shapes()[4]!.shape;
    expect(tri.width, "drawn up-left, stored with positive size").toBeGreaterThan(0);
    expect(tri.height).toBeGreaterThan(0);
    expect(tri.x).toBe(960);
  });

  await test.step("filled shapes are picked anywhere inside, outlines only at the edge", async () => {
    await page.keyboard.press("v");
    await page.mouse.click(310, 250); await page.keyboard.press("Delete");
    await expect.poll(() => shapes().length, "inside a solid rect").toBe(5);
    await page.mouse.click(1030, 410); await page.keyboard.press("Delete");
    await settled(page); // a wrong erase would be stored by now
    expect(shapes().length, "inside an unfilled triangle: nothing").toBe(5);
    await page.mouse.click(1030, 342); await page.keyboard.press("Delete"); // near the apex edge
    await expect.poll(() => shapes().length, "on the triangle's edge").toBe(4);
    await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
    await expect.poll(() => shapes().length, "undo brings both back").toBe(6);
  });

  await test.step("fill restyles the selection, undoably; lines ignore it", async () => {
    await page.mouse.click(850, 250); await button(page, "Solid fill").click();
    await expect.poll(() => shapes().find((r) => r.shape.kind === "diamond")?.fill).toBe("solid");
    await page.keyboard.press("Control+z");
    await expect.poll(() => shapes().find((r) => r.shape.kind === "diamond")?.fill).toBe("hatch");
    await page.mouse.click(320, 440); await button(page, "Solid fill").click();
    // Nothing should change. Style writes are stored ~80ms after they're confirmed: wait past that.
    await settled(page);
    await page.waitForTimeout(300);
    expect(shapes().find((r) => r.shape.type === "line")?.fill).toBeUndefined();
  });

  await test.step("a resized rounded rectangle stays rounded", async () => {
    await page.keyboard.press("Escape");
    await page.mouse.click(490, 202); // its top edge
    await drag(page, [570, 310], [640, 360]); // the se handle
    // A resize is stored about 80ms after it's confirmed.
    await expect.poll(() => shapes().find((r) => r.shape.kind === "rounded")?.shape.width).toBeGreaterThan(150);
  });

  expect(errors).toEqual([]);
});
