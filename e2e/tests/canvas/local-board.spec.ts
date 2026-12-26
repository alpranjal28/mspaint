import { expect, test, type Page } from "@playwright/test";
import { createRoom, signup } from "../../lib/api";
import { button, drag, gotoCanvas, parkPointer, pixel, settled, signInContext, stroke, trackErrors } from "../../lib/canvas";
import { storedShapes } from "../../lib/db";
import { makePng } from "../../lib/png";

// The board at /draw: no account, kept in this browser (IndexedDB), never
// sent anywhere. Each test's context starts with empty storage.

async function gotoLocal(page: Page) {
  await page.goto("/draw");
  await expect(button(page, "Undo")).toBeVisible();
  await settled(page);
}

/** What's really in the browser's storage, read past the app. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const wait = <T,>(r: IDBRequest<T>) =>
      new Promise<T>((ok, no) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => no(r.error))));
    const db = await wait(indexedDB.open("draw-app"));
    const tx = db.transaction(["shapes", "images"]);
    const [rows, images] = await Promise.all([
      wait(tx.objectStore("shapes").getAll()),
      wait(tx.objectStore("images").getAllKeys()),
    ]);
    db.close();
    return { shapes: rows.map((r) => JSON.parse(r.message)), images: images.length };
  });

const pasteImage = (page: Page, png: Buffer) =>
  page.evaluate((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "shot.png", { type: "image/png" }));
    const e = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    // Firefox ignores clipboardData given to the constructor.
    Object.defineProperty(e, "clipboardData", { value: dt });
    document.dispatchEvent(e);
  }, png.toString("base64"));
const copyAll = async (page: Page) => {
  await page.keyboard.press("v");
  await page.keyboard.press("Control+a");
  return page.evaluate(() => {
    const dt = new DataTransfer();
    const e = new ClipboardEvent("copy", { bubbles: true, cancelable: true });
    // Firefox ignores clipboardData given to the constructor.
    Object.defineProperty(e, "clipboardData", { value: dt });
    document.dispatchEvent(e);
    return dt.getData("text/plain");
  });
};
const pasteText = (page: Page, text: string) =>
  page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    const e = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    // Firefox ignores clipboardData given to the constructor.
    Object.defineProperty(e, "clipboardData", { value: dt });
    document.dispatchEvent(e);
  }, text);

const red = ([r, g, b]: number[]) => r! > 180 && g! < 90 && b! < 90;

test("local board: draws without an account, survives a reload, and never contacts the server", async ({ page }) => {
  const errors = trackErrors(page);
  const outside: string[] = [];
  const sockets: string[] = [];
  page.on("websocket", (ws) => sockets.push(ws.url()));
  await page.goto("/");
  const origin = new URL(page.url()).origin;
  page.on("request", (r) => {
    const url = new URL(r.url());
    // The page's own files only: no other origin, and nothing but reads.
    if (["blob:", "data:"].includes(url.protocol)) return;
    if (url.origin !== origin || url.pathname.startsWith("/api") || r.method() !== "GET") outside.push(`${r.method()} ${url}`);
  });
  await page.getByRole("link", { name: /Start drawing/ }).first().click();
  await expect(page).toHaveURL(/\/draw$/);
  await settled(page);

  await page.keyboard.press("r");
  await drag(page, [300, 250], [500, 400]);
  await page.keyboard.press("p");
  await stroke(page, [[600, 300], [700, 350], [800, 300]]);
  await page.keyboard.press("r");
  await drag(page, [300, 450], [400, 550]);
  await pasteImage(page, makePng(60, 60, () => [230, 30, 30]));
  await expect.poll(async () => (await stored(page)).shapes.length).toBe(4);
  await settled(page);
  await page.keyboard.press("Control+z"); // the picture
  await page.keyboard.press("Control+z"); // the second rectangle
  await settled(page);
  expect((await stored(page)).shapes.map((s) => s.shape.type)).toEqual(["rect", "pencil"]); // erased means gone
  await page.keyboard.press("Control+Shift+z");
  await settled(page);
  expect((await stored(page)).shapes).toHaveLength(3);

  // Moves are saved too.
  await page.keyboard.press("v");
  await drag(page, [300, 325], [350, 325]);
  const before = (await stored(page)).shapes;
  await page.reload();
  await settled(page);
  expect((await stored(page)).shapes).toEqual(before);
  const copied = JSON.parse(await copyAll(page));
  expect(copied.shapes).toHaveLength(3);

  expect(sockets.filter((u) => !u.includes("_next"))).toEqual([]);
  expect(outside).toEqual([]);
  expect(errors).toEqual([]);
});

test("local board: nothing about other people is shown", async ({ page }) => {
  await gotoLocal(page);
  await expect(button(page, "Laser")).toBeVisible();
  await expect(page.locator("button[aria-label='Comment']")).toHaveCount(0);
  await page.keyboard.press("c"); // the comment tool's key does nothing
  await expect(button(page, "Hand")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("link", { name: "Back to the home page" })).toHaveAttribute("href", "/");
  await expect(button(page, "Saved on this device. About this board")).toBeVisible();
});

test("local board: pictures are kept, and saved while offline", async ({ page, context }) => {
  await gotoLocal(page);
  await context.setOffline(true);
  await pasteImage(page, makePng(200, 200, () => [230, 30, 30]));
  await expect.poll(async () => (await stored(page)).images).toBe(1);
  await settled(page);
  const { shape } = (await stored(page)).shapes[0];
  await context.setOffline(false);
  await page.reload();
  await settled(page);
  await parkPointer(page);
  const at = [Math.round(shape.x + shape.width / 2), Math.round(shape.y + shape.height / 2)] as const;
  await expect.poll(async () => red(await pixel(page, ...at))).toBe(true);
});

test("local board: two tabs stay in step, and both can draw", async ({ page, context }) => {
  await gotoLocal(page);
  const other = await context.newPage();
  await gotoLocal(other);
  await page.bringToFront();
  await page.keyboard.press("r");
  await drag(page, [300, 250], [500, 400]);
  await pasteImage(page, makePng(80, 80, () => [230, 30, 30]));
  await settled(page);
  await other.bringToFront();
  await expect.poll(async () => JSON.parse((await copyAll(other)) || '{"shapes":[]}').shapes.length).toBe(2);
  const { shape } = (await stored(page)).shapes.find((s) => s.shape.kind === "image");
  await parkPointer(other);
  const mid = [Math.round(shape.x + shape.width / 2), Math.round(shape.y + shape.height / 2)] as const;
  await expect.poll(async () => red(await pixel(other, ...mid))).toBe(true);

  await other.keyboard.press("Delete");
  await settled(other);
  await page.bringToFront();
  await page.keyboard.press("o");
  await drag(page, [600, 250], [700, 350]);
  expect((await stored(page)).shapes.map((s) => s.shape.type)).toEqual(["ellipse"]);
  expect(JSON.parse(await copyAll(page)).shapes).toHaveLength(1);
});

test("local board: Delete board asks first, then empties it in every tab", async ({ page, context }) => {
  await gotoLocal(page);
  await page.keyboard.press("r");
  await drag(page, [300, 250], [500, 400]);
  await pasteImage(page, makePng(80, 80, () => [230, 30, 30]));
  await settled(page);
  const other = await context.newPage();
  await gotoLocal(other);
  await page.bringToFront();
  await page.keyboard.press("v");
  await page.keyboard.press("Control+a");

  const status = button(page, "Saved on this device. About this board");
  await status.click();
  const dialog = page.getByRole("dialog", { name: "Saved on this device" });
  await expect(dialog).toContainText("isn’t encrypted");
  // Keys pressed in the dialog don't reach the board.
  await page.keyboard.press("Delete");
  await dialog.getByRole("button", { name: "Delete board" }).click();
  await dialog.getByRole("button", { name: "Keep this board" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(status).toBeFocused();
  expect((await stored(page)).shapes).toHaveLength(2);

  await status.click();
  await dialog.getByRole("button", { name: "Delete board" }).click();
  await dialog.getByRole("button", { name: "Delete for good" }).click();
  await expect(dialog).toBeHidden();
  for (const p of [page, other]) {
    await p.bringToFront();
    await settled(p);
    await p.keyboard.press("Control+z"); // no way back through undo
    expect(await copyAll(p)).toBe("");
  }
  expect(await stored(page)).toEqual({ shapes: [], images: 0 });

  // And it's a working board again.
  await page.bringToFront();
  await page.keyboard.press("r");
  await drag(page, [300, 250], [500, 400]);
  expect((await stored(page)).shapes).toHaveLength(1);
});

test("local board: says so when storage is full, and saves once there's room", async ({ page }) => {
  await page.addInitScript(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      if ((window as any).full) throw new DOMException("no space", "QuotaExceededError");
      return add.apply(this, args);
    };
  });
  await gotoLocal(page);
  await page.evaluate(() => ((window as any).full = true));
  await page.keyboard.press("r");
  await drag(page, [300, 250], [500, 400], { saved: false });
  const notice = page.getByRole("alert").filter({ hasText: "out of space" });
  await expect(notice).toContainText("1 change isn’t saved");
  await expect(button(page, "Not saved. About this board")).toBeVisible();
  expect((await stored(page)).shapes).toEqual([]);

  await page.evaluate(() => ((window as any).full = false));
  await expect(notice).toBeHidden({ timeout: 10_000 }); // retried by itself
  await settled(page);
  expect((await stored(page)).shapes).toHaveLength(1);
});

test("local board: a browser that blocks storage is told before drawing anything", async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException("denied", "SecurityError");
    };
  });
  await page.goto("/draw");
  await expect(page.getByRole("alert").filter({ hasText: "isn’t letting us store" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in instead" })).toBeVisible();
  await expect(page.locator("canvas")).toHaveCount(0);
});

test("local board: signing in sends nothing; a copy pasted into a room takes its pictures along", async ({ page, context }) => {
  await gotoLocal(page);
  await page.keyboard.press("r");
  await drag(page, [300, 250], [400, 350]);
  await pasteImage(page, makePng(80, 80, () => [230, 30, 30]));
  await settled(page);
  const text = await copyAll(page);

  const user = await signup("artist");
  const room = await createRoom(user.token);
  await signInContext(context, user);
  await gotoCanvas(page, room.id);
  expect(storedShapes(room.id)).toEqual([]);
  await pasteText(page, text);
  await expect.poll(() => storedShapes(room.id).length).toBe(2);
  await settled(page);
  const roomText = await copyAll(page);

  // The other way, a room's pictures stay behind (they need the server); shapes come.
  await gotoLocal(page);
  const calls: string[] = [];
  page.on("request", (r) => /\/room\//.test(r.url()) && calls.push(r.url()));
  await pasteText(page, roomText);
  await expect(page.getByText("Images from a room can't be pasted here")).toBeVisible();
  await expect.poll(async () => (await stored(page)).shapes.length).toBe(3);
  expect(calls).toEqual([]);
});

test("local board: the bars fit on phones and up", async ({ page }) => {
  await gotoLocal(page);
  await page.keyboard.press("f");
  await drag(page, [300, 200], [700, 500]);
  await page.keyboard.press("r");
  await drag(page, [350, 250], [450, 350]);
  // Nothing selected: with a selection a phone's bar scrolls sideways, in rooms too.
  await page.keyboard.press("h");
  for (const width of [360, 390, 768, 1024, 1280, 1439, 1440, 1920]) {
    // The widest it gets from 768px: a selection to act on.
    if (width === 768) {
      await page.keyboard.press("v");
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Control+g");
      await expect(button(page, "Ungroup")).toBeVisible();
    }
    await page.setViewportSize({ width, height: 700 });
    const over = await page.evaluate(() => {
      const bar = document.querySelector("button[aria-label='Export']")!.closest("div.overflow-x-auto")!;
      return bar.scrollWidth - bar.clientWidth;
    });
    expect(over, `${width}px: quick actions cut off`).toBeLessThanOrEqual(1);
    await expect(button(page, "Saved on this device. About this board")).toBeInViewport();
  }
});
