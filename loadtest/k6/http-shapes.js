// Opening boards under load: GET /room/:id/shapes, a page at a time until
// `next` is null, the way the canvas loads a room. Seed first:
//
//   node loadtest/k6/seed-shapes.mjs --sizes 1000,10000
//   k6 run loadtest/k6/http-shapes.js
//   k6 run -e VUS=50 -e HOLD=2m -e LIMIT=1000 loadtest/k6/http-shapes.js
//
// Measures board_open_ms (all pages of one board), tagged by `size`, and
// the per-page http_req_duration{name:shapes}.
import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Trend } from "k6/metrics";
import { BASE_HTTP } from "./lib/api.js";

const VUS = Number(__ENV.VUS || 20);
const LIMIT = Number(__ENV.LIMIT || 1000); // the canvas's page size
const THINK = Number(__ENV.THINK || 1); // seconds between board opens per VU

const seed = new SharedArray("seed", () => JSON.parse(open(__ENV.SEED_FILE || "./.seed.json")));
const sizes = [...new Set(seed.map((s) => s.size))];

const boardOpen = new Trend("board_open_ms", true);

export const options = {
  scenarios: {
    open_boards: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: __ENV.RAMP || "30s", target: VUS },
        { duration: __ENV.HOLD || "1m", target: VUS },
        { duration: "10s", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{name:shapes}": ["p(95)<300"],
    // One threshold per seeded size, so the summary lists each.
    ...Object.fromEntries(sizes.map((s) => [`board_open_ms{size:${s}}`, [s <= 1000 ? "p(95)<500" : "p(95)<3000"]])),
  },
};

export default function () {
  const s = seed[Math.floor(Math.random() * seed.length)];
  const t0 = Date.now();
  let after = 0;
  let shapes = 0;
  let pages = 0;
  for (;;) {
    const r = http.get(`${BASE_HTTP}/room/${s.roomId}/shapes?limit=${LIMIT}${after ? `&after=${after}` : ""}`, {
      headers: { Authorization: s.token },
      tags: { name: "shapes", size: String(s.size) },
    });
    if (!check(r, { "shapes 200": (res) => res.status === 200 })) return;
    const body = r.json();
    shapes += body.shapes.length;
    pages++;
    if (body.next === null) break;
    after = body.next;
  }
  boardOpen.add(Date.now() - t0, { size: String(s.size) });
  check(shapes, { "got every shape": (n) => n === s.size });
  if (__ENV.DEBUG) console.log(`room ${s.roomId}: ${shapes} shapes in ${pages} pages`);
  sleep(THINK);
}
