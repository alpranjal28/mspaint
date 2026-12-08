import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { storedShapes } from "../../lib/db";
import { button, drag, newCanvas, trackErrors } from "../../lib/canvas";

/** Clicks Export and returns the PNG's size. */
async function exportSize(page: Page) {
  const download = page.waitForEvent("download", { timeout: 3000 });
  await button(page, "Export").click();
  const bytes = readFileSync((await (await download).path())!);
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    return { width: img.width, height: img.height };
  }, bytes.toString("base64"));
}

test("frames: named areas that carry their contents, export and present", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);
  const shapes = () => storedShapes(room.id);
  const frames = () => shapes().filter((s) => s.shape.kind === "frame");
  const rects = () => shapes().filter((s) => s.shape.type === "rect" && !s.shape.kind);

  await test.step("F, drag: a frame named Frame 1, with no fill", async () => {
    await page.keyboard.press("f");
    await drag(page, [300, 200], [700, 500]);
    await expect.poll(() => frames().length).toBe(1);
    expect(frames()[0]).toMatchObject({
      fill: "none",
      shape: { type: "rect", kind: "frame", label: "Frame 1", x: 300, y: 200, width: 400, height: 300 },
    });
  });

  await test.step("one shape inside it, one outside", async () => {
    await page.keyboard.press("r");
    await drag(page, [350, 250], [450, 350]);
    await page.keyboard.press("r");
    await drag(page, [800, 250], [900, 350]);
    await expect.poll(() => rects().length).toBe(2);
  });

  await test.step("double-click the name to rename it", async () => {
    await page.keyboard.press("v");
    await page.mouse.dblclick(320, 188);
    const editor = page.locator("textarea[aria-label='Shape label']");
    await expect(editor).toBeFocused();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Intro");
    await page.keyboard.press("Escape");
    await expect.poll(() => frames()[0]?.shape.label).toBe("Intro");
  });

  await test.step("dragging it by the name brings what's inside along", async () => {
    await page.mouse.click(1000, 600); // clear the selection
    await drag(page, [320, 188], [370, 238]);
    await expect.poll(() => frames()[0]?.shape.x).toBe(350);
    await expect.poll(() => rects().find((r) => r.shape.x < 700)?.shape.x).toBe(400);
    expect(rects().find((r) => r.shape.x >= 700)?.shape.x, "the outside shape stays").toBe(800);
  });

  await test.step("export with the frame selected: exactly its area, at 2x", async () => {
    await page.mouse.click(370, 238); // its name, now 50px over and down
    expect(await exportSize(page)).toEqual({ width: 800, height: 600 });
  });

  await test.step("present: each frame in turn, by name, without the tools", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("f");
    await drag(page, [800, 450], [1000, 600]);
    await expect.poll(() => frames().length).toBe(2);
    await page.keyboard.press("v");
    await page.mouse.click(1100, 650); // nothing selected: start from the first

    await button(page, "Present").click();
    const bar = page.getByRole("region", { name: "Presenting" });
    await expect(bar.getByRole("status")).toHaveText("Frame 21 / 2"); // Frame 2 sorts before Intro
    await expect(button(page, "Rectangle"), "the tools are out of the way").toHaveCount(0);
    await expect(button(page, "Previous frame")).toBeDisabled();

    await page.keyboard.press("ArrowRight");
    await expect(bar.getByRole("status")).toHaveText("Intro2 / 2");
    await expect(button(page, "Next frame")).toBeDisabled();
    await button(page, "Previous frame").click();
    await expect(bar.getByRole("status")).toHaveText("Frame 21 / 2");

    // Presenting changes nothing in the room.
    const before = JSON.stringify(shapes());
    await page.mouse.click(640, 360);
    await drag(page, [600, 300], [700, 400]);
    await page.keyboard.press("Escape");
    await expect(bar).toHaveCount(0);
    await expect(button(page, "Rectangle")).toBeVisible();
    expect(JSON.stringify(shapes())).toBe(before);
  });

  expect(errors).toEqual([]);
});
