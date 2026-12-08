import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { storedShapes } from "../../lib/db";
import { newCanvas, parkPointer, trackErrors } from "../../lib/canvas";

test.use({ hasTouch: true });

type P = [number, number];
/** Real touch input through the browser, one finger or two. */
const touch = (cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", points: P[]) =>
  cdp.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  });

/** Two fingers from `from` to `to`, in steps. */
async function twoFingers(cdp: CDPSession, from: [P, P], to: [P, P], steps = 8) {
  await touch(cdp, "touchStart", [from[0]]);
  await touch(cdp, "touchStart", from);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const at = (k: 0 | 1): P => [
      from[k][0] + (to[k][0] - from[k][0]) * t,
      from[k][1] + (to[k][1] - from[k][1]) * t,
    ];
    await touch(cdp, "touchMove", [at(0), at(1)]);
  }
  await touch(cdp, "touchEnd", []);
}

/** One finger dragging from `a` to `b`. */
async function oneFinger(cdp: CDPSession, a: P, b: P, steps = 6) {
  await touch(cdp, "touchStart", [a]);
  for (let i = 1; i <= steps; i++) {
    await touch(cdp, "touchMove", [[a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps]]);
  }
  await touch(cdp, "touchEnd", []);
  await new Promise((r) => setTimeout(r, 300));
}

const shown = async (page: Page) =>
  Number((await page.locator("[role=group][aria-label=Zoom] button[aria-label*='%']:visible").first().textContent())!.replace("%", ""));

const inkIn = (page: Page, x: number, y: number, w: number, h: number) =>
  page.evaluate(([x, y, w, h]) => {
    const data = document.querySelector("canvas")!.getContext("2d")!.getImageData(x, y, w, h).data;
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
    return n;
  }, [x, y, w, h]);

test("touch: one finger draws, two fingers pinch-zoom and pan", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page, { toolLock: true });
  const cdp = await page.context().newCDPSession(page);
  const shapes = () => storedShapes(room.id);

  await test.step("one finger still draws", async () => {
    await page.keyboard.press("r");
    await oneFinger(cdp, [580, 360], [620, 400]); // a 40px square in the middle
    await expect.poll(() => shapes().length).toBe(1);
  });

  await test.step("spreading two fingers zooms in around their midpoint", async () => {
    await twoFingers(cdp, [[500, 380], [700, 380]], [[400, 380], [800, 380]]);
    await expect.poll(() => shown(page)).toBe(200);
    await parkPointer(page);
    // The square, centred on the midpoint, is now 80px: edges near 560 and 640.
    expect(await inkIn(page, 555, 330, 10, 100), "left edge at 2x").toBeGreaterThan(0);
    expect(await inkIn(page, 585, 365, 30, 30), "still hollow in the middle").toBe(0);
    expect(shapes(), "the pinch drew nothing").toHaveLength(1);
  });

  await test.step("moving two fingers together pans without zooming", async () => {
    await twoFingers(cdp, [[500, 300], [700, 300]], [[400, 200], [600, 200]]);
    await expect.poll(() => shown(page)).toBe(200);
    await parkPointer(page);
    // Everything moved 100 left and 100 up: the left edge is now near 460.
    expect(await inkIn(page, 455, 230, 10, 100), "left edge moved").toBeGreaterThan(0);
    expect(await inkIn(page, 555, 330, 10, 100), "old spot empty").toBe(0);
  });

  await test.step("pinching in zooms out, within the limits", async () => {
    await twoFingers(cdp, [[300, 380], [900, 380]], [[590, 380], [610, 380]]);
    await expect.poll(() => shown(page)).toBe(10); // 200% x 20/600 would be 7%: held at 10%
  });

  await test.step("a stroke the first finger started is dropped when a second lands", async () => {
    await page.keyboard.press("p");
    await touch(cdp, "touchStart", [[300, 500]]);
    await touch(cdp, "touchMove", [[330, 520]]);
    await touch(cdp, "touchMove", [[360, 540]]);
    await touch(cdp, "touchStart", [[360, 540], [600, 500]]);
    await touch(cdp, "touchMove", [[350, 540], [620, 500]]);
    // Lift the second finger first: the one left must not start drawing.
    await touch(cdp, "touchEnd", [[350, 540]]);
    await touch(cdp, "touchMove", [[300, 560]]);
    await touch(cdp, "touchEnd", []);
    await page.waitForTimeout(400);
    expect(shapes()).toHaveLength(1);
  });

  await test.step("after a pinch, one finger draws again", async () => {
    await page.keyboard.press("Shift+Digit0");
    await page.keyboard.press("r");
    await oneFinger(cdp, [200, 200], [260, 260]);
    await expect.poll(() => shapes().length).toBe(2);
  });

  expect(errors).toEqual([]);
});
