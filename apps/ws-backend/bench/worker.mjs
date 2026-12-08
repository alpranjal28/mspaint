// One load-generator process: holds the connections for some whole rooms,
// so a sender and its receivers share a clock (performance.now()). Driven
// by the parent (run.mjs) over IPC.
import { randomUUID } from "node:crypto";
import WebSocket from "ws";

/** Latency histogram: 0.1ms bins up to 2s, the last bin for anything slower. */
const BINS = 20_000;
const newHist = () => new Uint32Array(BINS + 1);
const record = (h, ms) => h[Math.min(BINS, Math.max(0, Math.floor(ms * 10)))]++;

let clients = []; // { ws, roomId, i }
let hist = newHist();
let received = 0;
let expected = 0;
let pendingDraws = new Map(); // shape id -> sent at

function onMessage(c, raw) {
  const now = performance.now();
  const m = JSON.parse(raw.toString());
  received++;
  if (m.type === "cursor") {
    record(hist, now - m.y);
  } else if (m.type === "broadcasted") {
    // A draw's echo: to the sender, time from send to stored-and-confirmed.
    const id = m.message.slice(7, 43);
    const sentAt = pendingDraws.get(`${c.i}:${id}`);
    if (sentAt !== undefined) {
      record(hist, now - sentAt);
      pendingDraws.delete(`${c.i}:${id}`);
    }
  }
}

function connect(url, token, roomId, i) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const ws = new WebSocket(`${url}?token=${encodeURIComponent(token)}`);
    const c = { ws, roomId, i, ready: false };
    ws.on("message", (raw) => {
      if (!c.ready) {
        const m = JSON.parse(raw.toString());
        if (m.type === "subscribed") {
          c.ready = true;
          resolve({ c, ms: performance.now() - t0 });
        } else if (m.type === "subscribe-error" || m.type === "subscribe-pending") reject(new Error(m.type));
        return;
      }
      onMessage(c, raw);
    });
    ws.on("open", () => ws.send(JSON.stringify({ type: "subscribe", roomId })));
    ws.on("error", reject);
    ws.on("close", (code) => !c.ready && reject(new Error("closed " + code)));
  });
}

/** Every client sends `perSecond` messages for `seconds`, evenly spaced and staggered. */
async function drive(perSecond, seconds, make) {
  hist = newHist();
  received = 0;
  expected = 0;
  const interval = 1000 / perSecond;
  const end = performance.now() + seconds * 1000;
  const timers = clients.map((c, n) => {
    let t;
    const start = setTimeout(() => {
      t = setInterval(() => {
        if (performance.now() >= end || c.ws.readyState !== WebSocket.OPEN) return;
        expected += make(c);
        c.ws.send(c.out);
      }, interval);
    }, (n * 7) % interval);
    return () => (clearTimeout(start), clearInterval(t));
  });
  await new Promise((r) => setTimeout(r, seconds * 1000));
  timers.forEach((stop) => stop());
  // Let what's in flight arrive.
  await new Promise((r) => setTimeout(r, 1500));
}

process.on("message", async (cmd) => {
  try {
    if (cmd.op === "connect") {
      const times = [];
      // A few at a time: a connect storm, but not a refused one.
      for (let k = 0; k < cmd.clients.length; k += 25) {
        const batch = await Promise.all(
          cmd.clients.slice(k, k + 25).map((x) => connect(cmd.url, x.token, x.roomId, x.i))
        );
        for (const { c, ms } of batch) {
          clients.push(c);
          times.push(ms);
        }
      }
      process.send({ op: "connected", times });
    } else if (cmd.op === "cursor") {
      const size = new Map();
      for (const c of clients) size.set(c.roomId, (size.get(c.roomId) ?? 0) + 1);
      await drive(cmd.hz, cmd.seconds, (c) => {
        c.out = JSON.stringify({ type: "cursor", roomId: c.roomId, x: c.i, y: performance.now() });
        return size.get(c.roomId) - 1; // relayed to everyone else in the room
      });
      process.send({ op: "done", hist: [...hist], received, expected });
    } else if (cmd.op === "draw") {
      pendingDraws = new Map();
      const size = new Map();
      for (const c of clients) size.set(c.roomId, (size.get(c.roomId) ?? 0) + 1);
      await drive(cmd.hz, cmd.seconds, (c) => {
        const id = randomUUID();
        // `{"id":"` is 7 characters: the id sits at [7, 43) for onMessage.
        const message = JSON.stringify({
          id,
          function: "draw",
          shape: { type: "rect", x: 100, y: 100, width: 80, height: 60, strokeColor: "#ffffff" },
        });
        c.out = JSON.stringify({ type: "chat", roomId: c.roomId, message });
        pendingDraws.set(`${c.i}:${id}`, performance.now());
        return size.get(c.roomId); // to everyone, the sender included
      });
      process.send({ op: "done", hist: [...hist], received, expected, unconfirmed: pendingDraws.size });
    } else if (cmd.op === "close") {
      clients.forEach((c) => c.ws.close());
      clients = [];
      process.send({ op: "closed" });
    }
  } catch (e) {
    process.send({ op: "error", message: String(e?.stack ?? e) });
  }
});
