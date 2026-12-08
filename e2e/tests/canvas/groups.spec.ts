import { expect, test } from "@playwright/test";
import { storedShapes } from "../../lib/db";
import { button, drag, gotoCanvas, newCanvas, pixel, signInContext, trackErrors } from "../../lib/canvas";

test("grouping: Ctrl+G makes shapes select, move and undo as one", async ({ page, browser }) => {
  const errors = trackErrors(page);
  const { user, room } = await newCanvas(page);
  const shapes = () => storedShapes(room.id);
  const at = (i: number) => shapes()[i]!.shape;

  await page.keyboard.press("r");
  await drag(page, [300, 300], [400, 380]);
  await page.keyboard.press("o");
  await drag(page, [500, 300], [600, 380]);
  await page.keyboard.press("r");
  await drag(page, [800, 300], [880, 380]); // not in the group
  await expect.poll(() => shapes().length).toBe(3);

  await test.step("box-select two, Ctrl+G groups them", async () => {
    await page.keyboard.press("v");
    await drag(page, [280, 260], [640, 420]);
    await expect(button(page, "Group")).toBeVisible();
    await page.keyboard.press("Control+g");
    await expect.poll(() => shapes()[0]!.group).toBeTruthy();
    expect(shapes()[1]!.group).toBe(shapes()[0]!.group);
    expect(shapes()[2]!.group).toBeUndefined();
    await expect(button(page, "Ungroup")).toBeVisible();
  });

  await test.step("clicking one member and dragging moves the whole group; one undo puts it back", async () => {
    await page.keyboard.press("Escape");
    await drag(page, [300, 340], [300, 440]); // the rectangle's left edge
    await expect.poll(() => at(0).y).toBe(400);
    expect(at(1).y, "the ellipse came too").toBe(440);
    expect(at(2).y, "the other shape didn't").toBe(300);
    await page.keyboard.press("Control+z");
    await expect.poll(() => at(0).y).toBe(300);
    expect(at(1).y, "one step undid both").toBe(340);
  });

  await test.step("a box around one member picks up the group", async () => {
    await page.keyboard.press("Escape");
    await drag(page, [280, 260], [420, 420]);
    await page.keyboard.press("Delete");
    await expect.poll(() => shapes().length).toBe(1);
    await page.keyboard.press("Control+z");
    await expect.poll(() => shapes().length, "one undo restores both").toBe(3);
  });

  await test.step("duplicates form their own group", async () => {
    await page.keyboard.press("Escape");
    await page.mouse.click(300, 340);
    await page.keyboard.press("Control+d");
    await expect.poll(() => shapes().length).toBe(5);
    const groups = shapes().map((s) => s.group);
    expect(groups[3]).toBeTruthy();
    expect(groups[3]).toBe(groups[4]);
    expect(groups[3]).not.toBe(groups[0]);
    await page.keyboard.press("Control+z");
    await expect.poll(() => shapes().length).toBe(3);
  });

  await test.step("others see the group live", async () => {
    const ctx = await browser.newContext();
    const other = await ctx.newPage();
    await signInContext(ctx, user);
    await gotoCanvas(other, room.id);
    // The board loads after the canvas mounts (slower when the machine is
    // busy): wait for the rectangle's left edge before grabbing it.
    await other.mouse.move(1150, 90);
    await expect.poll(async () => (await pixel(other, 300, 340))[0], "the board has loaded").toBeGreaterThan(200);
    await other.keyboard.press("v");
    await drag(other, [300, 340], [350, 340]);
    await expect.poll(() => at(1).x, "their drag moved the whole group").toBe(600);
    await ctx.close();
  });

  await test.step("Ctrl+Shift+G ungroups", async () => {
    await page.keyboard.press("Escape");
    await page.mouse.click(350, 340);
    await page.keyboard.press("Control+Shift+g");
    await expect.poll(() => shapes()[0]!.group).toBeUndefined();
    expect(shapes()[1]!.group).toBeUndefined();
    await page.keyboard.press("Escape");
    await drag(page, [350, 340], [350, 240]);
    await expect.poll(() => at(0).y).toBe(200);
    expect(at(1).y, "now it moves alone").toBe(340);
  });

  expect(errors).toEqual([]);
});
