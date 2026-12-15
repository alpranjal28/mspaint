// Seeds big boards for http-shapes.js: one owner, a few approved members,
// and a room per size in SIZES, filled straight in Postgres (drawing 50k shapes
// over the socket at the 50/s write limit would take ~17 minutes).
//
//   node loadtest/k6/seed-shapes.mjs [--sizes 1000,10000,50000] [--members 5]
//
// Writes loadtest/k6/.seed.json: [{ token, roomId, size }], one entry per
// member per room. Needs the dev stack (pnpm dev:local) for the API and the
// mspaint-postgres container. Accounts are @e2e.mspaint.test: the e2e
// teardown deletes them, with their rooms and shapes.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const API = process.env.BASE_HTTP ?? "http://localhost:3030";
const PG_CONTAINER = process.env.PG_CONTAINER ?? "mspaint-postgres";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const SIZES = arg("sizes", "1000,10000").split(",").map(Number);
const MEMBERS = Number(arg("members", 5));
if (SIZES.length > 15) throw new Error("at most 15 sizes: members may join 20 rooms per 15 minutes");

const fakeIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join(".")}`;
async function req(method, path, token, body) {
  const r = await fetch(API + path, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": fakeIp(), ...(token && { Authorization: token }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const json = await r.json().catch(() => null);
  if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
  return json;
}
async function signup(name) {
  const email = `k6-${randomUUID().slice(0, 12)}@e2e.mspaint.test`;
  const { token } = await req("POST", "/signup", null, { username: name, email, password: "secret12" });
  return { token, userId: JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).userId };
}
const sql = (query) =>
  execFileSync("docker", ["exec", PG_CONTAINER, "psql", "-U", "mspaint", "-d", "mspaint", "-v", "ON_ERROR_STOP=1", "-tAc", query], {
    encoding: "utf8",
  }).trim();

const tag = randomUUID().slice(0, 6);
const owner = await signup(`k6own-${tag}`);
const members = await Promise.all(Array.from({ length: MEMBERS }, (_, i) => signup(`k6m${i}-${tag}`)));
const seed = [];

for (const size of SIZES) {
  const { room } = await req("POST", "/room", owner.token, { name: `k6b-${randomUUID().slice(0, 14)}` });
  for (const m of members) {
    await req("POST", "/room/join", m.token, { code: room.shareCode });
    await req("POST", `/room/${room.id}/requests/${m.userId}/approve`, owner.token);
  }
  // A mix like a real board: three rects to every pencil stroke of 40 points.
  // The ids and values are generated, so nothing user-supplied reaches the SQL.
  sql(`
    insert into "Chat" ("roomId", "userId", message, "shapeId", erased, "updatedAt")
    select ${Number(room.id)}, '${owner.userId.replace(/[^0-9a-f-]/gi, "")}',
      case when g % 4 = 0 then
        json_build_object('id', 'k6s-' || g, 'function', 'draw', 'color', '#1f2937', 'strokeWidth', 2,
          'shape', json_build_object('type', 'pencil', 'points',
            (select json_agg(json_build_object('x', (g % 200) * 20 + p, 'y', (g / 200) * 20 + (p % 7))) from generate_series(1, 40) p)))
      else
        json_build_object('id', 'k6s-' || g, 'function', 'draw', 'color', '#1f2937', 'strokeWidth', 2,
          'shape', json_build_object('type', 'rect', 'x', (g % 200) * 20, 'y', (g / 200) * 20, 'width', 16, 'height', 12))
      end::text,
      'k6s-' || g, false, now()
    from generate_series(1, ${Number(size)}) g`);
  const stored = Number(sql(`select count(*) from "Chat" where "roomId" = ${Number(room.id)} and erased = false`));
  console.log(`room ${room.id}: ${stored} shapes`);
  for (const m of [owner, ...members]) seed.push({ token: m.token, roomId: room.id, size });
}

const out = join(HERE, ".seed.json");
writeFileSync(out, JSON.stringify(seed));
console.log(`wrote ${out} (${seed.length} entries)`);
