import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createRoom, signup } from "../../lib/api";
import { gotoCanvas, signInContext } from "../../lib/canvas";

// Automated accessibility checks (axe-core, WCAG 2.2 A and AA rules) on every
// page. axe catches roughly a third of real issues (contrast, names, roles,
// target sizes), so these complement the keyboard and label checks in the
// feature specs; they don't replace testing with a screen reader.
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * Violations found by the first audit and not fixed yet. Each is matched by
 * rule and element, so the tests still fail on anything new. When one is
 * fixed, remove its entry: the last test fails until you do.
 */
const KNOWN_ISSUES: { rule: string; target: RegExp; why: string }[] = [
  {
    rule: "color-contrast",
    target: /btn-primary|ml-3\.rounded-md/,
    why: "White on vermilion (#f0532d) is 3.5:1; 14px text needs 4.5:1 (primary buttons, the landing page's cursor name tags).",
  },
  {
    rule: "color-contrast",
    target: /mt-0\\\.5|tracking-wider/,
    why: "ink-faint (#8c8794) on paper is 3.4:1 (room dates, code labels).",
  },
  {
    rule: "label-content-name-mismatch",
    target: /Copy the (can edit|view only) code/,
    why: "The copy-code buttons' accessible name doesn't contain their visible text.",
  },
  {
    rule: "target-size",
    target: /More (lines|pens|shapes)|-ml-1/,
    why: "Toolbar menu arrows are 16-20px wide; WCAG 2.2 wants 24px.",
  },
];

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

test("a11y: every known issue is still present (remove fixed ones from KNOWN_ISSUES)", async ({ page }) => {
  const room = await signedInWithRoom(page);
  const seen = new Set<string>();
  await openRooms(page, room.name);
  (await audit(page)).known.forEach((rule) => seen.add(rule));
  await gotoCanvas(page, room.id);
  (await audit(page)).known.forEach((rule) => seen.add(rule));
  expect([...seen].sort()).toEqual([...new Set(KNOWN_ISSUES.map((k) => k.rule))].sort());
});
