import { expect, test } from "@playwright/test";
import { button, isPressed, newCanvas, trackErrors } from "../../lib/canvas";

test("tool families share a slot: the last one used, the rest in a menu", async ({ page }) => {
  const errors = trackErrors(page);
  await newCanvas(page);
  const menu = page.getByRole("menu", { name: "Shapes" });

  await test.step("Rectangle and Ellipse have buttons; the third slot holds the rest", async () => {
    await expect(button(page, "Rectangle")).toBeVisible();
    await expect(button(page, "Ellipse")).toBeVisible();
    await expect(button(page, "Rounded"), "the third slot starts on Rounded").toBeVisible();
    await expect(button(page, "Diamond")).toHaveCount(0);
    await button(page, "More shapes").click();
    await expect(menu.getByRole("menuitemradio")).toHaveText(["RoundedU", "DiamondD", "TriangleG"]);
    await menu.getByRole("menuitemradio", { name: /Diamond/ }).click();
    await expect(menu).toHaveCount(0);
    expect(await isPressed(page, "Diamond")).toBe(true);
  });

  await test.step("switching away keeps Diamond in the slot, one click from coming back", async () => {
    await page.keyboard.press("v");
    expect(await isPressed(page, "Diamond")).toBe(false);
    await button(page, "Diamond").click();
    expect(await isPressed(page, "Diamond")).toBe(true);
  });

  await test.step("clicking the active slot again opens the menu; arrows and Enter pick, Esc closes", async () => {
    await button(page, "Diamond").click();
    await expect(menu.getByRole("menuitemradio", { name: /Diamond/ })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    expect(await isPressed(page, "Triangle")).toBe(true);
    await button(page, "More shapes").click();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    expect(await isPressed(page, "Triangle"), "Esc in the menu leaves the tool alone").toBe(true);
  });

  await test.step("shortcuts pick any tool in a family, and the slot follows", async () => {
    await page.keyboard.press("a");
    expect(await isPressed(page, "Arrow")).toBe(true);
    await page.keyboard.press("m");
    expect(await isPressed(page, "Highlighter")).toBe(true);
    await page.keyboard.press("u");
    expect(await isPressed(page, "Rounded")).toBe(true);
  });

  await test.step("the slots remember their tool across a reload", async () => {
    await page.keyboard.press("h");
    await page.reload();
    await page.locator("canvas").waitFor();
    for (const name of ["Rounded", "Arrow", "Highlighter"]) await expect(button(page, name)).toBeVisible();
  });

  expect(errors).toEqual([]);
});
