import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { connectionStays, decodeJwt, randomIp, req, signup } from "../../lib/api";

// The dev secret: from the environment, or the .env.dev `pnpm dev:local` made.
const SECRET =
  process.env.JWT_SECRET ??
  readFileSync(resolve(__dirname, "../../../.env.dev"), "utf8").match(/JWT_SECRET=(.+)/)?.[1]?.trim() ??
  "";

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
function signHS256(payload: object, secret: string) {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ iat: Math.floor(Date.now() / 1000), ...payload });
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}
const unsigned = (payload: object) => `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;

const listRooms = (token: string) => req("GET", "/rooms", token).then((r) => r.status);
const refreshWith = async (cookie: string) => {
  const r = await fetch(`${process.env.E2E_API_URL ?? "http://localhost:3030"}/refresh-token`, {
    method: "POST",
    headers: { cookie: `refreshToken=${cookie}`, "x-forwarded-for": randomIp() },
  });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test("access and refresh tokens can't stand in for each other, and forged tokens are refused", async () => {
  expect(SECRET.length, "JWT_SECRET (env or .env.dev)").toBeGreaterThanOrEqual(32);
  const user = await signup("authy");
  const { userId, email } = decodeJwt(user.token);

  await test.step("tokens are typed", () => {
    expect(decodeJwt(user.token).typ).toBe("access");
    expect(decodeJwt(user.refresh).typ).toBe("refresh");
  });

  const forged = signHS256({ userId, email, typ: "access" }, "secretcode"); // the old fallback secret
  const untyped = signHS256({ userId, email }, SECRET); // the pre-`typ` format
  const noneAlg = unsigned({ userId, email, typ: "access" });

  await test.step("HTTP API", async () => {
    expect(await listRooms(user.token), "access token").toBe(200);
    expect(await listRooms(user.refresh), "refresh token").toBe(401);
    expect(await listRooms(forged), "forged with old secret").toBe(401);
    expect(await listRooms(untyped), "untyped token").toBe(401);
    expect(await listRooms(noneAlg), "alg=none").toBe(401);
  });

  await test.step("WebSocket", async () => {
    expect(await connectionStays(user.token), "access token").toBe(true);
    expect(await connectionStays(user.refresh), "refresh token").toBe(false);
    expect(await connectionStays(forged), "forged token").toBe(false);
  });

  await test.step("refresh endpoint", async () => {
    expect((await refreshWith(user.token)).status, "access token as cookie").toBe(401);
    const rotated = await refreshWith(user.refresh);
    expect(rotated.status).toBe(200);
    expect(decodeJwt(rotated.body.token).typ).toBe("access");
    expect(await listRooms(rotated.body.token)).toBe(200);
  });
});
