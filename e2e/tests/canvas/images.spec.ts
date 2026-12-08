import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createRoom, req, signup } from "../../lib/api";
import { button, drag, gotoCanvas, newCanvas, parkPointer, pixel, signInContext, trackErrors } from "../../lib/canvas";
import { sql, storedShapes } from "../../lib/db";
import { makePng } from "../../lib/png";

/** Pastes as the browser would: an image file and/or text on the clipboard. */
function paste(page: Page, { png, text }: { png?: Buffer; text?: string }) {
  return page.evaluate(
    ([b64, text]) => {
      const dt = new DataTransfer();
      if (b64) dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "shot.png", { type: "image/png" }));
      if (text) dt.setData("text/plain", text);
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    },
    [png?.toString("base64") ?? "", text ?? ""] as const
  );
}

/** Drops a file on the board at (x, y). */
function drop(page: Page, x: number, y: number, file: { bytes: Buffer; name: string; type: string }) {
  return page.evaluate(
    ([b64, name, type, x, y]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type }));
      const canvas = document.querySelector("canvas")!;
      for (const kind of ["dragover", "drop"]) {
        canvas.dispatchEvent(new DragEvent(kind, { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      }
    },
    [file.bytes.toString("base64"), file.name, file.type, x, y] as const
  );
}

/** Ctrl+C, as the browser fires it: what our copy put on the clipboard. */
function copy(page: Page) {
  return page.evaluate(() => {
    const dt = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true }));
    return dt.getData("text/plain");
  });
}

const images = (roomId: number) => storedShapes(roomId).filter((s) => s.shape.kind === "image");
const red = ([r, g, b]: number[]) => r! > 180 && g! < 90 && b! < 90;
const blue = ([r, g, b]: number[]) => r! < 90 && b! > 180;
const green = ([r, g, b]: number[]) => r! < 90 && g! > 160 && b! < 90;

test("images: paste a screenshot, drop a picture; everyone sees them", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  const { user: alice, room } = await newCanvas(page);
  const vic = await signup("vic");
  const viewCode = (await req("GET", "/rooms", alice.token)).body.rooms.find((r: { id: number }) => r.id === room.id).viewCode;
  await req("POST", "/room/join", vic.token, { code: viewCode });
  await req("POST", `/room/${room.id}/requests/${vic.userId}/approve`, alice.token);
  const vicCtx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  await signInContext(vicCtx, vic);
  const vicPage = await vicCtx.newPage();
  await vicPage.goto(`/room/${room.id}`); // a viewer: no Undo for gotoCanvas to wait on
  await expect(button(vicPage, "Comment")).toBeVisible();

  await test.step("paste: the picture lands under the pointer, at its size, selected", async () => {
    await page.mouse.move(600, 380);
    await paste(page, { png: makePng(200, 100) });
    await expect.poll(() => images(room.id).map((s) => s.shape)).toMatchObject([
      { type: "rect", kind: "image", x: 500, y: 330, width: 200, height: 100, imageId: expect.any(String) },
    ]);
    expect(sql(`select mime || ' ' || width || 'x' || height from "Image" where "roomId"=${room.id}`)).toBe("image/png 200x100");
    await expect(button(page, "Select")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Stroke style" }), "colours mean nothing to a picture").toHaveCount(0);
    await parkPointer(page);
    expect(red(await pixel(page, 540, 380)), "left half").toBe(true);
    expect(blue(await pixel(page, 660, 380)), "right half").toBe(true);
  });

  await test.step("others see it too, loaded from the server", async () => {
    await parkPointer(vicPage);
    await expect.poll(async () => red(await pixel(vicPage, 540, 380))).toBe(true);
    expect(blue(await pixel(vicPage, 660, 380))).toBe(true);
  });

  await test.step("a viewer can't add images", async () => {
    await vicPage.mouse.move(300, 300);
    await paste(vicPage, { png: makePng(40, 40) });
    await drop(vicPage, 300, 300, { bytes: makePng(40, 40), name: "a.png", type: "image/png" });
    await vicPage.waitForTimeout(500);
    expect(Number(sql(`select count(*) from "Image" where "roomId"=${room.id}`))).toBe(1);
  });

  // Straight after the paste, with no click: a selection that wasn't clicked
  // must resize too.
  await test.step("resizing keeps its proportions", async () => {
    await drag(page, [710, 440], [810, 440]); // the se handle, outward
    await expect.poll(() => images(room.id)[0]!.shape).toMatchObject({ x: 500, y: 330, width: 300, height: 150 });
  });

  await test.step("drop: where it's dropped; anything but an image is refused", async () => {
    const square = makePng(60, 60, () => [40, 200, 60]);
    await drop(page, 300, 600, { bytes: square, name: "green.png", type: "image/png" });
    await expect.poll(() => images(room.id).length).toBe(2);
    expect(images(room.id)[1]!.shape).toMatchObject({ x: 270, y: 570, width: 60, height: 60 });
    await parkPointer(page);
    expect(green(await pixel(page, 300, 600))).toBe(true);
    await drop(page, 300, 300, { bytes: Buffer.from("hello"), name: "notes.txt", type: "text/plain" });
    await expect(page.getByRole("alert", { name: "Images" })).toHaveText(/Only images can be dropped on the board/);
    expect(images(room.id).length).toBe(2);
  });

  await test.step("a big picture is shrunk before it's sent", async () => {
    await page.mouse.move(600, 380);
    await paste(page, { png: makePng(3000, 300) });
    await expect.poll(() => images(room.id).length).toBe(3);
    // 2560 px at most a side, re-encoded as WebP.
    expect(sql(`select mime || ' ' || width || 'x' || height from "Image" where "roomId"=${room.id} order by "createdAt" desc limit 1`)).toBe(
      "image/webp 2560x256"
    );
    await page.keyboard.press("Delete");
    await expect.poll(() => images(room.id).length).toBe(2);
  });

  await test.step("after a reload it's still there", async () => {
    await page.reload();
    await page.locator("canvas").waitFor();
    await parkPointer(page);
    await expect.poll(async () => red(await pixel(page, 560, 400))).toBe(true);
  });

  await test.step("SVG export carries the pictures themselves", async () => {
    await page.keyboard.press("v");
    await page.keyboard.press("Control+a");
    const download = page.waitForEvent("download");
    await button(page, "Export as").click();
    await page.getByRole("menu", { name: "Export as" }).getByRole("menuitem", { name: /^svg/i }).click();
    const svg = readFileSync((await (await download).path())!).toString("utf8");
    expect(svg.match(/<image [^>]*href="data:image\/png;base64,/g)?.length).toBe(2);
  });

  await test.step("copied into another room, the pictures are copied there too", async () => {
    await page.mouse.click(1000, 650);
    await page.mouse.click(650, 400); // the big picture
    const clip = await copy(page);
    expect(JSON.parse(clip)).toMatchObject({ type: "draw.app/shapes", room: room.id });
    const other = await createRoom(alice.token);
    await gotoCanvas(page, other.id);
    await page.mouse.move(640, 360);
    await paste(page, { text: clip });
    await expect.poll(() => images(other.id).length).toBe(1);
    const [copied] = images(other.id);
    expect(copied!.shape.imageId).not.toBe(images(room.id)[0]!.shape.imageId);
    expect(sql(`select count(*) from "Image" where "roomId"=${other.id} and id='${copied!.shape.imageId}'`)).toBe("1");
    await parkPointer(page);
    expect(red(await pixel(page, 540, 360))).toBe(true);
  });

  expect(errors).toEqual([]);
  await vicCtx.close();
});
