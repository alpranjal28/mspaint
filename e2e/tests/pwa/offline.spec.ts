import { expect, test, type Page } from "@playwright/test";
import { createServer, request as httpRequest, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { createRoom, signup } from "../../lib/api";
import { button, drag, gotoCanvas, settled, signInContext } from "../../lib/canvas";
import { WEB_URL } from "../../lib/env";

// The service worker (apps/web/public/sw.js), which only a production build
// has. CI runs these against one; by hand, see Testing in docs/conventions.md.
test.skip(!process.env.E2E_PRODUCTION, "needs a production build (E2E_PRODUCTION=1)");

type Site = {
  url: string;
  /** Hangs up on everyone, as with no network. */
  down: boolean;
  /** Answers everything with this instead, as a proxy with nothing behind it. */
  status: number;
  /** Changes a text response on its way: a new deploy. */
  edit: (path: string, text: string) => string;
  /** Files that aren't there. */
  missing: (path: string) => boolean;
  server: Server;
};

/** The web app behind a server we can break. */
async function site(): Promise<Site> {
  const s = { down: false, status: 0, edit: (_: string, t: string) => t, missing: () => false } as unknown as Site;
  const to = new URL(WEB_URL);
  s.server = createServer((req, res) => {
    if (s.down) return void req.socket.destroy();
    const path = req.url!.split("?")[0]!;
    if (s.status || s.missing(path)) return void res.writeHead(s.status || 404).end("broken");
    // No "has it changed?" either: the real file hasn't, but ours may have.
    const { "if-none-match": _e, "if-modified-since": _m, ...asked } = req.headers;
    const headers = { ...asked, "accept-encoding": "identity" };
    const up = httpRequest({ host: to.hostname, port: to.port, path: req.url, method: req.method, headers }, (r) => {
      const chunks: Buffer[] = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => {
        const text = /html|javascript/.test(r.headers["content-type"] ?? "");
        const body = Buffer.concat(chunks);
        const { "content-length": _, "transfer-encoding": __, ...rest } = r.headers;
        res.writeHead(r.statusCode!, rest).end(text ? s.edit(path, body.toString()) : body);
      });
    });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  await new Promise<void>((ok) => s.server.listen(0, "localhost", ok));
  s.url = `http://localhost:${(s.server.address() as AddressInfo).port}/draw`;
  return s;
}

let s: Site;
test.beforeEach(async () => {
  s = await site();
});
test.afterEach(() => {
  s.server.closeAllConnections();
  s.server.close();
});

const kept = (page: Page) =>
  page.evaluate(async () => {
    const paths: string[] = [];
    for (const name of await caches.keys())
      for (const r of await (await caches.open(name)).keys()) paths.push(new URL(r.url).pathname);
    return paths;
  });
/** Opens the board and waits until it could open offline. */
async function visit(page: Page, url = s.url) {
  await page.goto(url);
  await expect(button(page, "Undo")).toBeVisible();
  await settled(page);
  await expect.poll(() => kept(page)).toContain("/draw");
}

test("offline: after one visit the board opens with no network, drawing and all", async ({ page, context }) => {
  await visit(page);
  await page.keyboard.press("n");
  await drag(page, [300, 250], [450, 400]);
  await page.keyboard.press("Escape");
  await settled(page);
  s.down = true;
  s.server.closeAllConnections();
  await page.close();

  const errors: string[] = [];
  const again = await context.newPage();
  again.on("pageerror", (e) => errors.push(e.message));
  await again.goto(`${s.url}?share=1`); // with a query too
  await expect(again.getByRole("dialog", { name: "Share a copy" })).toContainText("1 shape");
  await again.keyboard.press("Escape");
  await settled(again);
  // The app's own font, from what was kept (the next in line is the system's).
  const font = () =>
    document.fonts.load("16px " + getComputedStyle(document.body).fontFamily.split(",")[0]).then((f) => f.map((x) => x.status));
  expect(await again.evaluate(font)).toEqual(expect.arrayContaining(["loaded"]));
  await again.keyboard.press("r");
  await drag(again, [600, 250], [700, 350]);
  await again.reload();
  await settled(again);
  await again.keyboard.press("v");
  await again.keyboard.press("Control+a");
  await expect(button(again, "Group")).toBeVisible(); // two shapes to group
  expect(errors).toEqual([]);
});

test("offline: a failing server gets the kept page; a new version shows at once", async ({ page }) => {
  await visit(page);
  s.status = 502; // mid-deploy
  await page.reload();
  await settled(page);

  s.status = 0;
  s.edit = (path, text) => (path === "/draw" ? text.replace("</head>", `<meta name="deploy" content="two"></head>`) : text);
  await page.reload();
  await expect(page.locator("meta[name=deploy]")).toHaveCount(1); // not a visit later
  await settled(page);
  const inCache = () =>
    page.evaluate(async () => (await (await caches.match("/draw"))!.text()).includes(`name="deploy" content="two"`));
  await expect.poll(inCache).toBe(true);

  // One whose files can't all be had isn't kept: the last whole one stays.
  s.edit = (path, text) =>
    path === "/draw" ? text.replace("</head>", `<meta name="deploy" content="three"><link rel="preload" as="script" href="/_next/static/chunks/gone-1.js"></head>`) : text;
  s.missing = (path) => path.endsWith("gone-1.js");
  await page.reload();
  await settled(page);
  await page.waitForTimeout(1_000); // proving it's never kept
  expect(await inCache()).toBe(true);
  s.down = true;
  s.server.closeAllConnections();
  await page.reload();
  await settled(page);
  await expect(page.locator("meta[name=deploy]")).toHaveAttribute("content", "two");
});

test("offline: old versions' files don't pile up", async ({ page }) => {
  const at = (n: number) => {
    s.edit = (path, text) => {
      if (path === "/draw") return text.replace("</head>", `<link rel="preload" as="script" href="/_next/static/chunks/fake-${n}.js"></head>`);
      return text;
    };
  };
  // Stand-ins for a file that changes with each deploy.
  const real = s.server.listeners("request")[0] as (...a: unknown[]) => void;
  s.server.removeAllListeners("request");
  s.server.on("request", (req, res) =>
    /fake-\d/.test(req.url!) ? res.writeHead(200, { "content-type": "text/javascript" }).end("") : real(req, res)
  );
  at(1);
  await visit(page);
  const fakes = async () => (await kept(page)).filter((p) => p.includes("fake-")).sort();
  for (const [n, expected] of [[2, ["1", "2"]], [3, ["2", "3"]]] as const) {
    at(n);
    await page.reload();
    // This version's, and the last one's for tabs still on it.
    await expect.poll(fakes).toEqual(expected.map((v) => `/_next/static/chunks/fake-${v}.js`));
  }
});

test("offline: the way out removes the worker and what it kept, not the drawing", async ({ page, context }) => {
  await visit(page);
  await page.keyboard.press("r");
  await drag(page, [300, 250], [450, 400]);
  s.edit = (path, text) => (path === "/sw.js" ? text.replace("const OFF = false;", "const OFF = true;") : text);
  await page.reload();
  await expect.poll(() => kept(page)).toEqual([]);
  await page.goto(s.url.replace("/draw", "/"));
  s.down = true;
  s.server.closeAllConnections();
  // Nothing answers for it any more. In a tab of its own: the browser's error
  // page can come late, and would interrupt the next load.
  const tab = await context.newPage();
  await expect(tab.goto(s.url)).rejects.toThrow();
  await tab.close();
  s.down = false;
  await page.goto(s.url);
  await settled(page);
  await page.keyboard.press("v");
  await page.keyboard.press("Control+a");
  await expect(button(page, "To front")).toBeVisible(); // it's still there
});

test("offline: rooms and signing in are never kept, nor seen by the worker", async ({ page, context, baseURL }) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    // Firefox reports Next's preload of "/" as failed when we leave before it's done.
    if (m.type() === "error" && !m.text().startsWith("Failed to fetch RSC payload")) errors.push(m.text());
  });
  await visit(page, `${baseURL}/draw`);
  const user = await signup("artist");
  const room = await createRoom(user.token);
  await page.goto("/signin");
  await signInContext(context, user);
  await page.goto("/room");
  await expect(page.getByText(room.slug)).toBeVisible();
  await gotoCanvas(page, room.id);
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
  const paths = await kept(page);
  expect(paths.filter((p) => p !== "/draw" && !p.startsWith("/_next/static/"))).toEqual([]);
  expect(paths.filter((p) => /room|sign/.test(p))).toEqual([]);
  expect(errors).toEqual([]);
});
