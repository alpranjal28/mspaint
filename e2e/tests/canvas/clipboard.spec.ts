import { expect, test, type Page } from "@playwright/test";
import { createRoom } from "../../lib/api";
import { storedShapes } from "../../lib/db";
import { drag, gotoCanvas, newCanvas, settled, trackErrors } from "../../lib/canvas";

/** A paste event carrying this text, as if it came from another app. */
const pasteText = (page: Page, text: string) =>
  page.evaluate((t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);

test("copy and paste: between rooms and tabs, as one undo step", async ({ page, context }) => {
  // Headless Chromium only shares its clipboard with pages allowed to use it.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = trackErrors(page);
  const { user, room } = await newCanvas(page);
  const other = await createRoom(user.token);

  // A group of two, joined by an arrow.
  await page.keyboard.press("r");
  await drag(page, [300, 300], [400, 380]);
  await page.keyboard.press("o");
  await drag(page, [600, 300], [700, 380]);
  await page.keyboard.press("a");
  await drag(page, [395, 340], [605, 340]);
  await expect.poll(() => storedShapes(room.id).length).toBe(3);
  await page.keyboard.press("v");
  await page.mouse.click(350, 300); // the rectangle's top edge
  await page.keyboard.down("Shift");
  await page.mouse.click(650, 300); // the ellipse's top
  await page.keyboard.up("Shift");
  await page.keyboard.press("Control+g");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");

  await test.step("paste into another room, in another tab", async () => {
    const tab = await context.newPage();
    await gotoCanvas(tab, other.id);
    await tab.bringToFront(); // the clipboard is only read in the focused tab
    await tab.mouse.move(700, 500);
    await tab.keyboard.press("Control+v");
    await expect.poll(() => storedShapes(other.id).length).toBe(3);
    const pasted = storedShapes(other.id);
    const src = new Set(storedShapes(room.id).map((s) => s.id));
    expect(pasted.every((s) => !src.has(s.id)), "new ids").toBe(true);
    const line = pasted.find((s) => s.shape.type === "line")!;
    const rect = pasted.find((s) => s.shape.type === "rect")!;
    const ellipse = pasted.find((s) => s.shape.type === "ellipse")!;
    expect(line.shape.startBind, "the arrow joins the copies").toBe(rect.id);
    expect(line.shape.endBind).toBe(ellipse.id);
    expect(rect.group).toBeTruthy();
    expect(rect.group).toBe(ellipse.group);
    expect(rect.group).not.toBe(storedShapes(room.id)[0]!.group);
    // Centred on the pointer: 300..700 wide originally, so 500 wide around 700.
    expect(rect.shape.x).toBeGreaterThan(450);
    expect(rect.shape.x).toBeLessThan(550);
    await tab.close();
    await page.bringToFront();
  });

  await test.step("paste back into the same room; one undo removes the paste", async () => {
    await page.mouse.move(640, 600);
    await page.keyboard.press("Control+v");
    await expect.poll(() => storedShapes(room.id).length).toBe(6);
    await page.keyboard.press("Control+z");
    await expect.poll(() => storedShapes(room.id).length).toBe(3);
  });

  await test.step("cut takes the selection away", async () => {
    await page.keyboard.press("Escape");
    await page.mouse.click(350, 300);
    await page.keyboard.press("Control+x");
    await expect.poll(() => storedShapes(room.id).length, "the group went").toBe(1);
    await page.mouse.move(400, 600);
    await page.keyboard.press("Control+v");
    await expect.poll(() => storedShapes(room.id).length).toBe(3);
  });

  await test.step("text from elsewhere becomes text; anything malformed is ignored", async () => {
    await page.mouse.move(200, 650);
    await pasteText(page, "  Notes from the meeting  ");
    await expect.poll(() => storedShapes(room.id).length).toBe(4);
    expect(storedShapes(room.id)[3]!.shape).toMatchObject({ type: "text", text: "Notes from the meeting", x: 200, y: 650 });
    await pasteText(page, '{"type":"draw.app/shapes","shapes":[{"id":1},{"shape":{"type":"bomb"}}]}');
    await expect.poll(() => storedShapes(room.id).length).toBe(5);
    await settled(page);
    expect(storedShapes(room.id).length, "no shapes from junk").toBe(5); // pasted as text instead
    expect(storedShapes(room.id)[4]!.shape.type).toBe("text");
  });

  expect(errors).toEqual([]);
});
