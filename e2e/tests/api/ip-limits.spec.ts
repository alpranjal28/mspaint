import { expect, test } from "@playwright/test";
import { connect, createRoom, randomIp, req, signup, waitFor } from "../../lib/api";

// Per-IP flood limits: high enough that people sharing an IP (two browsers,
// a household, a classroom) never notice. In development this machine is
// exempt, so these tests claim client IPs with X-Forwarded-For.

test("HTTP: 600 requests a minute per IP, then 429; other IPs unaffected", async () => {
  const ip = randomIp();
  // 600 in batches, all fine.
  for (let i = 0; i < 600; i += 50) {
    const batch = await Promise.all(Array.from({ length: 50 }, () => req("GET", "/", null, undefined, ip)));
    expect(batch.map((r) => r.status).filter((s) => s !== 200)).toEqual([]);
  }
  const over = await req("GET", "/", null, undefined, ip);
  expect(over.status).toBe(429);
  expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(over.body.message).toMatch(/Too many requests/);
  // Someone else carries on.
  expect((await req("GET", "/", null, undefined, randomIp())).status).toBe(200);
});

test("WebSocket: 60 new connections a minute per IP, then refused; other IPs unaffected", async () => {
  const user = await signup("flood");
  const ip = randomIp();
  // Opened and closed one by one: each account may hold only 20 at once.
  for (let i = 0; i < 60; i++) {
    const live = await connect(user.token, ip);
    live.ws.close();
  }
  await expect(connect(user.token, ip)).rejects.toThrow();
  const other = await connect(user.token, randomIp());
  expect(other.ws.readyState).toBe(WebSocket.OPEN);
  other.ws.close();
});

test("two people on one IP collaborate as usual", async () => {
  const ip = randomIp();
  const [alice, bob] = await Promise.all([signup("alice"), signup("bob")]);
  const room = await createRoom(alice.token);
  await req("POST", "/room/join", bob.token, { code: room.shareCode }, ip);
  await req("POST", `/room/${room.id}/requests/${bob.userId}/approve`, alice.token, undefined, ip);
  // A few tabs each, as when testing in two browsers.
  const tabs = await Promise.all([alice, alice, bob, bob].map((u) => connect(u.token, ip)));
  for (const t of tabs) t.send({ type: "subscribe", roomId: room.id });
  for (const t of tabs) expect(await waitFor(() => t.inbox.find((m) => m.type === "subscribed"))).toBeTruthy();

  const message = JSON.stringify({ id: crypto.randomUUID(), function: "draw", shape: { type: "rect", x: 1, y: 1, width: 5, height: 5 } });
  tabs[0]!.send({ type: "chat", roomId: room.id, message });
  for (const t of tabs) {
    expect(await waitFor(() => t.inbox.find((m) => m.type === "broadcasted" && m.message === message))).toBeTruthy();
  }
  tabs.forEach((t) => t.ws.close());
});
