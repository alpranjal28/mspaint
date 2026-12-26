import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { button, drag, parkPointer, pixel, settled, trackErrors } from "../../lib/canvas";
import { makePng } from "../../lib/png";

// The local board as a file: downloaded, and opened again.

const gotoLocal = async (page: Page) => {
  await page.goto("/draw");
  await expect(button(page, "Undo")).toBeVisible();
  await settled(page);
};
const about = async (page: Page) => {
  await page.locator("button[aria-label$='About this board']:visible").click();
  return page.getByRole("dialog", { name: "Saved on this device" });
};
const pasteImage = (page: Page, png: Buffer) =>
  page.evaluate((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "shot.png", { type: "image/png" }));
    const e = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: dt }); // Firefox ignores it in the constructor
    document.dispatchEvent(e);
  }, png.toString("base64"));
const stored = (page: Page) =>
  page.evaluate(async () => {
    const wait = <T,>(r: IDBRequest<T>) =>
      new Promise<T>((ok, no) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => no(r.error))));
    const db = await wait(indexedDB.open("draw-app"));
    const tx = db.transaction(["shapes", "images"]);
    const [rows, images] = await Promise.all([wait(tx.objectStore("shapes").getAll()), wait(tx.objectStore("images").getAllKeys())]);
    db.close();
    return { shapes: rows.map((r) => JSON.parse(r.message)), images: images.length };
  });
/** Picks a file in the dialog, as "Open a file" does. */
const pick = (page: Page, content: unknown, name = "board.json") =>
  page.locator("input[type=file]").setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(typeof content === "string" ? content : JSON.stringify(content)),
  });
const rect = (id: string, x = 0, extra: object = {}) => ({
  id, function: "draw", timestamp: 1, color: "#FFFFFF", strokeWidth: 2,
  shape: { type: "rect", x, y: 0, width: 100, height: 100 }, ...extra,
});
const file = (shapes: unknown[], images: unknown[] = []) => ({ type: "draw-app-board", version: 1, shapes, images });

test("backup: a downloaded board opens in another browser, pictures and all, with no requests", async ({ page, browser }) => {
  const errors = trackErrors(page);
  await gotoLocal(page);
  const dialog = await about(page);
  await dialog.getByRole("button", { name: "Download a copy" }).click();
  await expect(dialog.getByRole("alert")).toContainText("nothing on this board");
  await page.keyboard.press("Escape");

  await page.keyboard.press("r");
  await drag(page, [300, 250], [500, 400]);
  await pasteImage(page, makePng(120, 120, () => [230, 30, 30]));
  await settled(page);
  const before = await stored(page);
  await about(page);
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download a copy" }).click();
  const got = await download;
  expect(got.suggestedFilename()).toMatch(/^draw-app-board-\d{4}-\d\d-\d\d\.json$/);
  await expect(dialog.getByRole("status")).toContainText("Downloaded");
  const text = readFileSync(await got.path(), "utf8");

  const ctx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  const other = await ctx.newPage();
  await gotoLocal(other);
  const calls: string[] = [];
  other.on("request", (r) => /:(3030|8080)/.test(r.url()) && calls.push(r.url()));
  await about(other);
  await pick(other, text);
  // An empty board: nothing to confirm. It starts with everything in view.
  await expect(other.getByRole("dialog")).toHaveCount(0);
  await expect.poll(async () => (await stored(other)).shapes.length).toBe(2);
  await settled(other);
  const after = await stored(other);
  expect(after.images).toBe(1);
  expect(after.shapes.map((s) => ({ ...s, function: "" }))).toEqual(before.shapes.map((s) => ({ ...s, function: "" })));
  await parkPointer(other);
  // The board's middle is now the window's; the picture is drawn somewhere in it.
  await expect
    .poll(async () => {
      for (let x = 100; x < 1100; x += 25)
        for (let y = 200; y < 620; y += 25) {
          const [r, g, b] = await pixel(other, x, y);
          if (r > 180 && g < 90 && b < 90) return true;
        }
      return false;
    })
    .toBe(true);
  expect(calls).toEqual([]);
  expect(errors).toEqual([]);
  await ctx.close();
});

