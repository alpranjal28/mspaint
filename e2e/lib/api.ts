import { randomUUID } from "node:crypto";
import { API_URL, TEST_EMAIL_DOMAIN, WS_URL } from "./env";

export type Res = { status: number; body: any; headers: Headers };

/** A random client IP, so a request lands in its own per-IP rate-limit bucket. */
export const randomIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join(".")}`;

/**
 * A JSON request to the HTTP API. `token` is sent as the Authorization header.
 * Each request claims a random client IP (the dev server trusts
 * X-Forwarded-For), so tests never trip each other's per-IP limits; pass `ip`
 * to reuse one.
 */
export async function req(
  method: string,
  path: string,
  token?: string | null,
  body?: unknown,
  ip: string = randomIp()
): Promise<Res> {
  const r = await fetch(API_URL + path, {
    method,
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
      ...(token && { Authorization: token }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
}

export type TestUser = { username: string; email: string; token: string; userId: string; refresh: string };

/** Signs up a fresh test account (deleted by global teardown). */
export async function signup(username = "artist"): Promise<TestUser> {
  const email = `${username.toLowerCase()}-${randomUUID().slice(0, 8)}@${TEST_EMAIL_DOMAIN}`;
  const res = await req("POST", "/signup", null, { username, email, password: "secret12" });
  if (res.status !== 200 && res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  const token: string = res.body.token;
  const refresh = res.headers.get("set-cookie")?.match(/refreshToken=([^;]+)/)?.[1] ?? "";
  return { username, email, token, userId: decodeJwt(token).userId, refresh };
}

export type Room = { id: number; slug: string; shareCode: string };

export async function createRoom(token: string, name = "r" + randomUUID().slice(0, 10)): Promise<Room> {
  const res = await req("POST", "/room", token, { name });
  if (!res.body?.room) throw new Error(`create room failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.room;
}

export function decodeJwt(token: string): any {
  return JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
}

/** A live WebSocket connection that records every message it receives. */
export type Live = { ws: WebSocket; inbox: any[]; closeCode: number | null; send: (msg: unknown) => void };

/**
 * `ip` claims that client IP (X-Forwarded-For, which the dev server trusts),
 * for per-IP limits; without it the connection comes from this machine,
 * which outside production no per-IP limit counts.
 */
export function connect(token: string, ip?: string): Promise<Live> {
  return new Promise((resolve, reject) => {
    const url = `${WS_URL}?token=${encodeURIComponent(token)}`;
    // Node's WebSocket takes headers as a second argument; the DOM types don't know it.
    const ws = ip ? new WebSocket(url, { headers: { "x-forwarded-for": ip } } as any) : new WebSocket(url);
    const live: Live = { ws, inbox: [], closeCode: null, send: (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m)) };
    ws.onmessage = (e) => live.inbox.push(JSON.parse(String(e.data)));
    ws.onclose = (e) => (live.closeCode = e.code);
    ws.onopen = () => resolve(live);
    ws.onerror = () => reject(new Error("WebSocket failed to connect"));
  });
}

/** Whether the server keeps a connection with this token open (it closes bad ones at once). */
export function connectionStays(token: string): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
    let opened = false;
    ws.onopen = () => {
      opened = true;
      setTimeout(() => {
        resolve(ws.readyState === WebSocket.OPEN);
        ws.close();
      }, 400);
    };
    ws.onclose = () => !opened && resolve(false);
    ws.onerror = () => {};
  });
}

/** Polls until `fn` returns something truthy, or gives up after `ms`. */
export async function waitFor<T>(fn: () => T | null | undefined | false, ms = 4000): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
