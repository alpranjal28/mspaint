import { expect, test, type Page } from "@playwright/test";
import { connect, req, signup, sleep, waitFor, type TestUser } from "../../lib/api";
import { gotoCanvas, newCanvas, signInContext, trackErrors } from "../../lib/canvas";

const zoomShown = async (page: Page) =>
  Number((await page.locator("[role=group][aria-label=Zoom] button[aria-label*='%']:visible").first().textContent())!.replace("%", ""));
const following = (page: Page) => page.getByRole("status").filter({ hasText: "Following" });
const people = (page: Page) => page.locator("[role=group][aria-label='People in this room'] button[aria-label*='ollow ']");
const followers = (page: Page) => page.getByRole("button", { name: /^Followers:/ });

test("presence: who's here, and following someone's view", async ({ page, browser }) => {
  const errors = trackErrors(page);
  const { user: alice, room } = await newCanvas(page);

  // Bob joins properly (request, approval) and opens the room in his own browser.
  const bob: TestUser = await signup("Bob");
  await req("POST", "/room/join", bob.token, { code: room.shareCode });
  await req("POST", `/room/${room.id}/requests/${bob.userId}/approve`, alice.token);
  const bobContext = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  await signInContext(bobContext, bob);
  const bobPage = await bobContext.newPage();
  const bobErrors = trackErrors(bobPage);

  await test.step("each sees the other arrive", async () => {
    await expect(people(page)).toHaveCount(0);
    await gotoCanvas(bobPage, room.id);
    await expect(page.getByRole("button", { name: "Follow Bob" })).toBeVisible();
    await expect(bobPage.getByRole("button", { name: `Follow ${alice.username}` })).toBeVisible();
    await expect(page.getByRole("button", { name: "Follow Bob" })).toHaveText("B");
  });

  await test.step("the room's list over the socket, and nothing for outsiders", async () => {
    const carol = await signup("Carol");
    const outsider = await connect(carol.token);
    outsider.send({ type: "presence-request", roomId: room.id });
    outsider.send({ type: "viewport", roomId: room.id, x: 0, y: 0, scale: 1, width: 10, height: 10 });
    await sleep(400);
    expect(outsider.inbox.filter((m) => m.type === "presence")).toHaveLength(0);
    outsider.ws.close();

    const probe = await connect(alice.token);
    probe.send({ type: "subscribe", roomId: room.id });
    await waitFor(() => probe.inbox.find((m) => m.type === "subscribed"));
    probe.send({ type: "presence-request", roomId: room.id });
    const list = await waitFor(() => probe.inbox.find((m) => m.type === "presence"));
    expect(list.users.map((u: any) => u.username).sort()).toEqual(["Bob", alice.username].sort());
    expect(list.users.every((u: any) => typeof u.connId === "string")).toBe(true);
    probe.ws.close();
    // Closing the probe tab removes it from the others' lists again.
    await expect(people(page)).toHaveCount(1);
  });

  await test.step("following copies Bob's view, and keeps up with it", async () => {
    await bobPage.keyboard.press("+");
    await bobPage.keyboard.press("+"); // 150%
    await expect.poll(() => zoomShown(bobPage)).toBe(150);
    await page.getByRole("button", { name: "Follow Bob" }).click();
    await expect(following(page)).toContainText("Following Bob");
    await expect.poll(() => zoomShown(page)).toBe(150); // same screen size: same zoom
    await bobPage.keyboard.press("+"); // 200%
    await expect.poll(() => zoomShown(page)).toBe(200);
    await expect(page.getByRole("button", { name: "Stop following Bob" })).toHaveAttribute("aria-pressed", "true");
  });

  await test.step("Bob sees he's followed, and by whom", async () => {
    await expect(followers(bobPage)).toHaveAccessibleName("Followers: 1 following you");
    await expect(followers(bobPage)).toBeVisible();
    await expect(followers(page)).toHaveCount(0); // nobody follows Alice
    await followers(bobPage).click();
    const list = bobPage.getByRole("dialog", { name: "Followers" });
    await expect(list).toContainText("1 person following you");
    await expect(list.getByRole("listitem")).toHaveText([alice.username]);
    await bobPage.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(followers(bobPage)).toBeFocused();
  });

  await test.step("moving the view yourself stops following", async () => {
    await page.keyboard.press("-");
    await expect(following(page)).toHaveCount(0);
    await expect(followers(bobPage)).toHaveCount(0); // Bob hears it stopped
    await bobPage.keyboard.press("Shift+Digit0");
    await sleep(500);
    expect(await zoomShown(page)).toBe(150); // didn't follow Bob back to 100%
  });

  await test.step("the Stop button and Esc also stop it", async () => {
    await page.getByRole("button", { name: "Follow Bob" }).click();
    await expect.poll(() => zoomShown(page)).toBe(100);
    await following(page).getByRole("button", { name: "Stop" }).click();
    await expect(following(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Follow Bob" }).click();
    await expect(following(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(following(page)).toHaveCount(0);
  });

  await test.step("when Bob leaves, he's gone from the list and no longer followed", async () => {
    await page.getByRole("button", { name: "Follow Bob" }).click();
    await expect(following(page)).toBeVisible();
    await bobContext.close();
    await expect(people(page)).toHaveCount(0);
    await expect(following(page)).toHaveCount(0);
  });

  expect(errors).toEqual([]);
  expect(bobErrors).toEqual([]);
});

test("following keeps their zoom on any screen size, and two people can follow each other", async ({ page, browser }) => {
  const { user: alice, room } = await newCanvas(page); // 1200 x 760
  const carol: TestUser = await signup("Carol");
  await req("POST", "/room/join", carol.token, { code: room.shareCode });
  await req("POST", `/room/${room.id}/requests/${carol.userId}/approve`, alice.token);
  // A bigger screen than Alice's.
  const carolContext = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  await signInContext(carolContext, carol);
  const carolPage = await carolContext.newPage();
  await gotoCanvas(carolPage, room.id);
  await expect(page.getByRole("button", { name: "Follow Carol" })).toBeVisible();

  await test.step("a smaller screen following a bigger one keeps its zoom (fitting it all would be 75%)", async () => {
    await carolPage.keyboard.press("+"); // 125%
    await expect.poll(() => zoomShown(carolPage)).toBe(125);
    await carolPage.keyboard.press("+"); // 150%
    await expect.poll(() => zoomShown(carolPage)).toBe(150);
    await page.getByRole("button", { name: "Follow Carol" }).click();
    await expect.poll(() => zoomShown(page)).toBe(150);
  });

  await test.step("following each other settles on one view instead of zooming out", async () => {
    await carolPage.getByRole("button", { name: `Follow ${alice.username}` }).click();
    await expect(following(carolPage)).toBeVisible();
    // Each is followed by the other.
    await expect(followers(page)).toHaveAccessibleName("Followers: 1 following you");
    await expect(followers(carolPage)).toHaveAccessibleName("Followers: 1 following you");
    await sleep(2_000); // several rounds of views sent back and forth
    expect(await zoomShown(page)).toBe(150);
    expect(await zoomShown(carolPage)).toBe(150);
    await expect(following(page)).toBeVisible();
  });
  await carolContext.close();
});
