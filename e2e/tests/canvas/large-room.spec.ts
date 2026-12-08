import { expect, test } from "@playwright/test";
import { connect, createRoom, signup } from "../../lib/api";
import { button, drag, gotoCanvas, parkPointer, pixel, signInContext, trackErrors } from "../../lib/canvas";
import { insertStoredShape, sql } from "../../lib/db";

/** `n` small outlined rects in the top-left corner, stored oldest first. */
function seed(roomId: number, n: number) {
  sql(`insert into "Chat" ("roomId","userId",message,"shapeId","updatedAt")
       select ${roomId}, "adminId", m::text, m->>'id', now() from "Room",
         lateral (select json_build_object('id','bulk'||g,'function','draw','timestamp',g,'color','#868E96','strokeWidth',1,
           'shape', json_build_object('type','rect','x',20 + (g % 40) * 4,'y',120 + (g / 40) * 4,'width',3,'height',3)) m
         from generate_series(1, ${n}) g) s
       where "Room".id = ${roomId}`);
}

/** A solid yellow block: easy to see by pixel. */
const block = (id: string, x: number, y: number) => ({
  id,
  function: "draw",
  shape: { type: "rect", x, y, width: 120, height: 90 },
  color: "#FFD43B",
  fillColor: "#FFD43B",
  fill: "solid",
  strokeWidth: 2,
  timestamp: Date.now(),
});
const yellowAt = async (page: import("@playwright/test").Page, x: number, y: number) => {
  const [r, g, b] = await pixel(page, x, y);
  return r > b + 30 && g > b + 30;
};

test("a big room loads page by page, and all of it shows", async ({ page }) => {
  const errors = trackErrors(page);
  const user = await signup("artist");
  const room = await createRoom(user.token);
  seed(room.id, 2500);
  insertStoredShape(room.id, block("newest", 600, 300)); // on the last page
  const pages: string[] = [];
  page.on("request", (r) => r.url().includes(`/room/${room.id}/shapes`) && pages.push(r.url()));
  await signInContext(page.context(), user);
  await gotoCanvas(page, room.id);
  await parkPointer(page);
  await expect.poll(() => yellowAt(page, 660, 345)).toBe(true);
  expect(new Set(pages.map((u) => new URL(u).searchParams.get("after"))).size, "three pages").toBeGreaterThanOrEqual(3);
  expect(errors).toEqual([]);
});

test("changes made while the board is still loading are kept", async ({ page }) => {
  const user = await signup("artist");
  const room = await createRoom(user.token);
  insertStoredShape(room.id, block("early", 100, 300)); // first page
  seed(room.id, 1200);
  insertStoredShape(room.id, block("doomed", 600, 300)); // second page
  await signInContext(page.context(), user);

  // Hold back every page after the first.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route(`**/room/${room.id}/shapes?after=*`, async (route) => {
    if (!route.request().url().endsWith("after=0")) await held;
    await route.continue();
  });
  await page.goto(`/room/${room.id}`);
  await page.locator("canvas").waitFor();
  await parkPointer(page);
  await expect.poll(() => yellowAt(page, 160, 345), "first page drawn").toBe(true);

  // Someone else erases a shape that hasn't loaded yet, and draws a new one.
  const other = await connect(user.token);
  other.send({ type: "subscribe", roomId: room.id });
  await new Promise((r) => setTimeout(r, 300));
  other.send({ type: "chat", roomId: room.id, message: JSON.stringify({ function: "erase", id: "doomed", timestamp: Date.now() }) });
  other.send({ type: "chat", roomId: room.id, message: JSON.stringify(block("fresh", 900, 300)) });
  await expect.poll(() => yellowAt(page, 960, 345), "their new shape").toBe(true);

  release();
  await page.waitForTimeout(1200);
  expect(await yellowAt(page, 660, 345), "the erased shape stays gone").toBe(false);
  expect(await yellowAt(page, 960, 345), "the new one stays").toBe(true);
  other.ws.close();
});

test("shapes off screen appear when you pan to them", async ({ page }) => {
  const user = await signup("artist");
  const room = await createRoom(user.token);
  insertStoredShape(room.id, block("far", 1500, 300)); // right of a 1280px window
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInContext(page.context(), user);
  await gotoCanvas(page, room.id);
  await button(page, "Hand").click();
  await drag(page, [900, 500], [300, 500], { steps: 12 });
  await parkPointer(page);
  await expect.poll(() => yellowAt(page, 960, 345)).toBe(true);
});
