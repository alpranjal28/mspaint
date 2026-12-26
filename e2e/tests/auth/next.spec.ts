import { expect, test } from "@playwright/test";
import { signup } from "../../lib/api";

// ?next= on the sign-in page only ever leads back to this site.
test("after signing in, ?next= can't lead to another site", async ({ page, baseURL }) => {
  const user = await signup("nia");
  const outside: string[] = [];
  page.on("request", (r) => r.isNavigationRequest() && new URL(r.url()).hostname.includes("evil") && outside.push(r.url()));
  await page.goto("/");
  await page.evaluate((t) => localStorage.setItem("token", t), user.token);
  const at = (path: string) => new URL(path, baseURL).href;
  for (const next of ["//evil.test", "/\\evil.test", "/\t/evil.test", "/\\/evil.test", "/.//evil.test", "https://evil.test", "javascript:alert(1)"]) {
    await page.goto(`/signin?next=${encodeURIComponent(next)}`);
    // Bad ones go to the rooms list; "/.//evil.test" is a path of ours that isn't there.
    await expect(page, next).toHaveURL(next === "/.//evil.test" ? /^http:\/\/localhost:\d+\/+evil\.test$/ : at("/room"));
  }
  await page.goto(`/signin?next=${encodeURIComponent("/draw?x=1#y")}`);
  await expect(page).toHaveURL(at("/draw?x=1#y"));
  expect(outside).toEqual([]);
});
