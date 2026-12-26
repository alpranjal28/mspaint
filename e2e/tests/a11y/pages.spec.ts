import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createRoom, signup } from "../../lib/api";
import { drag, gotoCanvas, settled, signInContext } from "../../lib/canvas";

// Automated accessibility checks (axe-core, WCAG 2.2 A and AA rules) on every
// page. axe catches roughly a third of real issues (contrast, names, roles,
// target sizes), so these complement the keyboard and label checks in the
// feature specs; they don't replace testing with a screen reader.
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * Violations accepted for now, each matched by rule and element so anything
 * new still fails. Empty: the first audit's four (contrast on the primary
 * button and faint text, the copy-code buttons' names, the toolbar's menu
 * arrows) are fixed. An entry needs a reason; remove it once it's fixed (the
 * last test fails until you do).
 */
const KNOWN_ISSUES: { rule: string; target: RegExp; why: string }[] = [];

/**
 * Runs axe. Returns new violations, one line per element so a failure reads
 * as a list, and the rules of the known issues it saw.
 */
async function audit(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const fresh: string[] = [];
  const known = new Set<string>();
  for (const v of violations) {
    for (const node of v.nodes) {
      const target = node.target.join(" ");
      if (KNOWN_ISSUES.some((k) => k.rule === v.id && k.target.test(target))) known.add(v.id);
      else fresh.push(`${v.id} (${v.impact}): ${v.help} — ${target}`);
    }
  }
  return { fresh, known };
}

/** A signed-in owner with one room (names are unique app-wide), the page not yet navigated. */
async function signedInWithRoom(page: Page) {
  const user = await signup("a11y");
  const name = `a11y ${randomUUID().slice(0, 8)}`; // max 20 chars
  const room = await createRoom(user.token, name);
  await signInContext(page.context(), user);
  return { ...room, name };
}

const openRooms = async (page: Page, name: string) => {
  await page.goto("/room");
  await expect(page.getByText(name)).toBeVisible();
};

for (const path of ["/", "/signin", "/signup"]) {
  test(`a11y: ${path} has no new WCAG A/AA violations`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect((await audit(page)).fresh).toEqual([]);
  });
}

test("a11y: the rooms list has no new WCAG A/AA violations", async ({ page }) => {
  const room = await signedInWithRoom(page);
  await openRooms(page, room.name);
  expect((await audit(page)).fresh).toEqual([]);
});

test("a11y: the canvas chrome has no new WCAG A/AA violations", async ({ page }) => {
  const room = await signedInWithRoom(page);
  await gotoCanvas(page, room.id);
  expect((await audit(page)).fresh).toEqual([]);
});

test("a11y: the light canvas, its panels and menus have no new WCAG A/AA violations", async ({ page }) => {
  const room = await signedInWithRoom(page);
  await page.addInitScript(() => localStorage.setItem("mspaint:theme", "light"));
  await gotoCanvas(page, room.id);
  await page.keyboard.press("r"); // the style panel
  expect((await audit(page)).fresh).toEqual([]);
  await page.locator("button[aria-label='More shapes']:visible").click();
  expect((await audit(page)).fresh, "tool menu").toEqual([]);
  await page.keyboard.press("Escape");
  await page.locator("button[aria-label='Export as']:visible").click();
  expect((await audit(page)).fresh, "export menu").toEqual([]);
  await page.keyboard.press("Escape");
  await page.locator("button[aria-label='Comment']:visible").click();
  expect((await audit(page)).fresh, "comments").toEqual([]);
});

for (const theme of ["dark", "light"]) {
  test(`a11y: the local board and its dialog have no new WCAG A/AA violations (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("mspaint:theme", t), theme);
    await page.goto("/draw");
    await settled(page);
    expect((await audit(page)).fresh).toEqual([]);
    await page.locator("button[aria-label^='Saved on this device']:visible").click();
    await page.getByRole("button", { name: "Delete board" }).click();
    await expect(page.getByRole("button", { name: "Delete for good" })).toBeVisible();
    await page.waitForTimeout(700); // the dialog fades in: contrast is judged once it's there
    expect((await audit(page)).fresh, "dialog").toEqual([]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("r");
    await drag(page, [300, 250], [400, 350]);
    await page.evaluate(() => localStorage.setItem("token", "x")); // the form a signed-in person sees
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(page.getByLabel("Name the room")).toBeFocused();
    await page.waitForTimeout(700);
    expect((await audit(page)).fresh, "share dialog").toEqual([]);
  });
}

test("a11y: every known issue is still present (remove fixed ones from KNOWN_ISSUES)", async ({ page }) => {
  const room = await signedInWithRoom(page);
  const seen = new Set<string>();
  await openRooms(page, room.name);
  (await audit(page)).known.forEach((rule) => seen.add(rule));
  await gotoCanvas(page, room.id);
  (await audit(page)).known.forEach((rule) => seen.add(rule));
  expect([...seen].sort()).toEqual([...new Set(KNOWN_ISSUES.map((k) => k.rule))].sort());
});
