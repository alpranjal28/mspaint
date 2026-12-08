import { expect, type BrowserContext, type Page } from "@playwright/test";
import { createRoom, signup, type Room, type TestUser } from "./api";

export type CanvasOptions = {
  /** Keep the drawing tool after each shape (the toolbar lock). Default: off, as in the app. */
  toolLock?: boolean;
  /** Start with snap to grid on. Default: off, as in the app. */
  gridSnap?: boolean;
};

/**
 * Signs the whole browser context in as `user`, so every page in it (a
 * second "viewer" tab too) is that user. Also sets canvas preferences.
 */
export async function signInContext(context: BrowserContext, user: TestUser, opts: CanvasOptions = {}) {
  await context.addInitScript(
    ([token, username, lock, grid]) => {
      localStorage.setItem("token", token);
      localStorage.setItem("username", username);
      if (lock !== null) localStorage.setItem("mspaint:tool-lock", lock ? "1" : "0");
      if (grid !== null) localStorage.setItem("mspaint:grid-snap", grid ? "1" : "0");
    },
    [user.token, user.username, opts.toolLock ?? null, opts.gridSnap ?? null] as const
  );
}

/**
 * Waits until the board has caught up: its shapes are loaded, the view has
 * stopped easing, and nothing is waiting to be saved (the server has
 * confirmed every write). Game keeps these on the <canvas> as data-loaded,
 * data-moving and data-unsaved.
 *
 * Draws and erases are stored before the server confirms them, so after
 * this the database has them (or, for a test that nothing was drawn, it
 * never will). Moves and style changes are confirmed as soon as the server
 * takes them and written about 80ms later: read those with expect.poll.
 * Offline on purpose, pass saved: false.
 */
export async function settled(page: Page, { saved = true }: { saved?: boolean } = {}) {
  const canvas = page.locator("canvas");
  await expect(canvas).toHaveAttribute("data-loaded", "1");
  await expect(canvas).not.toHaveAttribute("data-moving", "1");
  await expect(canvas).not.toHaveAttribute("data-queued", "1");
  if (saved) await expect(canvas).toHaveAttribute("data-unsaved", "0");
}

/** Opens a room's canvas and waits until it's connected (Undo shows) and its shapes are in. */
export async function gotoCanvas(page: Page, roomId: number) {
  await page.goto(`/room/${roomId}`);
  await page.locator("canvas").waitFor();
  await expect(page.locator("button[aria-label='Undo']:visible")).toBeVisible();
  await settled(page);
}

/** A fresh owner and room, with the page open on its canvas. */
export async function newCanvas(page: Page, opts: CanvasOptions = {}): Promise<{ user: TestUser; room: Room }> {
  const user = await signup("artist");
  const room = await createRoom(user.token);
  await signInContext(page.context(), user, opts);
  await gotoCanvas(page, room.id);
  return { user, room };
}

/** Collects uncaught page errors; assert it's empty at the end of a test. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

type Pt = { x: number; y: number } | [number, number];
const xy = (p: Pt) => (Array.isArray(p) ? { x: p[0], y: p[1] } : p);

/** Presses, moves in steps and releases: a drawing or dragging gesture. */
export async function drag(
  page: Page,
  from: Pt,
  to: Pt,
  /** saved: false when the link is down on purpose, so the change can't be saved yet. */
  opts: { steps?: number; modifiers?: string[]; saved?: boolean } = {}
) {
  const a = xy(from);
  const b = xy(to);
  for (const m of opts.modifiers ?? []) await page.keyboard.down(m);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: opts.steps ?? 8 });
  await page.mouse.up();
  for (const m of opts.modifiers ?? []) await page.keyboard.up(m);
  await settled(page, { saved: opts.saved });
}

/** Draws a freehand stroke through the given points. */
export async function stroke(page: Page, points: [number, number][], steps = 6) {
  await page.mouse.move(...points[0]!);
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(p[0], p[1], { steps });
  await page.mouse.up();
  await settled(page);
}

/** The canvas pixel (RGBA, unpremultiplied) at a CSS-pixel position. */
export function pixel(page: Page, x: number, y: number): Promise<[number, number, number, number]> {
  return page.evaluate(
    ([x, y]) => {
      const c = document.querySelector("canvas")!;
      const d = c.getContext("2d")!.getImageData(x * devicePixelRatio, y * devicePixelRatio, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!, d[3]!] as [number, number, number, number];
    },
    [x, y]
  );
}

/** A visible button by its aria-label. */
export const button = (page: Page, label: string) => page.locator(`button[aria-label='${label}']:visible`).first();

/** Whether the visible button with this label is pressed (active tool, toggle on, ...). */
export const isPressed = async (page: Page, label: string) =>
  (await page.locator(`button[aria-label='${label}'][aria-pressed=true]:visible`).count()) > 0;

/** Moves the pointer out of the way, so the user's own cursor isn't in a pixel check. */
export const parkPointer = (page: Page) => page.mouse.move(1150, 90);
