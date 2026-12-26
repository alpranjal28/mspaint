import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signup } from "../../lib/api";
import { button, drag, settled, signInContext, trackErrors } from "../../lib/canvas";
import { sql, storedShapes } from "../../lib/db";
import { makePng } from "../../lib/png";

// Sharing the board at /draw: a copy becomes a room, and only on request.

const pasteImage = (page: Page, png: Buffer) =>
  page.evaluate((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "shot.png", { type: "image/png" }));
    const e = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    // Firefox ignores clipboardData given to the constructor.
    Object.defineProperty(e, "clipboardData", { value: dt });
    document.dispatchEvent(e);
  }, png.toString("base64"));

/** A local board with two shapes, and `images` pictures. */
async function board(page: Page, images = 1) {
  await page.goto("/draw");
  await expect(button(page, "Undo")).toBeVisible();
  await settled(page);
  await page.keyboard.press("r");
  await drag(page, [300, 250], [400, 350]);
  await page.keyboard.press("o");
  await drag(page, [500, 250], [600, 350]);
  for (let i = 0; i < images; i++) {
    await pasteImage(page, makePng(60, 60, () => [230, 30, 30 + i]));
    await settled(page);
  }
}
const newName = () => "s" + randomUUID().slice(0, 12);
const roomId = (name: string) => Number(sql(`select id from "Room" where slug='${name}'`));
const imageIds = (id: number) => sql(`select id from "Image" where "roomId"=${id} order by id`).split("\n").filter(Boolean);
const shareButton = (page: Page) => page.getByRole("button", { name: "Share", exact: true });

test("share: signs in first, sends nothing until asked, then makes the room", async ({ page }) => {
  const errors = trackErrors(page);
  const user = await signup("artist");
  await board(page, 1);
  const writes: string[] = [];
  page.on("request", (r) => /\/(room|rooms)\//.test(r.url()) && r.method() !== "OPTIONS" && writes.push(`${r.method()} ${new URL(r.url()).pathname}`));

  await shareButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Share a copy" });
  await expect(dialog).toContainText("3 shapes and 1 image");
  await dialog.getByRole("button", { name: "Sign in to share" }).click();
  await expect(page).toHaveURL(/\/sign(in|up)\?next=%2Fdraw%3Fshare%3D1$/);
  await page.goto(page.url().replace("/signup", "/signin"));
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill("secret12");
  await page.locator("form button[type=submit]").click();

  // Back on the board, the dialog open, and nothing sent.
  await expect(page).toHaveURL(/\/draw$/);
  await expect(dialog).toContainText("3 shapes and 1 image");
  expect(writes).toEqual([]);

  const name = newName();
  await dialog.getByLabel("Name the room").fill(name);
  await page.keyboard.press("Enter");
  const ready = page.getByRole("dialog", { name: "Your room is ready" });
  await expect(ready).toBeVisible();
  await expect(ready.getByRole("button", { name: /Can edit/ })).toBeVisible();
  await expect(ready.getByRole("button", { name: /View only/ })).toBeVisible();
  const id = roomId(name);
  const shapes = storedShapes(id);
  expect(shapes.map((s) => s.shape.kind ?? s.shape.type)).toEqual(["rect", "ellipse", "image"]);
  expect(imageIds(id)).toEqual([shapes[2]!.shape.imageId]);

  await ready.getByRole("link", { name: "Open the room" }).click();
  await expect(page).toHaveURL(new RegExp(`/room/${id}$`));
  await settled(page);

  // It was a copy: the local board is as it was, and can be shared again.
  await page.goto("/draw");
  await settled(page);
  await shareButton(page).click();
  await expect(dialog).toContainText("3 shapes and 1 image");
  const second = newName();
  await dialog.getByLabel("Name the room").fill(second);
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(ready).toBeVisible();
  expect(imageIds(roomId(second))).toHaveLength(1);
  expect(imageIds(id)).toEqual([shapes[2]!.shape.imageId]);
  expect(errors).toEqual([]);
});

test("share: a taken name can be changed; a dropped upload is retried, without a second room", async ({ page, context }) => {
  const user = await signup("artist");
  await signInContext(context, user);
  await board(page, 2);
  const taken = newName();
  await shareButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Share a copy" });
  await dialog.getByLabel("Name the room").fill(taken);
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  const ready = page.getByRole("dialog", { name: "Your room is ready" });
  await expect(ready).toBeVisible();
  await ready.getByRole("button", { name: "Stay here" }).click();
  await expect(shareButton(page)).toBeFocused();

  // The second picture's upload fails once.
  let puts = 0;
  await page.route("**/room/*/images/*", (route) =>
    route.request().method() === "PUT" && ++puts === 2 ? route.abort() : route.continue()
  );
  await shareButton(page).click();
  await dialog.getByLabel("Name the room").fill(taken);
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("already exists");
  const name = newName();
  await dialog.getByLabel("Name the room").fill(name);
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("some images are missing");
  await expect(dialog).toContainText("1 of 2 images uploaded");
  expect(imageIds(roomId(name))).toHaveLength(1);
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(ready).toBeVisible();
  expect(imageIds(roomId(name))).toHaveLength(2);
  expect(puts).toBe(3);
  expect(Number(sql(`select count(*) from "Room" where "adminId"='${user.userId}'`))).toBe(2);
});

test("share: an empty board has nothing to share, and damaged shapes are left out", async ({ page, context }) => {
  await signInContext(context, await signup("artist"));
  await page.goto("/draw");
  await settled(page);
  await shareButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Share a copy" });
  await expect(dialog).toContainText("nothing on this board");
  await expect(dialog.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.keyboard.press("r");
  await drag(page, [300, 250], [400, 350]);
  await page.evaluate(
    () =>
      new Promise<void>((ok, no) => {
        const open = indexedDB.open("draw-app");
        open.onsuccess = () => {
          const tx = open.result.transaction("shapes", "readwrite");
          const message = JSON.stringify({ id: "bad", function: "draw", timestamp: 1, shape: { type: "rect", x: null, y: 0, width: 1, height: 1 } });
          tx.objectStore("shapes").add({ board: "default", id: "bad", message });
          tx.oncomplete = () => (open.result.close(), ok());
          tx.onerror = () => no(tx.error);
        };
      })
  );
  await shareButton(page).click();
  await expect(dialog).toContainText("1 shape");
  await expect(dialog).toContainText("1 damaged shape will be left out");
  const name = newName();
  await dialog.getByLabel("Name the room").fill(name);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Your room is ready" })).toBeVisible();
  expect(storedShapes(roomId(name))).toHaveLength(1);
});
