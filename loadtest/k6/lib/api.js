// Helpers shared by the k6 scenarios: the HTTP API, test accounts, rooms.
// Runs in k6 (not Node). See ../README.md.
import http from "k6/http";
import encoding from "k6/encoding";

export const BASE_HTTP = __ENV.BASE_HTTP || "http://localhost:3030";
export const BASE_WS = __ENV.BASE_WS || "ws://localhost:8080";

// Test accounts use the e2e domain so the e2e teardown deletes them.
export const TEST_EMAIL_DOMAIN = "e2e.mspaint.test";

/** A short random id (k6 has no crypto.randomUUID everywhere). */
export const rid = (n = 12) => {
  let s = "";
  while (s.length < n) s += Math.random().toString(36).slice(2);
  return s.slice(0, n);
};

// A made-up client IP per request. The dev stack trusts X-Forwarded-For
// (TRUST_PROXY=true), and sign-up is held to 5 an hour per IP, so seeding
// many accounts needs many "IPs". This matches req() in apps/ws-backend/bench/run.mjs.
const fakeIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join(".")}`;

function params(token, name) {
  return {
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": fakeIp(),
      // The API takes the access token as is: no "Bearer ".
      ...(token && { Authorization: token }),
    },
    tags: name ? { name } : undefined,
  };
}

/** One API request; throws on a non-2xx so setup fails loudly. */
export function req(method, path, token, body, name) {
  const r = http.request(method, BASE_HTTP + path, body === undefined ? null : JSON.stringify(body), params(token, name));
  if (r.status < 200 || r.status >= 300) {
    throw new Error(`${method} ${path}: ${r.status} ${r.body}`);
  }
  return r.body ? r.json() : null;
}

/** The same request as a batch entry, for http.batch(). */
const batchEntry = (method, path, token, body) => [
  method,
  BASE_HTTP + path,
  body === undefined ? null : JSON.stringify(body),
  params(token),
];

function batch(entries) {
  return http.batch(entries).map((r, i) => {
    if (r.status < 200 || r.status >= 300) {
      throw new Error(`${entries[i][0]} ${entries[i][1]}: ${r.status} ${r.body}`);
    }
    return r.body ? r.json() : null;
  });
}

const userIdOf = (token) => JSON.parse(encoding.b64decode(token.split(".")[1], "rawurl", "s")).userId;

/** Signs up `count` test accounts at once: [{ token, userId }]. */
export function signupMany(count, prefix = "k6") {
  const entries = Array.from({ length: count }, (_, i) =>
    batchEntry("POST", "/signup", null, {
      // Usernames are 3 to 20 characters.
      username: `${prefix}${i}-${rid(6)}`.slice(0, 20),
      email: `k6-${rid(16)}@${TEST_EMAIL_DOMAIN}`,
      password: "secret12",
    })
  );
  return batch(entries).map((b) => ({ token: b.token, userId: userIdOf(b.token) }));
}

/** Creates a room owned by `owner`: { id, shareCode, ... }. */
export function createRoom(owner) {
  // Room names are 3 to 20 characters and unique.
  return req("POST", "/room", owner.token, { name: `k6-${rid(14)}` }).room;
}

/**
 * Members ask to join with the share code, then the owner approves them all.
 * Each member may join at most 20 rooms per 15 minutes: callers keep groups
 * of members to 15 rooms or fewer.
 */
export function joinAndApprove(room, owner, members) {
  if (!members.length) return;
  batch(members.map((m) => batchEntry("POST", "/room/join", m.token, { code: room.shareCode })));
  batch(members.map((m) => batchEntry("POST", `/room/${room.id}/requests/${m.userId}/approve`, owner.token)));
}

/** Rooms per group of members: under the 20 joins per user limit. */
export const ROOMS_PER_GROUP = 15;
