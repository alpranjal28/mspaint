import { expect, test } from "@playwright/test";
import { insertStoredShape, storedShapes } from "../../lib/db";
import { button, drag, gotoCanvas, isPressed, newCanvas, parkPointer, pixel, trackErrors } from "../../lib/canvas";

// Several shapes in a row with one tool.
test("line and fill colours are separate", async ({ page, context }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page, { toolLock: true });
  const shapes = () => storedShapes(room.id);
  const viewer = await context.newPage();
  await gotoCanvas(viewer, room.id);

  await test.step("the Line/Fill switch shows only for tools that fill", async () => {
    await page.keyboard.press("p");
    await expect(button(page, "Fill colour")).toHaveCount(0);
    await page.keyboard.press("r");
    await expect(button(page, "Fill colour")).toHaveCount(1);
  });

  await test.step("a fill colour is stored apart from the stroke, and shows", async () => {
    await button(page, "Red stroke").click();
    await button(page, "Fill colour").click();
    await expect(button(page, "Blue fill"), "palette now sets the fill").toHaveCount(1);
    await button(page, "Blue fill").click();
    expect(await isPressed(page, "Solid fill"), "picking a fill colour turns on Solid").toBe(true);
    await drag(page, [240, 200], [400, 320]);
    await expect.poll(() => shapes()[0]).toMatchObject({ color: "#FF6B6B", fillColor: "#4DABF7", fill: "solid" });
    const inside = await pixel(page, 320, 260);
    expect(inside[2], "interior is blue-tinted").toBeGreaterThan(inside[0] + 40);
    await expect.poll(() => pixel(viewer, 320, 260), "viewer sees the same fill").toEqual(inside);
  });

  await test.step("hatch uses the fill colour; non-fill tools store none", async () => {
    await button(page, "Hatched fill").click(); await button(page, "Green fill").click();
    await drag(page, [480, 200], [640, 320]);
    await expect.poll(() => shapes()[1]).toMatchObject({ fill: "hatch", fillColor: "#51CF66", color: "#FF6B6B" });
    await page.keyboard.press("p"); await drag(page, [700, 200], [800, 260]);
    await expect.poll(() => shapes().length).toBe(3);
    expect(shapes()[2]!.fillColor).toBeUndefined();
    expect(shapes()[2]!.fill).toBeUndefined();
  });

  await test.step("restyling the fill and the line are independent and undoable", async () => {
    await page.keyboard.press("v"); await page.mouse.click(320, 260);
    await button(page, "Fill colour").click(); await button(page, "Yellow fill").click();
    await expect.poll(() => shapes()[0]).toMatchObject({ fillColor: "#FFD43B", color: "#FF6B6B" });
    await page.keyboard.press("Control+z");
    await expect.poll(() => shapes()[0]!.fillColor).toBe("#4DABF7");
    await button(page, "Line colour").click(); await button(page, "White stroke").click();
    await expect.poll(() => shapes()[0]).toMatchObject({ color: "#FFFFFF", fillColor: "#4DABF7" });
    await page.keyboard.press("Escape");
  });

  await test.step("a fill colour on an unfilled shape fills it", async () => {
    await page.keyboard.press("o"); await button(page, "No fill").click(); await drag(page, [240, 420], [400, 540]);
    await page.keyboard.press("v"); await page.mouse.click(241, 480);
    await button(page, "Fill colour").click(); await button(page, "Violet fill").click();
    await expect.poll(() => shapes()[3]).toMatchObject({ fill: "solid", fillColor: "#B197FC" });
  });

  await test.step("shapes filled before fill colours existed follow their stroke", async () => {
    insertStoredShape(room.id, {
      id: "legacy-fill",
      function: "draw",
      shape: { type: "rect", x: 700, y: 400, width: 150, height: 120 },
      color: "#FFD43B",
      strokeWidth: 2,
      fill: "solid",
      timestamp: 1,
    });
    await page.keyboard.press("Escape");
    await gotoCanvas(page, room.id);
    await parkPointer(page);
    const [r, g, b] = await pixel(page, 775, 460);
    expect(r, "yellow tint").toBeGreaterThan(b + 30);
    expect(g).toBeGreaterThan(b + 30);
  });

  expect(errors).toEqual([]);
});