test("backup: opening over a board asks first, and replaces it in every tab", async ({ page, context }) => {
  await gotoLocal(page);
  await page.keyboard.press("o");
  await drag(page, [300, 250], [500, 400]);
  const other = await context.newPage();
  await gotoLocal(other);
  await page.bringToFront();
  await about(page);
  // Far away: opened boards are brought into view.
  await pick(page, file([rect("a", 90_000), rect("b", 90_200)]), "mine.json");
  const confirm = page.getByRole("dialog", { name: "Replace this board?" });
  await expect(confirm).toContainText("“mine.json” has 2 shapes");
  await confirm.getByRole("button", { name: "Keep this board" }).click();
  expect((await stored(page)).shapes.map((s) => s.shape.type)).toEqual(["ellipse"]);

  await pick(page, file([rect("a", 90_000), rect("b", 90_200)]), "mine.json");
  await confirm.getByRole("button", { name: "Replace board" }).click();
  await expect(confirm).toBeHidden();
  for (const p of [page, other]) {
    await p.bringToFront();
    await settled(p);
    expect((await stored(p)).shapes.map((s) => s.id)).toEqual(["a", "b"]);
    await p.keyboard.press("Control+z"); // the old board's history went with it
    await settled(p);
    expect((await stored(p)).shapes).toHaveLength(2);
    await p.keyboard.press("v");
    await p.mouse.move(600, 380); // between the two, in the middle of the window
    await expect(p.locator("button[aria-label='Zoom 100%. Reset to 100%']:visible")).toBeVisible();
    expect((await pixel(p, 500 - 50, 380))[0], "the left square's edge").toBeGreaterThan(150);
  }
});

test("backup: files that aren't sound boards change nothing, and bad parts are left out", async ({ page }) => {
  await gotoLocal(page);
  await page.keyboard.press("o");
  await drag(page, [300, 250], [500, 400]);
  const dialog = await about(page);
  const before = await stored(page);
  for (const [content, says] of [
    ["not json {", "isn’t a board"],
    ["null", "isn’t a board"],
    [{ type: "other", version: 1, shapes: [], images: [] }, "isn’t a board"],
    [{ ...file([rect("a")]), version: 2 }, "newer version"],
    [file([{ id: "x" }, rect("y", 0, { color: "javascript:alert(1)" })]), "nothing in that file"],
  ] as const) {
    await pick(page, content);
    await expect(dialog.getByRole("alert")).toContainText(says);
  }
  expect(await stored(page)).toEqual(before);

  // Good, bad, twice the same id, a picture that's really a web page, one that's missing.
  const [fake, gone, real] = [randomUUID(), randomUUID(), randomUUID()];
  const image = (id: string, imageId: string) => rect(id, 0, { shape: { type: "rect", kind: "image", imageId, x: 0, y: 0, width: 50, height: 50 } });
  await pick(
    page,
    file(
      [rect("a", 0, { evil: "<script>" }), rect("a"), rect("n", null as never), image("f", fake), image("g", gone), image("r", real)],
      [
        { id: fake, type: "image/png", data: Buffer.from("<html><script>1</script>").toString("base64") },
        { id: "../x", type: "image/png", data: "" },
        { id: real, type: "image/png", data: makePng(20, 20).toString("base64") },
      ]
    )
  );
  const confirm = page.getByRole("dialog", { name: "Replace this board?" });
  await expect(confirm).toContainText("2 shapes and 1 image");
  await expect(confirm).toContainText("4 damaged shapes");
  await confirm.getByRole("button", { name: "Replace board" }).click();
  await expect(confirm).toBeHidden();
  await settled(page);
  const now = await stored(page);
  expect(now.images).toBe(1);
  expect(now.shapes.map((s) => s.id)).toEqual(["a", "r"]);
  expect(now.shapes[0]).not.toHaveProperty("evil");
});

test("backup: with no space for it, the old board stays", async ({ page }) => {
  await page.addInitScript(() => {
    const add = IDBObjectStore.prototype.add;
    let left = 1;
    IDBObjectStore.prototype.add = function (...args) {
      // Fails part-way: after the old board is cleared, and one new shape is in.
      if ((window as any).full && left-- <= 0) throw new DOMException("no space", "QuotaExceededError");
      return add.apply(this, args);
    };
  });
  await gotoLocal(page);
  await page.keyboard.press("o");
  await drag(page, [300, 250], [500, 400]);
  await page.evaluate(() => ((window as any).full = true));
  const before = await stored(page);
  await about(page);
  await pick(page, file([rect("a"), rect("b"), rect("c")]));
  const confirm = page.getByRole("dialog", { name: "Replace this board?" });
  await confirm.getByRole("button", { name: "Replace board" }).click();
  await expect(confirm.getByRole("alert")).toContainText("isn’t enough space");
  expect(await stored(page)).toEqual(before);
});

test("backup: the dialog fits a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 520 });
  await gotoLocal(page);
  const dialog = await about(page);
  await page.waitForTimeout(600); // it rises into place
  await page.screenshot({ path: test.info().outputPath("dialog.png") });
  const box = (await dialog.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(520);
  await expect(dialog.getByRole("heading")).toBeInViewport({ ratio: 1 });
  await dialog.getByRole("button", { name: "Delete board" }).click();
  await expect(dialog.getByRole("button", { name: "Delete for good" })).toBeInViewport();
});
