import { expect, test } from "@playwright/test";
import { createRoom, req, signup } from "../../lib/api";
import { button, settled, signInContext, trackErrors } from "../../lib/canvas";
import { storedShapes } from "../../lib/db";

test("a viewer's canvas has no drawing tools, and a promotion brings them back", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  const [owner, vic] = await Promise.all([signup("owner"), signup("vic")]);
  const room = await createRoom(owner.token);
  const own = (await req("GET", "/rooms", owner.token)).body.rooms.find((r: any) => r.id === room.id);
  await req("POST", "/room/join", vic.token, { code: own.viewCode });
  await req("POST", `/room/${room.id}/requests/${vic.userId}/approve`, owner.token);

  await signInContext(page.context(), vic);
  await page.goto(`/room/${room.id}`);
  await page.locator("canvas").waitFor();
  await expect(page.getByText("View only").locator("visible=true").first()).toBeVisible();

  await test.step("only looking tools are offered", async () => {
    await expect(button(page, "Hand")).toBeVisible();
    await expect(button(page, "Laser")).toBeVisible();
    for (const label of ["Rectangle", "Pencil", "Eraser", "Undo", "Select"]) {
      await expect(page.locator(`button[aria-label='${label}']:visible`), label).toHaveCount(0);
    }
  });

  await test.step("dragging and shortcuts don't draw", async () => {
    await page.keyboard.press("r");
    await page.mouse.move(400, 300);
    await page.mouse.down();
    await page.mouse.move(600, 450, { steps: 8 });
    await page.mouse.up();
    await settled(page); // a viewer sends nothing: nothing waits to be saved
    expect(storedShapes(room.id)).toEqual([]);
  });

  await test.step("the owner makes them an editor and the tools appear", async () => {
    await req("POST", `/room/${room.id}/members/${vic.userId}/role`, owner.token, { role: "editor" });
    await expect(button(page, "Rectangle")).toBeVisible({ timeout: 6000 });
    await expect(page.getByText("View only").locator("visible=true")).toHaveCount(0);
    await button(page, "Rectangle").click();
    await page.mouse.move(400, 300);
    await page.mouse.down();
    await page.mouse.move(600, 450, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => storedShapes(room.id).length).toBe(1);
  });

  expect(errors).toEqual([]);
});
