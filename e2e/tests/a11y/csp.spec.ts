import { expect, test, type Page } from "@playwright/test";
import { createRoom, signup } from "../../lib/api";
import { button, drag, gotoCanvas, settled, signInContext } from "../../lib/canvas";

// The Content-Security-Policy (apps/web/middleware.ts): every page works
// under it, and it stops what it's there for.

/** Collects what the policy blocks, from before the page's own scripts. */
async function violations(page: Page) {
  const seen: string[] = [];
  await page.exposeFunction("blockedByPolicy", (what: string) => seen.push(what));
  await page.addInitScript(() =>
    document.addEventListener("securitypolicyviolation", (e) =>
      (window as any).blockedByPolicy(`${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`)
    )
  );
  return seen;
}

test("csp: every page works, and nothing of ours is blocked", async ({ page, context }) => {
  const seen = await violations(page);
  const nonces = new Set<string>();
  for (const path of ["/", "/signin", "/signup", "/draw"]) {
    const csp = (await page.goto(path))!.headers()["content-security-policy"] ?? "";
    const script = csp.match(/script-src [^;]*/)?.[0] ?? "";
    expect(script, path).toMatch(/'nonce-[^']+'/);
    expect(script, path).not.toContain("unsafe-inline");
    nonces.add(script.match(/'nonce-([^']+)'/)![1]!);
    await page.waitForLoadState("networkidle");
  }
  expect(nonces.size).toBe(4); // a new one for each response
  await settled(page);

  const user = await signup("artist");
  const room = await createRoom(user.token);
  await signInContext(context, user);
  await page.goto("/room");
  await expect(page.getByText(room.slug)).toBeVisible();
  await page.evaluate(() => localStorage.setItem("mspaint:theme", "light"));
  await gotoCanvas(page, room.id); // the API, the live link
  await expect(page.locator("html")).toHaveAttribute("data-board", "light"); // the theme script ran
  await page.keyboard.press("n");
  await drag(page, [300, 250], [450, 400]);
  await page.keyboard.press("Escape");
  await settled(page);
  for (const format of ["PNG", "SVG", "PDF"]) {
    await button(page, "Export as").click();
    const file = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: new RegExp(format) }).click();
    await file;
  }
  expect(seen).toEqual([]);
});

test("csp: injected scripts don't run, and other servers can't be reached", async ({ page }) => {
  const seen = await violations(page);
  await page.goto("/draw");
  await settled(page);
  const ran = await page.evaluate(async () => {
    const div = document.createElement("div");
    div.innerHTML = `<img src="x" onerror="window.hacked = 1">`;
    document.body.append(div);
    await new Promise((r) => setTimeout(r, 500));
    const reached = await fetch("https://example.com/", { mode: "no-cors" }).then(() => true, () => false);
    return { hacked: "hacked" in window, reached };
  });
  expect(ran).toEqual({ hacked: false, reached: false });
  await expect.poll(() => seen.length).toBeGreaterThanOrEqual(2);
});
