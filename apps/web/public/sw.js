// The service worker for the local board (/draw), so it opens offline.
//
// It's registered for /draw only: it never sees rooms, sign-in or the API,
// and keeps nothing but that page and the app's own files. The page holds no
// one's data (the drawing is in IndexedDB, which this doesn't touch).
//
// Online, the newest page always wins; the kept one is for when the server
// can't be reached. See "Install and offline" in docs/conventions.md.

/**
 * The way out, should this ever go wrong: set to true and deploy. Browsers
 * check for a new sw.js on each visit; this one then removes itself and
 * everything it kept.
 */
const OFF = false;

const PREFIX = "draw-app-";
const CACHE = `${PREFIX}page-v1`;
const PAGE = "/draw";

self.addEventListener("install", (event) => {
  // No waiting for old tabs to close: the newest worker is always the one in use.
  self.skipWaiting();
  if (!OFF) event.waitUntil(fetch(PAGE, { cache: "no-store" }).then(keep));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(PREFIX) && (OFF || name !== CACHE)) await caches.delete(name);
      }
      if (OFF) await self.registration.unregister();
      else await self.clients.claim();
    })()
  );
});

if (!OFF) {
  self.addEventListener("fetch", (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== "GET" || url.origin !== self.location.origin) return;
    if (request.mode === "navigate" && url.pathname === PAGE) event.respondWith(page(event));
    // Named by their contents, so a kept copy is never out of date.
    else if (url.pathname.startsWith("/_next/static/")) event.respondWith(file(request));
  });
}

/** The page from the server, kept for later; the kept one if the server is away or failing. */
async function page(event) {
  let response;
  try {
    response = await fetch(event.request);
    if (response.ok) event.waitUntil(keep(response.clone()).catch(() => {})); // next time, then
    if (response.status < 500) return response;
  } catch {
    // No network.
  }
  return (await caches.match(PAGE, { cacheName: CACHE })) ?? response ?? Response.error();
}

async function file(request) {
  return (await caches.match(request.url, { cacheName: CACHE, ignoreVary: true })) ?? fetch(request);
}

/** The app's files a page or stylesheet mentions (the page's data drops the "/_next/"). */
const mentioned = (text) =>
  new Set((text.match(/static\/(?:chunks|css|media)\/[\w\-./%()[\]]+?\.(?:js|css|woff2)/g) ?? []).map((f) => `/_next/${f}`));

/**
 * Keeps a page with every file it needs. The files first, and the page only
 * once they're all in: a new version half-kept would open to nothing. The
 * version before keeps its files until the next one, for tabs still on it.
 */
async function keep(response) {
  if (!response.ok || response.redirected) throw new Error(`Can't keep ${PAGE}: ${response.status}`);
  const cache = await caches.open(CACHE);
  const before = await cache.match(PAGE);
  const wanted = mentioned(await response.clone().text());
  const add = async (path) => {
    if (await cache.match(path, { ignoreVary: true })) return;
    await cache.add(path);
  };
  await Promise.all([...wanted].map(add));
  // Fonts are only named in the styles. Without one, text falls back: no reason to stop.
  const fonts = await filesOfStyles(cache, wanted);
  await Promise.all([...fonts].map((f) => add(f).catch(() => {})));
  await cache.put(PAGE, response);

  const needed = new Set([...wanted, ...fonts]);
  if (before) {
    const old = mentioned(await before.text());
    for (const f of [...old, ...(await filesOfStyles(cache, old))]) needed.add(f);
  }
  for (const { url } of await cache.keys()) {
    const { pathname } = new URL(url);
    if (pathname !== PAGE && !needed.has(decodeURI(pathname)) && !needed.has(pathname)) await cache.delete(url);
  }
}

/** The files named in those stylesheets that are kept. Their addresses are relative ("../media/x.woff2"). */
async function filesOfStyles(cache, files) {
  const found = new Set();
  for (const path of files) {
    if (!path.endsWith(".css")) continue;
    const css = await cache.match(path, { ignoreVary: true });
    if (!css) continue;
    for (const [, ref] of (await css.text()).matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)) {
      found.add(new URL(ref, new URL(path, self.location.origin)).pathname);
    }
  }
  return found;
}
