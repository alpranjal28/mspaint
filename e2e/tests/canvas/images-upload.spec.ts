import { expect, test, type Browser, type Page } from "@playwright/test";
import { req, signup, type Room, type TestUser } from "../../lib/api";
import { button, gotoCanvas, newCanvas, parkPointer, pixel, signInContext, trackErrors } from "../../lib/canvas";
import { insertStoredShape, sql, storedShapes } from "../../lib/db";
import { makePng } from "../../lib/png";

/** Pastes an image file, as the browser would. */
function paste(page: Page, png: Buffer) {
  return page.evaluate((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "shot.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, png.toString("base64"));
}

const images = (roomId: number) => storedShapes(roomId).filter((s) => s.shape.kind === "image");
const stored = (roomId: number) => Number(sql(`select count(*) from "Image" where "roomId"=${roomId}`));
const red = ([r, g, b]: number[]) => r! > 180 && g! < 90 && b! < 90;
const isPut = (method: string) => method === "PUT";

/** Another editor in the room, with the canvas open. */
async function joinAsEditor(browser: Browser, owner: TestUser, room: Room) {
  const bob = await signup("bob");
  await req("POST", "/room/join", bob.token, { code: room.shareCode });
  await req("POST", `/room/${room.id}/requests/${bob.userId}/approve`, owner.token);
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  await signInContext(ctx, bob);
  const page = await ctx.newPage();
  await gotoCanvas(page, room.id);
  await parkPointer(page);
  return { ctx, page };
}

test("a picture added offline shows at once, and is saved when the network is back", async ({ page, browser }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  const { user: alice, room } = await newCanvas(page);
  const bob = await joinAsEditor(browser, alice, room);

  await page.context().setOffline(true);
  await test.step("offline: on the board straight away, waiting to be saved", async () => {
    await page.mouse.move(600, 380);
    await paste(page, makePng(200, 100));
    await expect(page.getByRole("status", { name: "Images" })).toHaveText(/The image will be saved when you're back online/);
    await parkPointer(page);
    expect(red(await pixel(page, 540, 380))).toBe(true);
    await page.waitForTimeout(1_500);
    expect(stored(room.id), "nothing reached the server").toBe(0);
    expect(images(room.id)).toEqual([]);
  });

  await test.step("leaving now would lose it: the page says so", async () => {
    expect(await page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(false);
  });

  await test.step("back online: the picture and its shape are saved, and others see it", async () => {
    await page.context().setOffline(false);
    await expect.poll(() => stored(room.id), { timeout: 15_000 }).toBe(1);
    await expect.poll(() => images(room.id).length, { timeout: 15_000 }).toBe(1);
    expect(sql(`select id from "Image" where "roomId"=${room.id}`)).toBe(images(room.id)[0]!.shape.imageId);
    await expect(page.getByRole("status", { name: "Images" })).toHaveCount(0);
    await expect.poll(async () => red(await pixel(bob.page, 540, 380)), { timeout: 15_000 }).toBe(true);
  });

  expect(errors).toEqual([]);
  await bob.ctx.close();
});

test("others see a placeholder until the upload lands, then the picture at once", async ({ page, browser }) => {
  test.setTimeout(60_000);
  const { user: alice, room } = await newCanvas(page);
  const bob = await joinAsEditor(browser, alice, room);
  // Alice's upload is held until we let it go.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/room/*/images/*", async (route) => {
    if (!isPut(route.request().method())) return route.fallback();
    await held;
    await route.fallback();
  });

  await page.mouse.move(600, 380);
  await paste(page, makePng(200, 100));
  await test.step("the shape is there for others before the picture is", async () => {
    await expect.poll(() => images(room.id).length).toBe(1);
    await expect(page.getByRole("status", { name: "Images" })).toHaveText(/Adding the image/);
    await bob.page.waitForTimeout(2_500); // bob has looked for it, and will again only later
    expect(red(await pixel(bob.page, 540, 380)), "a placeholder").toBe(false);
    expect(stored(room.id)).toBe(0);
  });

  await test.step("when it lands, the room is told, and it shows without waiting", async () => {
    release();
    await expect.poll(() => stored(room.id)).toBe(1);
    // Bob's next look of his own is seconds away: it's the "image-ready" that brings it.
    await expect.poll(async () => red(await pixel(bob.page, 540, 380)), { timeout: 1_500 }).toBe(true);
  });
  await bob.ctx.close();
});

test("a picture the server refuses is taken off the board, with the reason", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  await page.route("**/room/*/images/*", (route) =>
    isPut(route.request().method())
      ? route.fulfill({ status: 415, contentType: "application/json", body: JSON.stringify({ message: "Only PNG, JPEG, GIF and WebP images can be added" }) })
      : route.fallback()
  );
  await page.mouse.move(600, 380);
  await paste(page, makePng(200, 100));
  await expect(page.getByRole("alert", { name: "Images" })).toHaveText(/Only PNG, JPEG, GIF and WebP images can be added/);
  await parkPointer(page);
  await expect.poll(async () => red(await pixel(page, 540, 380))).toBe(false);
  // Gone for everyone (the shape went out before the upload), and not undoable back.
  await expect.poll(() => images(room.id).length).toBe(0);
  await button(page, "Undo").click();
  await page.waitForTimeout(500);
  expect(red(await pixel(page, 540, 380))).toBe(false);
  expect(images(room.id).length).toBe(0);
  expect(errors).toEqual([]);
});

test("Ctrl+C puts a PNG of the selection on the clipboard too; pasting back is still shapes", async ({ page }) => {
  const { room } = await newCanvas(page);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.mouse.move(600, 380);
  await paste(page, makePng(200, 100));
  await expect.poll(() => images(room.id).length).toBe(1);
  await page.keyboard.press("Control+c");

  // The picture is drawn after the key press, then written: wait for it.
  await expect
    .poll(() => page.evaluate(async () => (await navigator.clipboard.read())[0]?.types.includes("image/png")))
    .toBe(true);
  const clip = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const png = await item!.getType("image/png");
    const bitmap = await createImageBitmap(png);
    return {
      types: [...item!.types].sort(),
      size: [bitmap.width, bitmap.height],
      text: await (await item!.getType("text/plain")).text(),
    };
  });
  expect(clip.types).toEqual(["image/png", "text/plain"]);
  // A 2x export of the 200x100 picture, with the export's margin around it.
  const [w, h] = clip.size as [number, number];
  expect(w - h).toBe(200);
  expect(w).toBeGreaterThanOrEqual(2 * (200 + 64));
  expect(w).toBeLessThan(2 * (200 + 64) + 10);
  expect(JSON.parse(clip.text)).toMatchObject({ type: "draw.app/shapes", room: room.id });

  // Ctrl+V reads what the copy left: the shapes, not the picture of them.
  await page.mouse.move(600, 600);
  await page.keyboard.press("Control+v");
  await expect.poll(() => images(room.id).length).toBe(2);
  expect(stored(room.id), "the same picture, not a new upload").toBe(1);
});

test("a picture whose file never arrived: the board stops looking for it", async ({ page }) => {
  const { room } = await newCanvas(page);
  const imageId = crypto.randomUUID();
  insertStoredShape(room.id, {
    id: "orphan",
    function: "draw",
    shape: { type: "rect", kind: "image", imageId, x: 400, y: 300, width: 200, height: 100 },
  });
  sql(`update "Chat" set "createdAt" = now() - interval '2 hours' where "roomId"=${room.id}`);
  let asked = 0;
  page.on("request", (r) => r.url().includes(imageId) && asked++);
  const gone = page.waitForResponse((r) => r.url().includes(imageId) && r.status() === 410);
  await page.reload();
  await gone;
  // Still waiting would mean another look 2s later.
  await page.waitForTimeout(3_000);
  expect(asked).toBe(1);
});
