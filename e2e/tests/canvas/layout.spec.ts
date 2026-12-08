import { expect, test } from "@playwright/test";
import { connect, createRoom, signup } from "../../lib/api";
import { drag, gotoCanvas, newCanvas, signInContext } from "../../lib/canvas";

test("the top bar's back button, tools and people never overlap", async ({ page }) => {
  test.setTimeout(90_000);
  const user = await signup("artist");
  const room = await createRoom(user.token);
  // A full people list (one avatar per connection): its widest.
  const peers = await Promise.all(Array.from({ length: 6 }, () => connect(user.token)));
  peers.forEach((p) => p.send({ type: "subscribe", roomId: room.id }));
  await signInContext(page.context(), user);

  for (const width of [640, 768, 1024, 1280, 1440, 1720, 1899, 1900, 2560]) {
    await page.setViewportSize({ width, height: 800 });
    await gotoCanvas(page, room.id);
    await expect(page.getByRole("group", { name: "People in this room" }).getByRole("button").first()).toBeVisible();
    const r = await page.evaluate(() => {
      const shown = (el: Element | null | undefined) =>
        el && (el as HTMLElement).offsetParent !== null ? el.getBoundingClientRect() : null;
      const bar = Array.from(document.querySelectorAll("button[aria-label='Hand']"))
        .map((b) => b.closest("div.overflow-x-auto") as HTMLElement | null)
        .find((d) => shown(d))!;
      const tools = bar.getBoundingClientRect();
      const hit = (a: DOMRect | null) =>
        !!a && a.left < tools.right && tools.left < a.right && a.top < tools.bottom && tools.top < a.bottom;
      return {
        back: hit(shown(document.querySelector("a[title='Back to rooms']"))),
        people: hit(shown(document.querySelector("[aria-label='People in this room']"))),
        scrolls: bar.scrollWidth > bar.clientWidth + 1,
      };
    });
    expect(r.back, `${width}px: back button under the tools`).toBe(false);
    expect(r.people, `${width}px: people under the tools`).toBe(false);
    // Small tablets may scroll the bar; from 768px every tool fits.
    if (width >= 768) expect(r.scrolls, `${width}px: tools cut off`).toBe(false);
  }
  peers.forEach((p) => p.ws.close());
});

test("the quick-action bar fits, even at its widest", async ({ page }) => {
  await newCanvas(page);
  // Its widest: a selection (To front/back, Ungroup) and frames (Present).
  await page.keyboard.press("f");
  await drag(page, [300, 200], [700, 500]);
  await page.keyboard.press("r");
  await drag(page, [350, 250], [450, 350]);
  await page.keyboard.press("v");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+g");
  await expect(page.locator("button[aria-label='Ungroup']:visible")).toBeVisible();
  await expect(page.locator("button[aria-label='Present']:visible")).toBeVisible();
  for (const width of [768, 1024, 1280, 1439, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    const scrolls = await page.evaluate(() => {
      const bar = document.querySelector("button[aria-label='Export']")!.closest("div.overflow-x-auto") as HTMLElement;
      return bar.scrollWidth > bar.clientWidth + 1;
    });
    expect(scrolls, `${width}px: quick actions cut off`).toBe(false);
  }
});
