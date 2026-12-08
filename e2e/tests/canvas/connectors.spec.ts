import { expect, test, type Page } from "@playwright/test";
import { storedShapes, type Stored } from "../../lib/db";
import { drag, gotoCanvas, newCanvas, parkPointer, trackErrors } from "../../lib/canvas";

/** Whether anything is drawn within 2px of a point. */
const drawnNear = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([x, y]) => {
      const g = document.querySelector("canvas")!.getContext("2d")!;
      for (let dx = -2; dx <= 2; dx++)
        for (let dy = -2; dy <= 2; dy++)
          if (g.getImageData((x + dx) * devicePixelRatio, (y + dy) * devicePixelRatio, 1, 1).data[3]! > 100) return true;
      return false;
    },
    [x, y]
  );

test("connectors stay attached to their shapes", async ({ page, context }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  const { room } = await newCanvas(page, { toolLock: true });
  const viewer = await context.newPage();
  viewer.on("pageerror", (e) => errors.push("viewer: " + e.message));
  await gotoCanvas(viewer, room.id);
  const shapes = () => storedShapes(room.id);
  let connId = "";
  const conn = () => shapes().find((r) => r.id === connId)!.shape;

  // A: rect 200..360 x 200..320. B: ellipse centred on (700, 260), radii 80 x 60.
  await page.keyboard.press("r"); await drag(page, [200, 200], [360, 320]);
  await page.keyboard.press("o"); await drag(page, [620, 200], [780, 320]);
  await expect.poll(() => shapes().length).toBe(2);
  const [A, B] = shapes().map((r) => r.id) as [string, string];

  await test.step("an arrow from shape to shape attaches both ends at the outlines", async () => {
    await page.keyboard.press("a"); await drag(page, [280, 250], [700, 270]);
    await expect.poll(() => shapes().length).toBe(3);
    connId = shapes()[2]!.id;
    expect(conn()).toMatchObject({ startBind: A, endBind: B });
    // Centres at the same height: a horizontal arrow, 6 + half the stroke off each outline.
    expect(conn().x).toBeCloseTo(367, 0);
    expect(conn().y).toBeCloseTo(260, 0);
    expect(conn().x2).toBeCloseTo(613, 0);
    expect(conn().y2).toBeCloseTo(260, 0);
  });

  await test.step("it follows a moved shape, for everyone, and back on undo", async () => {
    await page.keyboard.press("v"); await drag(page, [700, 320], [700, 580]); // B by its bottom edge
    await expect.poll(() => conn().y2).toBeGreaterThan(400);
    await parkPointer(page);
    const c = conn();
    const mid = [(c.x + c.x2) / 2, (c.y + c.y2) / 2] as const;
    expect(await drawnNear(page, ...mid)).toBe(true);
    await expect.poll(() => drawnNear(viewer, ...mid), "viewer draws it there too").toBe(true);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+z");
    await expect.poll(() => conn().y2).toBeCloseTo(260, 0);
  });

  await test.step("it follows a resize", async () => {
    await page.mouse.click(200, 230); // A's left edge
    await drag(page, [370, 330], [470, 330]); // A's se handle
    await expect.poll(() => conn().x).toBeGreaterThan(440);
    await page.keyboard.press("Escape");
  });

  await test.step("dragging it alone detaches it; undo re-attaches", async () => {
    await page.mouse.click(540, 260);
    await drag(page, [540, 260], [540, 420]);
    await expect.poll(() => conn().y).toBeCloseTo(420, -1);
    expect(conn().startBind).toBeUndefined();
    expect(conn().endBind).toBeUndefined();
    await page.keyboard.press("Control+z");
    await expect.poll(() => conn()).toMatchObject({ startBind: A, endBind: B });
    expect(conn().y).toBeCloseTo(260, 0);
  });

  await test.step("an endpoint handle detaches on empty canvas and attaches on a shape", async () => {
    await page.keyboard.press("Escape");
    await page.mouse.click(540, 260);
    const c = conn();
    await drag(page, [c.x2, c.y2], [900, 600]);
    await expect.poll(() => conn().endBind).toBeUndefined();
    expect(conn().startBind).toBe(A);
    expect(conn().x2).toBeCloseTo(900, 0);
    await drag(page, [900, 600], [690, 250]);
    await expect.poll(() => conn().endBind).toBe(B);
  });

  await test.step("a line drawn in empty space isn't a connector", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("l"); await drag(page, [200, 600], [400, 650]);
    await expect.poll(() => shapes().length).toBe(4);
    const plain = shapes()[3]!.shape;
    expect(plain.startBind).toBeUndefined();
    expect(plain.endBind).toBeUndefined();
  });

  await test.step("duplicating shapes with their connector attaches the copy to the copies", async () => {
    await page.keyboard.press("v");
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+d");
    await expect.poll(() => shapes().length).toBe(8);
    const copies = shapes().slice(4);
    const ids = new Set(copies.map((r: Stored) => r.id));
    const copyConn = copies.find((r) => r.shape.type === "line" && r.shape.arrowEnd)!.shape;
    expect(ids.has(copyConn.startBind)).toBe(true);
    expect(ids.has(copyConn.endBind)).toBe(true);
    // One undo takes back the whole duplicate.
    await page.keyboard.press("Control+z");
    await expect.poll(() => shapes().length).toBe(4);
  });

  await test.step("still attached after a reload", async () => {
    await gotoCanvas(page, room.id);
    await page.keyboard.press("v");
    await drag(page, [200, 300], [200, 480]); // A by its left edge
    await expect.poll(() => conn().y).toBeGreaterThan(300);
  });

  expect(errors).toEqual([]);
});
