import { expect, test, type Page } from "@playwright/test";
import { createRoom, signup } from "../../lib/api";
import { drag, gotoCanvas, signInContext, trackErrors } from "../../lib/canvas";
import { storedComments, storedShapes } from "../../lib/db";
import { linkSwitch } from "../../lib/link";

const banner = (page: Page) => page.getByRole("status", { name: "Connection" });

/** With the comment tool, clicks a shape and posts a comment on it. */
async function commentOn(page: Page, at: [number, number], body: string) {
  await page.keyboard.press("c");
  await page.mouse.click(...at);
  const box = page.getByRole("region", { name: "Comments" }).getByRole("textbox", { name: "New comment" });
  await expect(box).toBeFocused();
  await page.keyboard.type(body);
  await page.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
}

test("comments written offline wait in an outbox, then save in order when the link is back", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  const user = await signup("writer");
  const room = await createRoom(user.token);
  await signInContext(page.context(), user);
  const link = await linkSwitch(page);
  await gotoCanvas(page, room.id);
  const panel = page.getByRole("region", { name: "Comments" });

  await page.keyboard.press("r");
  await drag(page, [200, 200], [400, 320]);
  await expect.poll(() => storedShapes(room.id).length).toBe(1);
  await commentOn(page, [300, 260], "Online first");
  await expect.poll(() => storedComments(room.id).length).toBe(1);
  await expect(panel.locator("[data-pending]")).toHaveCount(0);

  await test.step("offline: posting still works, and says it's waiting", async () => {
    link.set("refuse");
    await link.cut();
    await expect(banner(page)).toContainText("Connection lost", { timeout: 4000 });
    // A shape drawn offline, a thread on it, and a reply to that thread:
    // each needs the one before it on the server.
    await page.keyboard.press("r");
    await drag(page, [600, 200], [800, 320], { saved: false });
    await commentOn(page, [700, 260], "Drawn offline");
    const thread = panel.getByRole("article").filter({ hasText: "Drawn offline" });
    await thread.getByRole("textbox", { name: /^Reply on/ }).fill("And a reply");
    await thread.getByRole("textbox", { name: /^Reply on/ }).press("Enter");
    await expect(thread).toContainText("And a reply");
    await expect(thread.getByText("Waiting for the connection")).toHaveCount(2);
    // Resolving the online thread is queued too.
    await panel
      .getByRole("article")
      .filter({ hasText: "Online first" })
      .getByRole("button", { name: "Resolve", exact: true })
      .click();
    await expect(panel.getByRole("article").filter({ hasText: "Online first" })).toHaveCount(0);
    expect(storedComments(room.id).length, "nothing stored yet").toBe(1);
  });

  await test.step("leaving asks first, counting the comment writes too", async () => {
    await page.locator("a[title='Back to rooms']").click();
    await expect(page.getByText("4 changes not saved. Click again to leave anyway.")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/room/${room.id}$`));
  });

  await test.step("back online: the shape, then the thread, then the reply; the resolve too", async () => {
    link.set("pass");
    await expect(banner(page)).toHaveText("", { timeout: 15_000 });
    await expect.poll(() => storedComments(room.id).length, { timeout: 15_000 }).toBe(3);
    await expect(panel.locator("[data-pending]")).toHaveCount(0);
    const stored = storedComments(room.id);
    const root = stored.find((c) => c.body === "Drawn offline")!;
    expect(stored.find((c) => c.body === "And a reply")?.parentId).toBe(root.id);
    expect(stored.find((c) => c.body === "Online first")?.resolved).toBe(true);
    expect(storedShapes(room.id).length).toBe(2);
  });

  await test.step("a reload shows the same: nothing lost, nothing doubled", async () => {
    await gotoCanvas(page, room.id);
    await page.keyboard.press("c");
    await expect(panel.getByRole("article")).toHaveCount(1);
    await expect(panel.getByRole("article")).toContainText("And a reply");
    await expect(panel.getByRole("button", { name: "Resolved 1" })).toBeVisible();
  });

  expect(errors).toEqual([]);
});
