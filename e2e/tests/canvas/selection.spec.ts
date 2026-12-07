import { expect, test } from "@playwright/test";
import { storedShapes } from "../../lib/db";
import { drag, newCanvas, trackErrors } from "../../lib/canvas";

test("outlined rectangles move by their edge; only the handles resize", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  const rect = () => storedShapes(room.id)[0]!.shape;
  const at = (x: number, y: number, width = 300, height = 200) => expect.poll(rect).toMatchObject({ x, y, width, height });

  await page.keyboard.press("r"); await drag(page, [300, 200], [600, 400]); // 300 x 200
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await drag(page, [450, 201], [500, 251]);
  await at(350, 250); // unselected: grabbed by the top edge
  await drag(page, [450, 251], [450, 301]);
  await at(350, 300); // selected: the top edge still moves it
  await drag(page, [650, 450], [700, 450]);
  await at(400, 300); // and the right edge
  await drag(page, [550, 400], [500, 350]);
  await at(350, 250); // and anywhere inside the selection box

  await drag(page, [660, 460], [760, 460]); // the se handle
  await expect.poll(() => rect().width).toBeGreaterThan(380);
  await page.keyboard.press("Control+z");
  await drag(page, [660, 350], [720, 350]); // the e handle
  await at(350, 250, 360, 200);

  await page.keyboard.press("Escape");
  await drag(page, [500, 350], [520, 370]);
  await at(350, 250, 360, 200); // unselected: the hollow middle isn't the shape
  expect(errors).toEqual([]);
});
