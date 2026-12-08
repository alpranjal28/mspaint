import { expect, test, type Page } from "@playwright/test";
import { req, signup } from "../../lib/api";
import { button, drag, gotoCanvas, newCanvas, parkPointer, pixel, signInContext, trackErrors } from "../../lib/canvas";
import { storedComments } from "../../lib/db";

/**
 * Whether a comment pin is drawn beside the rectangle's top-right corner: a sun
 * bubble, or cobalt while its thread is open in the panel. Sampled beside
 * the count in its middle.
 */
async function pinShown(page: Page) {
  const [r, g, b] = await pixel(page, 509, 180);
  const sun = r > 230 && g > 170 && g < 215 && b < 100;
  const cobalt = r < 80 && g > 70 && g < 110 && b > 230;
  return sun || cobalt;
}

test("comments: pin one to a shape, talk it over live, resolve it", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  const { user: alice, room } = await newCanvas(page);
  const panel = page.getByRole("region", { name: "Comments" });

  await page.keyboard.press("r");
  await drag(page, [300, 200], [500, 350]);
  await page.keyboard.press("Escape");

  await test.step("C, click a shape: a comment box on it", async () => {
    await page.keyboard.press("c");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("No comments yet");
    await page.mouse.click(700, 500); // nothing there
    await expect(panel).toContainText("Click a shape to comment on it.");
    await page.mouse.click(400, 275); // inside the outline
    const box = panel.getByRole("textbox", { name: "New comment" });
    await expect(box).toBeFocused();
    await expect(panel.getByRole("region", { name: "New comment" })).toContainText("On Rectangle");
    await page.keyboard.type("Make this wider");
    await page.keyboard.press("Enter");
    await expect(box).toHaveCount(0);
    await expect(panel.getByRole("article", { name: "Comment on Rectangle" })).toContainText("Make this wider");
    expect(storedComments(room.id)).toMatchObject([{ body: "Make this wider", parentId: null, userId: alice.userId }]);
    await parkPointer(page);
    await expect.poll(() => pinShown(page), "a pin on the shape").toBe(true);
  });

  const bob = await signup("bob");
  await req("POST", "/room/join", bob.token, { code: room.shareCode });
  await req("POST", `/room/${room.id}/requests/${bob.userId}/approve`, alice.token);
  const bobContext = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  await signInContext(bobContext, bob);
  const bobPage = await bobContext.newPage();
  await gotoCanvas(bobPage, room.id);
  const bobPanel = bobPage.getByRole("region", { name: "Comments" });

  await test.step("someone else sees the pin, opens it and replies; it shows up live", async () => {
    await bobPage.mouse.move(1150, 90);
    await expect.poll(() => pinShown(bobPage)).toBe(true);
    await bobPage.mouse.move(515, 185);
    await expect(bobPage.locator("canvas"), "a pointer over the pin").toHaveCSS("cursor", "pointer");
    await bobPage.mouse.click(515, 185);
    await expect(bobPanel).toContainText("Make this wider");
    await bobPanel.getByRole("textbox", { name: "Reply on Rectangle" }).fill("On it");
    await bobPanel.getByRole("textbox", { name: "Reply on Rectangle" }).press("Enter");
    await expect(panel.getByRole("article")).toContainText("On it");
    await expect(panel.getByRole("article")).toContainText("bob");
  });

  await test.step("resolving takes the pin away, for everyone; it can be reopened", async () => {
    await panel.getByRole("button", { name: "Resolve", exact: true }).click();
    await expect(bobPanel).toContainText("All resolved.");
    await expect.poll(() => pinShown(bobPage), "the pin is gone").toBe(false);
    await bobPanel.getByRole("button", { name: "Resolved 1" }).click();
    await expect(bobPanel.getByRole("article")).toContainText(`Resolved by ${alice.username}`);
    await bobPanel.getByRole("button", { name: "Reopen", exact: true }).click();
    await expect(panel.getByRole("article")).toContainText("Make this wider");
    await expect.poll(() => pinShown(page)).toBe(true);
  });

  await test.step("only the author (or the owner) may delete", async () => {
    const article = bobPanel.getByRole("article");
    await expect(article.getByRole("button", { name: "Delete bob's comment" })).toHaveCount(1);
    await expect(article.getByRole("button", { name: `Delete ${alice.username}'s comment` })).toHaveCount(0);
    await article.hover();
    await article.getByRole("button", { name: "Delete bob's comment" }).click();
    await article.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(panel.getByRole("article")).not.toContainText("On it");
  });

  await test.step("an erased shape keeps its thread; undo brings the pin back", async () => {
    await page.keyboard.press("v");
    await page.mouse.click(300, 275); // the outline
    await page.keyboard.press("Delete");
    await expect(panel.getByRole("article")).toContainText("Deleted shape");
    await page.keyboard.press("Control+z");
    await expect(panel.getByRole("article").getByRole("button", { name: "Rectangle" })).toBeVisible();
  });

  await test.step("a thread's shape name shows it on the canvas", async () => {
    await page.keyboard.press("h");
    await drag(page, [700, 500], [200, 150]); // pan it far away
    await panel.getByRole("article").getByRole("button", { name: "Rectangle" }).click();
    await page.waitForTimeout(600);
    await parkPointer(page);
    const [r, g, b] = await pixel(page, page.viewportSize()!.width / 2 - 100, page.viewportSize()!.height / 2);
    expect(Math.min(r, g, b), "the rectangle's left edge, centred").toBeGreaterThan(200);
  });

  await bobContext.close();
  expect(errors).toEqual([]);
});

