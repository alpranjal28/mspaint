import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { connect, connectionStays, createRoom, randomIp, req, signup, sleep, waitFor } from "../../lib/api";
import { rowCount } from "../../lib/db";
import { TEST_EMAIL_DOMAIN } from "../../lib/env";

const email = (tag: string) => `${tag}-${randomUUID().slice(0, 8)}@${TEST_EMAIL_DOMAIN}`;
const signin = (mail: string, password: string, ip?: string) =>
  req("POST", "/signin", null, { email: mail, password }, ip);

test("sign-in gives the same answer for an unknown email and a wrong password", async () => {
  const user = await signup("same");
  const unknown = await signin(email("nobody"), "secret12");
  const wrong = await signin(user.email, "not-it-12");
  expect(unknown.status).toBe(401);
  expect(wrong.status).toBe(401);
  expect(unknown.body).toEqual(wrong.body);
  expect(unknown.body.message).toBe("Wrong email or password");

  // Both run a bcrypt compare, so timing doesn't tell them apart either.
  const time = async (mail: string) => {
    const start = performance.now();
    for (let i = 0; i < 3; i++) await signin(mail, "not-it-12");
    return performance.now() - start;
  };
  const tUnknown = await time(email("nobody"));
  const tWrong = await time((await signup("timing")).email);
  expect(tUnknown, `unknown ${tUnknown}ms vs wrong password ${tWrong}ms`).toBeGreaterThan(tWrong / 3);
});

test("five wrong passwords lock the account for a while, from any IP", async () => {
  const user = await signup("locked");
  const other = await signup("bystander");
  for (let i = 0; i < 5; i++) expect((await signin(user.email, `wrong-${i}-pw`)).status).toBe(401);

  const locked = await signin(user.email, "secret12");
  expect(locked.status, "even the right password is refused").toBe(429);
  expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(locked.body.message).toMatch(/Too many failed sign-ins/);
  // Email case doesn't give a fresh bucket.
  expect((await signin(user.email.toUpperCase(), "secret12")).status).toBe(429);
  expect((await signin(other.email, "secret12")).status, "other accounts unaffected").toBe(200);
});

test("a successful sign-in clears the failure count", async () => {
  const user = await signup("forgetful");
  for (let i = 0; i < 4; i++) await signin(user.email, `wrong-${i}-pw`);
  expect((await signin(user.email, "secret12")).status).toBe(200);
  for (let i = 0; i < 4; i++) expect((await signin(user.email, `wrong-${i}-pw`)).status).toBe(401);
  expect((await signin(user.email, "secret12")).status).toBe(200);
});

test("one IP gets 20 sign-in attempts per window", async () => {
  const ip = randomIp();
  for (let i = 0; i < 20; i++) expect((await signin(email(`spray${i}`), "secret12", ip)).status).toBe(401);
  const blocked = await signin(email("spray"), "secret12", ip);
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get("retry-after")).toBeTruthy();
  expect((await signin(email("elsewhere"), "secret12")).status, "other IPs unaffected").toBe(401);
});

test("one IP can create 5 accounts an hour", async () => {
  const ip = randomIp();
  const make = () => req("POST", "/signup", null, { username: "bulk", email: email("bulk"), password: "secret12" }, ip);
  for (let i = 0; i < 5; i++) expect((await make()).status).toBe(200);
  expect((await make()).status).toBe(429);
});

test("passwords longer than bcrypt reads are refused", async () => {
  const signupWith = (password: string) =>
    req("POST", "/signup", null, { username: "longpw", email: email("longpw"), password });
  expect((await signupWith("x".repeat(73))).status).toBe(400);
  expect((await signupWith("x".repeat(72))).status).toBe(200);
  expect((await signin(email("huge"), "x".repeat(10_000))).status).toBe(400);
});

test("guessing share codes is capped per user", async () => {
  const user = await signup("guesser");
  for (let i = 0; i < 20; i++) {
    expect((await req("POST", "/room/join", user.token, { code: `NOPE${i}XYZ` })).status).toBe(404);
  }
  expect((await req("POST", "/room/join", user.token, { code: "NOPEXYZ" })).status).toBe(429);
  // A new IP doesn't reset it: the key is the user.
  expect((await req("POST", "/room/join", user.token, { code: "NOPEXYZ" }, randomIp())).status).toBe(429);
});

test("share codes are 8 unambiguous characters", async () => {
  const user = await signup("coder");
  const codes = await Promise.all([0, 1, 2, 3].map(() => createRoom(user.token).then((r) => r.shareCode)));
  for (const code of codes) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  expect(new Set(codes).size).toBe(codes.length);
});

test("an oversized WebSocket message closes the connection", async () => {
  const user = await signup("bigframe");
  const live = await connect(user.token);
  live.send("x".repeat(2 * 1024 * 1024));
  expect(await waitFor(() => live.closeCode, 4000)).toBe(1009);
  expect(await connectionStays(user.token), "server still up").toBe(true);
});

test("a flood of drawing messages is capped and the server stays up", async () => {
  const user = await signup("flooder");
  const room = await createRoom(user.token);
  const live = await connect(user.token);
  live.send({ type: "subscribe", roomId: room.id });
  expect(await waitFor(() => live.inbox.find((m) => m.type === "subscribed"))).toBeTruthy();

  const draw = (i: number) => ({
    type: "chat",
    roomId: room.id,
    message: JSON.stringify({
      id: `flood-${i}`,
      function: "draw",
      shape: { type: "rect", x: i, y: 0, width: 4, height: 4 },
      timestamp: Date.now(),
    }),
  });
  const sent = 1600;
  for (let i = 0; i < sent; i++) live.send(draw(i));

  // The burst allows 1000 writes; the rest (bar a little refill) are dropped.
  let last = -1;
  await expect
    .poll(() => {
      const n = rowCount(room.id);
      const settled = n === last;
      last = n;
      return settled && n > 0;
    }, { timeout: 20_000, intervals: [500] })
    .toBe(true);
  const stored = rowCount(room.id);
  expect(stored).toBeGreaterThanOrEqual(1000);
  expect(stored).toBeLessThan(sent);
  expect(live.closeCode, "flooding drops messages, it doesn't disconnect").toBeNull();

  // Other connections, even the same user's, still work.
  const fresh = await connect(user.token);
  fresh.send({ type: "subscribe", roomId: room.id });
  expect(await waitFor(() => fresh.inbox.find((m) => m.type === "subscribed"))).toBeTruthy();
  fresh.send(draw(99_999));
  await expect.poll(() => rowCount(room.id)).toBe(stored + 1);
  live.ws.close();
  fresh.ws.close();
});

test("one user can hold 20 live connections", async () => {
  const user = await signup("tabby");
  const open = [];
  for (let i = 0; i < 20; i++) open.push(await connect(user.token));
  await sleep(200);
  expect(open.every((c) => c.closeCode === null)).toBe(true);

  const extra = await connect(user.token);
  expect(await waitFor(() => extra.closeCode, 3000)).toBe(1008);
  expect(await connectionStays((await signup("neighbour")).token), "other users unaffected").toBe(true);

  open.pop()!.ws.close();
  await sleep(200);
  expect(await connectionStays(user.token), "a freed slot can be reused").toBe(true);
  open.forEach((c) => c.ws.close());
});
