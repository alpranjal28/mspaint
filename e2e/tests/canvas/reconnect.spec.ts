import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { createRoom, signup } from "../../lib/api";
import { button, drag, gotoCanvas, parkPointer, pixel, signInContext, trackErrors } from "../../lib/canvas";
import { insertStoredShape, storedShapes } from "../../lib/db";

/**
 * Puts the page's live connection behind a switch:
 * - "pass": through to the real server;
 * - "refuse": new connections close at once (the server is unreachable);
 * - "silent": connected, but nothing gets through either way (bad wifi that
 *   never closes the socket).
 */
async function linkSwitch(page: Page) {
  let mode: "pass" | "refuse" | "silent" = "pass";
  const open = new Map<WebSocketRoute, WebSocketRoute>();
  await page.routeWebSocket(/:8080/, (ws) => {
    if (mode === "refuse") return void ws.close({ code: 1011, reason: "test: refused" });
    const server = ws.connectToServer();
    open.set(ws, server);
    ws.onClose(() => open.delete(ws));
    ws.onMessage((m) => mode === "pass" && server.send(m));
    server.onMessage((m) => mode === "pass" && ws.send(m));
  });
  return {
    set: (m: typeof mode) => (mode = m),
    /** Drops every open connection, as a network failure would (the server's heartbeat ends its side). */
    cut: async () => {
      for (const [ws, server] of [...open]) {
        await server.close();
        await ws.close({ code: 1011, reason: "test: cut" });
      }
    },
  };
}

const banner = (page: Page) => page.getByRole("status", { name: "Connection" });

test("edits made while the connection is down are kept, then saved when it's back", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  const user = await signup("artist");
  const room = await createRoom(user.token);
  await signInContext(page.context(), user);
  const link = await linkSwitch(page);
  await gotoCanvas(page, room.id);

  await test.step("online: a shape saves as usual, quietly", async () => {
    await page.keyboard.press("r");
    await drag(page, [200, 200], [300, 280]);
    await expect.poll(() => storedShapes(room.id).length).toBe(1);
    await expect(banner(page)).toHaveText("");
  });

  await test.step("the link drops: the canvas stays and says so", async () => {
    link.set("refuse");
    await link.cut();
    await expect(banner(page)).toContainText("Connection lost", { timeout: 4000 });
    await expect(page.getByText("Offline", { exact: true }).locator("visible=true")).toBeVisible();
    await expect(page.locator("canvas")).toBeVisible();
  });

  await test.step("drawing offline queues the changes, and says how many", async () => {
    await page.keyboard.press("r");
    await drag(page, [400, 200], [500, 280]);
    await page.keyboard.press("r");
    await drag(page, [600, 200], [700, 280]);
    await expect(banner(page)).toContainText("2 changes waiting");
    expect(storedShapes(room.id).length, "not stored yet").toBe(1);
  });

  await test.step("leaving with unsaved changes asks first", async () => {
    await page.locator("a[title='Back to rooms']").click();
    await expect(page.getByText("2 changes not saved. Click again to leave anyway.")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/room/${room.id}$`));
  });

  await test.step("back online: the queue is saved and the board catches up", async () => {
    // Someone else drew while we were away.
    insertStoredShape(room.id, {
      id: "while-away",
      function: "draw",
      shape: { type: "rect", x: 300, y: 420, width: 160, height: 120 },
      color: "#FFD43B",
      strokeWidth: 2,
      fill: "solid",
      timestamp: Date.now(),
    });
    link.set("pass");
    // Skip the backoff wait if there is one (a retry may already be under way).
    await page.getByRole("button", { name: "Retry now" }).click({ timeout: 1000 }).catch(() => {});
    await expect(banner(page)).toContainText("Back online. Everything's saved.", { timeout: 15_000 });
    await expect(page.getByText("Live", { exact: true }).locator("visible=true")).toBeVisible();
    await expect(page.getByRole("group", { name: "People in this room" }).getByRole("button"), "no ghost of our old connection").toHaveCount(0);
    const ids = storedShapes(room.id).map((s) => s.id);
    expect(ids.length).toBe(4);
    expect(new Set(ids).size, "nothing stored twice").toBe(4);
    await parkPointer(page);
    const [r, g, b] = await pixel(page, 380, 480);
    expect(r, "their shape shows up").toBeGreaterThan(b + 30);
    expect(g).toBeGreaterThan(b + 30);
    await expect(banner(page)).toHaveText("", { timeout: 5000 });
  });

  expect(errors).toEqual([]);
});

test("a link that goes quiet without closing is noticed", async ({ page }) => {
  test.setTimeout(60_000);
  const user = await signup("artist");
  const room = await createRoom(user.token);
  await signInContext(page.context(), user);
  const link = await linkSwitch(page);
  await gotoCanvas(page, room.id);

  link.set("silent");
  // The heartbeat gives up after 12s of silence.
  await expect(banner(page)).toContainText("Connection lost", { timeout: 20_000 });
  await page.keyboard.press("r");
  await drag(page, [200, 200], [300, 280]);
  await expect(banner(page)).toContainText("1 change waiting");

  link.set("pass");
  await page.getByRole("button", { name: "Retry now" }).click({ timeout: 1000 }).catch(() => {});
  await expect(banner(page)).toContainText("Back online", { timeout: 15_000 });
  expect(storedShapes(room.id).length).toBe(1);
});
