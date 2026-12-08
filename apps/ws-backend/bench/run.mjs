// Load test for the live server: the same load against each server variant,
// one at a time, on its own port. Needs the dev stack's Postgres and HTTP
// API (pnpm dev:local); the WS server under test is started here.
//
//   node bench/run.mjs [--rooms 60] [--per-room 10] [--seconds 10] [--only node,bun]
//
// Users are test accounts (@e2e.mspaint.test): the e2e teardown deletes them.
import { fork, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = join(HERE, "..");
const OUT = join(PKG, ".bench");
const API = process.env.BENCH_API_URL ?? "http://localhost:3030";
const PORT = 8090;

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const ROOMS = Number(arg("rooms", 60));
const PER_ROOM = Number(arg("per-room", 10));
const SECONDS = Number(arg("seconds", 10));
const WORKERS = Number(arg("workers", 6));
const ROOMS_PER_GROUP = 15; // members join every room of their group: under the 20 joins per user limit

const VARIANTS = {
  "node-before": { cmd: "node", args: [join(OUT, "baseline/index.js")], about: "Node + ws, the code before this change" },
  node: { cmd: "node", args: [join(PKG, "dist/index.js")], about: "Node + ws, shared room logic" },
  "bun-ws": { cmd: "bun", args: [join(PKG, "dist/index.js")], about: "Bun running the Node build (ws on Bun)" },
  bun: { cmd: "bun", args: [join(PKG, "src/bun.ts")], about: "Bun's own WebSocket server (bun.ts)" },
  "bun-smol": { cmd: "bun", args: ["--smol", join(PKG, "src/bun.ts")], about: "bun.ts with --smol (a smaller heap, collected more often)" },
};
// "node-before" needs an older build copied to .bench/baseline (with its port
// read from WS_PORT); without one it's skipped.
const only = arg("only", Object.keys(VARIANTS).join(","))
  .split(",")
  .filter((v) => v !== "node-before" || existsSync(join(OUT, "baseline/index.js")));

// --- Setup: users and rooms, made once and reused ---

const ip = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join(".")}`;
async function req(method, path, token, body) {
  const r = await fetch(API + path, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": ip(), ...(token && { Authorization: token }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const json = await r.json().catch(() => null);
  if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
  return json;
}
async function signup(name) {
  const email = `bench-${randomUUID().slice(0, 8)}@e2e.mspaint.test`;
  const body = await req("POST", "/signup", null, { username: name, email, password: "secret12" });
  const userId = JSON.parse(Buffer.from(body.token.split(".")[1], "base64url").toString()).userId;
  return { token: body.token, userId };
}

async function setup() {
  const file = join(OUT, `setup-${ROOMS}x${PER_ROOM}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  console.log(`setting up ${ROOMS} rooms of ${PER_ROOM}...`);
  const clients = [];
  for (let g = 0; g * ROOMS_PER_GROUP < ROOMS; g++) {
    const users = await Promise.all(Array.from({ length: PER_ROOM }, (_, i) => signup(`b${g}u${i}`)));
    const [owner, ...members] = users;
    const n = Math.min(ROOMS_PER_GROUP, ROOMS - g * ROOMS_PER_GROUP);
    for (let r = 0; r < n; r++) {
      const { room } = await req("POST", "/room", owner.token, { name: `bench-${randomUUID().slice(0, 8)}` });
      await Promise.all(
        members.map(async (m) => {
          await req("POST", "/room/join", m.token, { code: room.shareCode });
          await req("POST", `/room/${room.id}/requests/${m.userId}/approve`, owner.token);
        })
      );
      users.forEach((u) => clients.push({ token: u.token, roomId: room.id, i: clients.length }));
    }
  }
  writeFileSync(file, JSON.stringify(clients));
  return clients;
}

// --- The server under test, and what it uses ---

const listening = (port) =>
  new Promise((resolve) => {
    const s = createConnection(port, "127.0.0.1");
    s.on("connect", () => (s.destroy(), resolve(true)));
    s.on("error", () => resolve(false));
  });

