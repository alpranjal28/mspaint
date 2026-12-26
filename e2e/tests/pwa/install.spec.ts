import { expect, test, type Page } from "@playwright/test";
import { button, settled } from "../../lib/canvas";

// Installing the site as an app: the manifest, and the Install button.

const pill = (page: Page) => page.getByRole("button", { name: "Install", exact: true });
const gotoLocal = async (page: Page) => {
  await page.goto("/draw");
  await expect(button(page, "Undo")).toBeVisible();
  await settled(page);
};
/** The browser's offer to install, which headless browsers don't make. */
const offer = (page: Page, outcome: "accepted" | "dismissed") =>
  page.evaluate((outcome) => {
    const e = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(e, { prompt: async () => void ((window as any).asked = true), userChoice: Promise.resolve({ outcome }) });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  }, outcome);

test("install: the manifest is complete and its icons are there", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator("link[rel=manifest]").getAttribute("href");
  const res = await request.get(href!);
  expect(res.headers()["content-type"]).toContain("application/manifest+json");
  const m = await res.json();
  expect(m).toMatchObject({ name: "draw.app", start_url: "/draw", scope: "/", display: "standalone" });
  expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  for (const { src, sizes } of m.icons) {
    const size = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return `${img.naturalWidth}x${img.naturalHeight}`;
    }, src);
    expect(size, src).toBe(sizes);
  }
  expect((await request.get((await page.locator("link[rel=apple-touch-icon]").getAttribute("href"))!)).status()).toBe(200);
});

test("install: the button shows when the browser offers, and asks once", async ({ page }) => {
  await gotoLocal(page);
  await expect(pill(page)).toHaveCount(0);
  expect(await offer(page, "dismissed")).toBe(true); // the browser's own bar is held back
  await pill(page).click();
  expect(await page.evaluate(() => (window as any).asked)).toBe(true);
  await expect(pill(page)).toHaveCount(0);

  // They said no: from then on it's only in the board's dialog.
  await page.reload();
  await settled(page);
  await offer(page, "accepted");
  await expect(pill(page)).toHaveCount(0);
  await button(page, "Saved on this device. About this board").click();
  const inDialog = page.getByRole("button", { name: "Install app" });
  await inDialog.click();
  await expect(inDialog).toHaveCount(0);
});

test("install: Safari gets instructions; the installed app gets no button", async ({ browser, baseURL }) => {
  const phone = await browser.newContext({
    baseURL,
    viewport: { width: 360, height: 640 },
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });
  const page = await phone.newPage();
  await gotoLocal(page);
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(pill(page)).toBeInViewport({ ratio: 1 });
  await pill(page).click();
  const dialog = page.getByRole("dialog", { name: "Install draw.app" });
  await expect(dialog).toContainText("Add to Home Screen");
  await expect(dialog).toContainText("keeps its own board");
  await dialog.getByRole("button", { name: "Got it" }).click();
  await expect(dialog).toBeHidden();
  await expect(pill(page)).toHaveCount(0);

  const installed = await phone.newPage();
  await installed.addInitScript(() => {
    localStorage.removeItem("mspaint:install-hidden");
    Object.defineProperty(navigator, "standalone", { value: true });
  });
  await gotoLocal(installed);
  await expect(pill(installed)).toHaveCount(0);
  await phone.close();
});
