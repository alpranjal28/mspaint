import { type NextRequest, NextResponse } from "next/server";
import { HTTP_BACKEND_URL, WS_BACKEND_URL } from "./config";

const dev = process.env.NODE_ENV === "development";
const api = new URL(HTTP_BACKEND_URL).origin;
const live = new URL(WS_BACKEND_URL).origin;

/**
 * The site's Content-Security-Policy. Scripts run only with this response's
 * nonce (Next puts it on its own, the layout on the theme script), so markup
 * that slips into a page can't run any; and pages talk only to our servers.
 *
 * Styles may be inline: React's `style` props and Next's dev overlay are.
 * Dev also needs eval (React's stack traces) and the hot-reload socket.
 */
function policy(nonce: string, host: string) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    `connect-src 'self' ${api} ${live}${dev ? ` ws://${host}` : ""}`,
    // Said outright: 'strict-dynamic' would stop the service worker (public/sw.js).
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function middleware(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = policy(nonce, req.nextUrl.host);
  // On the request too: that's where Next and the layout read the nonce.
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = {
  // Pages only: files under _next and in public/ don't need one.
  matcher: ["/((?!_next/static|_next/image|sw\\.js$|.*\\.(?:svg|ico|png|webmanifest)$).*)"],
};