function envFile(path) {
  const env = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?([^"\n]*)"?\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

/** CPU seconds (all threads) and resident memory of a process, from /proc. */
function usage(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const cpu = (Number(f[11]) + Number(f[12])) / 100; // utime + stime, in ticks of 1/100 s
    const rss = Number(readFileSync(`/proc/${pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/)[1]) / 1024;
    return { cpu, rss };
  } catch {
    return null;
  }
}

/** Measures the server while `fn` runs: CPU % of one core, average and peak memory. */
async function measured(pid, fn) {
  const start = usage(pid);
  const t0 = performance.now();
  const rss = [];
  const timer = setInterval(() => {
    const u = usage(pid);
    if (u) rss.push(u.rss);
  }, 200);
  const result = await fn();
  clearInterval(timer);
  const end = usage(pid);
  const wall = (performance.now() - t0) / 1000;
  return {
    ...result,
    cpuPct: ((end.cpu - start.cpu) / wall) * 100,
    rssAvg: rss.reduce((a, b) => a + b, 0) / Math.max(1, rss.length),
    rssPeak: Math.max(end.rss, ...rss),
  };
}

// --- Workers ---

function ask(worker, cmd, reply) {
  return new Promise((resolve, reject) => {
    const on = (m) => {
      if (m.op === "error") return worker.off("message", on), reject(new Error(m.message));
      if (m.op === reply) worker.off("message", on), resolve(m);
    };
    worker.on("message", on);
    worker.send(cmd);
  });
}

function percentiles(hist) {
  const total = hist.reduce((a, b) => a + b, 0);
  const at = (q) => {
    let seen = 0;
    for (let i = 0; i < hist.length; i++) {
      seen += hist[i];
      if (seen >= q * total) return i / 10;
    }
    return NaN;
  };
  let sum = 0;
  hist.forEach((n, i) => (sum += n * (i / 10 + 0.05)));
  return { n: total, mean: sum / total, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

async function phase(workers, cmd) {
  const replies = await Promise.all(workers.map((w) => ask(w, cmd, "done")));
  const hist = new Array(replies[0].hist.length).fill(0);
  let received = 0;
  let expected = 0;
  let unconfirmed = 0;
  for (const r of replies) {
    r.hist.forEach((n, i) => (hist[i] += n));
    received += r.received;
    expected += r.expected;
    unconfirmed += r.unconfirmed ?? 0;
  }
  return {
    latency: percentiles(hist),
    delivered: received / expected,
    perSecond: received / cmd.seconds,
    unconfirmed,
  };
}

async function runVariant(name, clients, baseEnv) {
  const v = VARIANTS[name];
  console.log(`\n=== ${name}: ${v.about}`);
  const server = spawn(v.cmd, v.args, {
    cwd: PKG,
    env: { ...process.env, ...baseEnv, WS_PORT: String(PORT), NODE_ENV: "development" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 100 && !(await listening(PORT)); i++) await new Promise((r) => setTimeout(r, 100));
  if (!(await listening(PORT))) throw new Error(`${name} didn't start`);
  await new Promise((r) => setTimeout(r, 500));
  const idle = usage(server.pid);

  const workers = Array.from({ length: WORKERS }, () => fork(join(HERE, "worker.mjs")));
  // Whole rooms per worker.
  const rooms = [...new Set(clients.map((c) => c.roomId))];
  const share = workers.map(() => []);
  for (const c of clients) share[rooms.indexOf(c.roomId) % WORKERS].push(c);

  const results = { variant: name, about: v.about, idleRss: idle.rss };
  const connect = await measured(server.pid, async () => {
    const t0 = performance.now();
    const replies = await Promise.all(
      workers.map((w, k) => ask(w, { op: "connect", url: `ws://127.0.0.1:${PORT}`, clients: share[k] }, "connected"))
    );
    const times = replies.flatMap((r) => r.times).sort((a, b) => a - b);
    return {
      totalMs: performance.now() - t0,
      p50: times[Math.floor(times.length / 2)],
      p95: times[Math.floor(times.length * 0.95)],
    };
  });
  results.connect = connect;
  console.log(`connect ${clients.length}: ${connect.totalMs.toFixed(0)}ms, p95 ${connect.p95.toFixed(1)}ms, rss ${connect.rssPeak.toFixed(0)}MB`);
  await new Promise((r) => setTimeout(r, 1000));
  results.connectedRss = usage(server.pid).rss;

  for (const hz of [10, 25, 50]) {
    const r = await measured(server.pid, () => phase(workers, { op: "cursor", hz, seconds: SECONDS }));
    results[`cursor${hz}`] = r;
    console.log(
      `cursors ${hz}/s each: ${Math.round(r.perSecond)} msg/s out, delivered ${(r.delivered * 100).toFixed(1)}%, ` +
        `p50 ${r.latency.p50}ms p95 ${r.latency.p95}ms p99 ${r.latency.p99}ms, cpu ${r.cpuPct.toFixed(0)}%, rss ${r.rssPeak.toFixed(0)}MB`
    );
  }
  const d = await measured(server.pid, () => phase(workers, { op: "draw", hz: 1, seconds: SECONDS }));
  results.draw = d;
  console.log(
    `draws 1/s each: ${clients.length} writes/s, delivered ${(d.delivered * 100).toFixed(1)}%, unconfirmed ${d.unconfirmed}, ` +
      `p50 ${d.latency.p50}ms p95 ${d.latency.p95}ms p99 ${d.latency.p99}ms, cpu ${d.cpuPct.toFixed(0)}%`
  );

  await Promise.all(workers.map((w) => ask(w, { op: "close" }, "closed")));
  workers.forEach((w) => w.kill());
  // Everyone gone: how much memory the server gives back.
  await new Promise((r) => setTimeout(r, 10_000));
  results.afterRss = usage(server.pid).rss;
  console.log(`memory: idle ${results.idleRss.toFixed(0)}MB, ${clients.length} connected ${results.connectedRss.toFixed(0)}MB, 10s after all left ${results.afterRss.toFixed(0)}MB`);
  server.kill();
  await new Promise((r) => server.once("exit", r));
  return results;
}

mkdirSync(OUT, { recursive: true });
const repo = join(PKG, "../..");
const baseEnv = { ...envFile(join(repo, ".env.dev")), ...envFile(join(repo, "packages/db-config/.env")) };
const clients = await setup();
console.log(`${clients.length} connections in ${ROOMS} rooms of ${PER_ROOM}; ${WORKERS} load workers; ${SECONDS}s per phase`);
const all = [];
for (const name of only) all.push(await runVariant(name, clients, baseEnv));
const file = join(OUT, `results-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify(all, null, 2));
console.log(`\nresults: ${file}`);
