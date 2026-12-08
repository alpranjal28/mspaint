import { expect, test } from "@playwright/test";

const BASE = "http://localhost:3000";

for (const path of ["/signin", "/signup"]) {
  test(`${path}: the eye shows and hides the password`, async ({ page }) => {
    await page.goto(path);
    const password = page.getByLabel("Password", { exact: true });
    await password.fill("hunter22");
    await expect(password).toHaveAttribute("type", "password");

    await page.getByRole("button", { name: "Show password" }).click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("hunter22");
    const hide = page.getByRole("button", { name: "Hide password" });
    await expect(hide).toHaveAttribute("aria-pressed", "true");

    // It's a plain button: it never submits the form.
    await hide.click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(page).toHaveURL(new RegExp(path));
  });
}
