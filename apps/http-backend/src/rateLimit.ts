import type { Request, Response, NextFunction } from "express";

/**
 * In-memory fixed-window counters. Enough for one server process; with
 * several instances the limits apply per instance (move to Redis then).
 */
export class Limiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    readonly limit: number,
    readonly windowMs: number
  ) {
    // Drop finished windows now and then so the map can't grow forever.
    setInterval(() => {
      const now = Date.now();
      for (const [key, h] of this.hits) if (h.resetAt <= now) this.hits.delete(key);
    }, Math.min(windowMs, 60_000)).unref();
  }

  private current(key: string) {
    const now = Date.now();
    let h = this.hits.get(key);
    if (!h || h.resetAt <= now) {
      h = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, h);
    }
    return h;
  }

  /** Seconds until `key` may try again, or 0 if it's under the limit. */
  blockedFor(key: string): number {
    const h = this.hits.get(key);
    if (!h || h.resetAt <= Date.now() || h.count < this.limit) return 0;
    return Math.ceil((h.resetAt - Date.now()) / 1000);
  }

  /** Counts one hit. */
  hit(key: string): void {
    this.current(key).count++;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }
}

/** Sends the standard "slow down" response. */
export function tooMany(res: Response, retryAfter: number, what = "attempts") {
  const minutes = Math.ceil(retryAfter / 60);
  res.setHeader("Retry-After", String(retryAfter));
  res.status(429).json({
    message: `Too many ${what}. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
  });
}

/**
 * Middleware: counts every request against `key(req)` and refuses with 429
 * once the limit is reached.
 */
export function rateLimit(limiter: Limiter, key: (req: Request) => string, what?: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const k = key(req);
    const wait = limiter.blockedFor(k);
    if (wait) return tooMany(res, wait, what);
    limiter.hit(k);
    next();
  };
}

/** The client's IP. Behind a proxy this needs `trust proxy` (see TRUST_PROXY). */
export const byIp = (req: Request) => `ip:${req.ip ?? "unknown"}`;

/** This machine. */
export const isLoopback = (ip: string | undefined) =>
  ip === "::1" || ip === "::ffff:127.0.0.1" || !!ip?.startsWith("127.");

/**
 * Middleware: the per-IP limit on every request. Outside production, this
 * machine is exempt: a dev's browsers, and the e2e suite's, all share it.
 */
export function perIpLimit(limiter: Limiter) {
  const limit = rateLimit(limiter, byIp, "requests");
  const production = process.env.NODE_ENV === "production";
  return (req: Request, res: Response, next: NextFunction) =>
    !production && isLoopback(req.ip) ? next() : limit(req, res, next);
}

/**
 * Parses TRUST_PROXY for Express's "trust proxy" setting: a hop count
 * ("1"), "true"/"false", or a list of addresses/subnets ("loopback, 10.0.0.0/8").
 */
export function trustProxySetting(value = process.env.TRUST_PROXY): boolean | number | string {
  const v = value?.trim();
  if (!v || v === "false") return false;
  if (v === "true") return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}
