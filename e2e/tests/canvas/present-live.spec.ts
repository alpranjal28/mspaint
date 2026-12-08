import { expect, test, type Browser, type Page } from "@playwright/test";
import { createRoom, req, signup, type TestUser } from "../../lib/api";
import { button, gotoCanvas, signInContext, trackErrors } from "../../lib/canvas";
import { insertStoredShape } from "../../lib/db";

/**
 * A page signed in as `user`, on the room's canvas. `midway`: a presentation
 * is on, so the canvas opens on it, without the tools gotoCanvas waits for.
 */
async function open(browser: Browser, user: TestUser, roomId: number, midway = false) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  await signInContext(ctx, user);
  const page = await ctx.newPage();
  if (midway) await page.goto(`/room/${roomId}`);
  else await gotoCanvas(page, roomId);
  return page;
}

const followBar = (page: Page) => page.getByRole("region", { name: "Presentation" });
const ownBar = (page: Page) => page.getByRole("region", { name: "Presenting" });
/** The presenter's count of who follows along ("Audience: 2 following · 1 stepped out"). */
const audience = (page: Page) => ownBar(page).getByRole("button", { name: /^Audience: / });
/** "Alice is presenting · Follow along", once you've stepped out. */
const followPill = (page: Page) =>
  page.getByRole("status").filter({ has: page.getByRole("button", { name: "Follow along" }) });

test("presenting to the room: everyone follows along live, and can step out and back", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  const [alice, bob, carol] = await Promise.all([signup("alice"), signup("bob"), signup("carol")]);
  const room = await createRoom(alice.token);
  for (const u of [bob, carol]) {
    await req("POST", "/room/join", u.token, { code: room.shareCode });
    await req("POST", `/room/${room.id}/requests/${u.userId}/approve`, alice.token);
  }
  // Three frames, in a row, presented in name order: One, Three, Two.
  ["One", "Two", "Three"].forEach((name, i) =>
    insertStoredShape(room.id, {
      id: `f${i}`,
      function: "draw",
      shape: { type: "rect", kind: "frame", label: name, x: i * 500, y: 0, width: 400, height: 300 },
    })
  );

  await signInContext(page.context(), alice);
  await gotoCanvas(page, room.id);
  const bobPage = await open(browser, bob, room.id);
  const bobErrors = trackErrors(bobPage);

  await test.step("Alice presents: Bob's screen follows, frame by frame", async () => {
    await button(page, "Present").click();
    await expect(ownBar(page).getByRole("status")).toHaveText("One1 / 3");
    const bar = followBar(bobPage);
    await expect(bar.getByRole("status")).toContainText(`${alice.username} is presenting · One`);
    await expect(bar.getByRole("status")).toContainText("1 / 3");
    await expect(button(bobPage, "Rectangle"), "Bob's tools are out of the way").toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expect(bar.getByRole("status")).toContainText("Three");
    // Bob's keys don't move the presentation.
    await bobPage.keyboard.press("ArrowRight");
    await expect(ownBar(page).getByRole("status")).toHaveText("Three2 / 3");
    await expect(bar.getByRole("status")).toContainText("2 / 3");
  });

  const carolPage = await open(browser, carol, room.id, true);
  await test.step("Carol joins mid-way: she lands on the frame on show", async () => {
    await expect(followBar(carolPage).getByRole("status")).toContainText("Three");
  });

  await test.step("Alice sees who's following", async () => {
    await expect(audience(page)).toHaveAttribute("aria-label", "Audience: 2 following");
  });

  await test.step("Bob steps out (Esc), and can follow along again", async () => {
    await bobPage.keyboard.press("Escape");
    await expect(followBar(bobPage)).toHaveCount(0);
    await expect(followPill(bobPage)).toContainText(`${alice.username} is presenting`);
    await expect(button(bobPage, "Rectangle")).toBeVisible();
    await expect(audience(page)).toHaveAttribute("aria-label", "Audience: 1 following · 1 stepped out");
    // Who: Carol follows, Bob stepped out. Esc closes the list, not the presentation.
    await audience(page).click();
    const list = page.getByRole("dialog", { name: "Audience" });
    await expect(list).toContainText(`1 person following${carol.username}`);
    await expect(list).toContainText(`Stepped out${bob.username}`);
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(ownBar(page)).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(followBar(carolPage).getByRole("status")).toContainText("Two");
    await expect(followBar(bobPage), "out means out").toHaveCount(0);
    await bobPage.getByRole("button", { name: "Follow along" }).click();
    await expect(followBar(bobPage).getByRole("status")).toContainText("Two");
    await expect(followPill(bobPage)).toHaveCount(0);
    await expect(audience(page)).toHaveAttribute("aria-label", "Audience: 2 following");
  });

  await test.step("someone else presents: they take over, Alice follows them", async () => {
    await carolPage.keyboard.press("Escape");
    await button(carolPage, "Present").click();
    await expect(ownBar(carolPage).getByRole("status")).toHaveText("One1 / 3");
    // Alice and Bob follow Carol now.
    await expect(audience(carolPage)).toHaveAttribute("aria-label", "Audience: 2 following");
    await expect(ownBar(page)).toHaveCount(0);
    await expect(followBar(page).getByRole("status")).toContainText(`${carol.username} is presenting · One`);
    await expect(followBar(bobPage).getByRole("status")).toContainText(`${carol.username} is presenting · One`);
  });

  await test.step("the presenter stops (or leaves): everyone is back on the board", async () => {
    await carolPage.keyboard.press("Escape");
    await expect(followBar(page)).toHaveCount(0);
    await expect(followBar(bobPage)).toHaveCount(0);
    await expect(followPill(bobPage)).toHaveCount(0);
    await expect(button(page, "Rectangle")).toBeVisible();

    await button(bobPage, "Present").click();
    await expect(followBar(page).getByRole("status")).toContainText(`${bob.username} is presenting`);
    await bobPage.context().close(); // Bob's tab goes away mid-presentation
    await expect(followBar(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(followBar(carolPage)).toHaveCount(0);
  });

  expect(errors).toEqual([]);
  expect(bobErrors).toEqual([]);
  await carolPage.context().close();
});
