import { expect, test } from "@playwright/test";
import { connect, createRoom, signup } from "../../lib/api";
import { button, drag, gotoCanvas, newCanvas, signInContext } from "../../lib/canvas";

test("the top bar's back button, tools and people never overlap", async ({ page }) => {
  test.setTimeout(90_000);
  const user = await signup("artist");
  const room = await createRoom(user.token);
  // A full people list (one avatar per connection): its widest.
  const peers = await Promise.all(Array.from({ length: 6 }, () => connect(user.token)));
  peers.forEach((p) => p.send({ type: "subscribe", roomId: room.id }));
  await signInContext(page.context(), user);

  for (const width of [640, 768, 1024, 1280, 1440, 1679, 1680, 1920, 2560]) {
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
    // Labels from 1680px (they once vanished unnoticed: Tailwind had dropped the class).
    await expect(button(page, "Rectangle").getByText("Rectangle"), `${width}px: tool labels`).toBeVisible({ visible: width >= 1680 });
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
    await expect(button(page, "Export").getByText("Export"), `${width}px: labels`).toBeVisible({ visible: width >= 1440 });
    const scrolls = await page.evaluate(() => {
      const bar = document.querySelector("button[aria-label='Export']")!.closest("div.overflow-x-auto") as HTMLElement;
      return bar.scrollWidth > bar.clientWidth + 1;
    });
    expect(scrolls, `${width}px: quick actions cut off`).toBe(false);
  }
});

test("the style panel fits between the bars when a phone browser's own bars leave little height", async ({ page }) => {
  await newCanvas(page);
  await page.keyboard.press("r"); // everything in it: line and fill
  const panel = page.getByRole("group", { name: "Stroke style" });
  const sizes = [[360, 520], [360, 560], [390, 664], [412, 780], [740, 340], [1200, 600], [1200, 760]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const at = `${width}x${height}`;
    const box = (await panel.boundingBox())!;
    const top = (await button(page, "Rectangle").boundingBox())!;
    const bottom = (await button(page, "Undo").boundingBox())!;
    expect(box.y, `${at}: under the top bar`).toBeGreaterThanOrEqual(top.y + top.height);
    expect(box.y + box.height, `${at}: under the bottom bar`).toBeLessThanOrEqual(bottom.y);
    const scrolls = await panel.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
    // On its side a phone is too short for it: there it scrolls.
    if (height > 400) expect(scrolls, `${at}: cut off`).toBe(false);
  }

  await page.setViewportSize({ width: 740, height: 340 });
  await button(page, "Rough fill").click(); // scrolled to, and usable
  await expect(button(page, "Rough fill")).toHaveAttribute("aria-pressed", "true");
});
