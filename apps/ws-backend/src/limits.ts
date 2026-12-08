/** Rate limits and size caps for live connections. */

// Open sockets per user (tabs, devices). Past this, new ones are refused.
export const MAX_CONNECTIONS_PER_USER = 20;

// Token bucket: `capacity` messages in a burst, refilled at `perSecond`.
// Over the limit, messages are dropped rather than queued.
export class Bucket {
  private tokens: number;
  private last = Date.now();
  constructor(
    private capacity: number,
    private perSecond: number
  ) {
    this.tokens = capacity;
  }
  take() {
    const now = Date.now();
    this.tokens = Math.min(
      this.capacity,
      this.tokens + ((now - this.last) / 1000) * this.perSecond
    );
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
// Every message. Dragging a big selection sends one move per shape per
// frame, so this is generous: it only stops floods.
export const newMessageBucket = () => new Bucket(5000, 2000);
// Messages that write a row (draw, erase, style, ...). A paste or undo of
// many shapes fits in the burst; a sustained stream doesn't.
export const newWriteBucket = () => new Bucket(1000, 50);

/** Ids from clients (shapes, comments, frames, images): at most this long. */
export const ID_MAX = 100;

// --- New connections per IP: only stops floods ---
// A rate, not a cap on open sockets: a reload, a reconnect or another tab is
// a new connection, and a classroom or office shares one IP. Each account is
// separately held to MAX_CONNECTIONS_PER_USER open at once.
export const CONNECTS_PER_IP_PER_MINUTE = 60;

const connects = new Map<string, { count: number; resetAt: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [ip, c] of connects) if (c.resetAt <= now) connects.delete(ip);
}, 60_000).unref();

/** This machine. */
const isLoopback = (ip: string) => ip === "::1" || ip === "::ffff:127.0.0.1" || ip.startsWith("127.");

/**
 * Counts a new connection from `ip`; false once it's over the limit.
 * Outside production, this machine is exempt: a dev's browsers, the e2e
 * suite and the load test all connect from it.
 */
export function allowConnect(ip: string): boolean {
  if (process.env.NODE_ENV !== "production" && isLoopback(ip)) return true;
  const now = Date.now();
  let c = connects.get(ip);
  if (!c || c.resetAt <= now) {
    c = { count: 0, resetAt: now + 60_000 };
    connects.set(ip, c);
  }
  return ++c.count <= CONNECTS_PER_IP_PER_MINUTE;
}

/**
 * The client's IP, as the HTTP API's `req.ip` reads it: TRUST_PROXY is a hop
 * count ("1": Caddy), "true" (the first address in X-Forwarded-For), or
 * unset/"false" (the socket's own address). Address lists aren't supported
 * here: they count as unset.
 */
export function clientIp(remote: string | undefined, forwarded: string | null | undefined, trust = process.env.TRUST_PROXY?.trim()) {
  const socket = remote ?? "unknown";
  const hops = (forwarded ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (trust === "true") return hops[0] ?? socket;
  if (trust && /^\d+$/.test(trust)) {
    // Nearest first: the socket, then X-Forwarded-For from the right.
    const chain = [socket, ...hops.reverse()];
    return chain[Math.min(Number(trust), chain.length - 1)]!;
  }
  return socket;
}