test("comments: viewers can comment too", async ({ page, browser }) => {
  const { user: alice, room } = await newCanvas(page);
  await page.keyboard.press("r");
  await drag(page, [300, 200], [500, 350]);
  const vic = await signup("vic");
  const viewCode = (await req("GET", "/rooms", alice.token)).body.rooms.find((r: any) => r.id === room.id).viewCode;
  await req("POST", "/room/join", vic.token, { code: viewCode });
  await req("POST", `/room/${room.id}/requests/${vic.userId}/approve`, alice.token);
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  await signInContext(ctx, vic);
  const vicPage = await ctx.newPage();
  await vicPage.goto(`/room/${room.id}`);
  await expect(button(vicPage, "Comment")).toBeVisible();
  await vicPage.waitForTimeout(600);
  await vicPage.keyboard.press("c");
  await vicPage.mouse.click(400, 275);
  await expect(vicPage.getByRole("textbox", { name: "New comment" })).toBeFocused();
  await vicPage.keyboard.type("Looks good to me");
  await vicPage.keyboard.press("Enter");
  await expect.poll(() => storedComments(room.id).map((c) => c.body)).toEqual(["Looks good to me"]);
  await expect.poll(() => pinShown(page), "the owner sees the pin").toBe(true);
  await ctx.close();
});

test("comments: @mention someone; they get a badge until they look", async ({ page, browser }) => {
  test.setTimeout(60_000);
  const { user: alice, room } = await newCanvas(page);
  await page.keyboard.press("r");
  await drag(page, [300, 200], [500, 350]);
  const bob = await signup("bob");
  await req("POST", "/room/join", bob.token, { code: room.shareCode });
  await req("POST", `/room/${room.id}/requests/${bob.userId}/approve`, alice.token);
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  await signInContext(ctx, bob);
  const bobPage = await ctx.newPage();
  await gotoCanvas(bobPage, room.id);
  const badge = bobPage.locator("button[aria-label='Comment']:visible [data-badge]");
  await expect(badge).toHaveCount(0);

  await test.step("typing @ offers the room's people; picking one mentions them", async () => {
    await page.reload(); // knows bob is a member now
    await page.locator("canvas").waitFor();
    await page.waitForTimeout(600);
    await page.keyboard.press("c");
    await page.mouse.click(400, 275);
    await expect(page.getByRole("textbox", { name: "New comment" })).toBeFocused();
    await page.keyboard.type("Hey @b");
    const list = page.getByRole("listbox", { name: "Mention someone" });
    await expect(list.getByRole("option")).toHaveText(["bob"]);
    await page.keyboard.press("Enter");
    await page.keyboard.type("can you check?");
    await expect(page.getByRole("textbox", { name: "New comment" })).toHaveValue("Hey @bob can you check?");
    await page.keyboard.press("Enter");
    const mention = page.getByRole("article").locator("[data-mention]");
    await expect(mention).toHaveText("@bob");
  });

  await test.step("bob gets a badge on the Comment tool, live, and it lasts a reload", async () => {
    await expect(badge).toHaveText("1");
    await bobPage.reload();
    await bobPage.locator("canvas").waitFor();
    await expect(badge).toHaveText("1");
  });

  await test.step("opening comments clears it, and flags the thread", async () => {
    await bobPage.keyboard.press("c");
    const panel = bobPage.getByRole("region", { name: "Comments" });
    await expect(panel.getByRole("article")).toContainText("Mentions you");
    await expect(panel.locator(`[data-mention='${bob.userId}']`)).toHaveText("@bob");
    await expect(badge).toHaveCount(0);
    await bobPage.reload();
    await bobPage.locator("canvas").waitFor();
    await bobPage.waitForTimeout(800);
    await expect(badge, "read on the server too").toHaveCount(0);
  });
  await ctx.close();
});
