import { expect, test } from "@playwright/test";
import { storedShapes } from "../../lib/db";
import { button, gotoCanvas, isPressed, newCanvas, parkPointer, pixel, stroke, trackErrors } from "../../lib/canvas";

test("highlighter: wide, see-through, selectable across its width", async ({ page, context }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  const shapes = () => storedShapes(room.id);
  const viewer = await context.newPage();
  await gotoCanvas(viewer, room.id);

  await page.keyboard.press("p"); await button(page, "Medium stroke").click();
  await stroke(page, [[300, 200], [700, 200]]);
  await page.keyboard.press("m");
  expect(await isPressed(page, "Highlighter")).toBe(true);
  await button(page, "Yellow stroke").click();
  await stroke(page, [[280, 205], [720, 205]]);
  await stroke(page, [[300, 400], [500, 400], [500, 300], [400, 300], [400, 500]]); // crosses itself

  await expect.poll(() => shapes().length).toBe(3);
  const marks = shapes().filter((r) => r.shape.highlight === true);
  expect(marks).toHaveLength(2);
  for (const m of marks) expect(m).toMatchObject({ color: "#FFD43B", shape: { type: "pencil" } });
  expect(shapes()[0]!.shape.highlight, "plain pencil has no flag").toBeUndefined();

  await parkPointer(page);
  const beside = await pixel(page, 500, 213); // inside the 22-wide mark, off the pencil line
  expect(beside[3], "covers 8px off its centre line").toBeGreaterThan(30);
  expect(beside[3], "about 35% opaque").toBeGreaterThan(70);
  expect(beside[3]).toBeLessThan(110);
  const under = await pixel(page, 500, 200);
  expect(under[2], "the pencil shows through").toBeGreaterThan(120);
  const cross = await pixel(page, 400, 400);
  const single = await pixel(page, 350, 400);
  expect(Math.abs(cross[3] - single[3]), "crossing itself doesn't darken").toBeLessThan(4);
  await expect.poll(() => pixel(viewer, 500, 213), "the viewer sees it").toEqual(beside);

  await page.keyboard.press("v");
  await page.mouse.click(600, 214); // the mark's edge, off the pencil
  await page.keyboard.press("Delete");
  await expect.poll(() => shapes().filter((r) => r.shape.highlight).length).toBe(1);
  expect(errors).toEqual([]);
});
