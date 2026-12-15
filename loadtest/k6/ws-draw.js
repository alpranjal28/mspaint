// Live drawing under load: ROOMS rooms of PER_ROOM clients each. Every client
// subscribes, moves its cursor and draws, the way an open canvas does.
//
//   k6 run loadtest/k6/ws-draw.js
//   k6 run -e ROOMS=20 -e PER_ROOM=10 -e DRAW_HZ=5 -e HOLD=60 loadtest/k6/ws-draw.js
//
// Measures:
//   draw_confirm_ms    send a draw -> its own `broadcasted` echo (stored, then sent to the room)
//   draws_unconfirmed  draws never echoed (writes over the limit are dropped silently)
//   cursor_relay_ms    a cursor -> another client of the room receiving it
//   subscribe_ms       socket open -> `subscribed`
import { WebSocket } from "k6/websockets";
import { setInterval, clearInterval, setTimeout } from "k6/timers";
import { Counter, Trend } from "k6/metrics";
import { BASE_WS, ROOMS_PER_GROUP, createRoom, joinAndApprove, rid, signupMany } from "./lib/api.js";

const ROOMS = Number(__ENV.ROOMS || 10);
const PER_ROOM = Number(__ENV.PER_ROOM || 10);
const DRAW_HZ = Number(__ENV.DRAW_HZ || 2); // per client; the server allows 50/s sustained
const CURSOR_HZ = Number(__ENV.CURSOR_HZ || 25); // the canvas throttles cursors to 40ms
const RAMP = Number(__ENV.RAMP || 20); // seconds over which clients connect
const HOLD = Number(__ENV.HOLD || 60); // seconds each client stays once connected
const DRAIN = 3; // seconds at the end with no new draws, so the last ones can be confirmed
const SLOTS = ROOMS * PER_ROOM;

const drawConfirm = new Trend("draw_confirm_ms", true);
const cursorRelay = new Trend("cursor_relay_ms", true);
const subscribeTime = new Trend("subscribe_ms", true);
const drawsSent = new Counter("draws_sent");
const drawsUnconfirmed = new Counter("draws_unconfirmed");
const wsErrors = new Counter("ws_errors");
const wsClosedEarly = new Counter("ws_closed_early");

export const options = {
  setupTimeout: "10m",
  scenarios: {
    live: {
      executor: "per-vu-iterations",
      vus: SLOTS,
      iterations: 1,
      maxDuration: `${RAMP + HOLD + 60}s`,
    },
  },
  thresholds: {
    draw_confirm_ms: ["p(95)<250"],
    draws_unconfirmed: ["count==0"],
    cursor_relay_ms: ["p(95)<100"],
    ws_errors: ["count==0"],
    ws_closed_early: ["count==0"],
  },
};

// One client slot per VU: { token, roomId }. Each room's owner is a client too.
export function setup() {
  const clients = [];
  for (let g = 0; g * ROOMS_PER_GROUP < ROOMS; g++) {
    const [owner, ...members] = signupMany(PER_ROOM, `k6g${g}u`);
    const n = Math.min(ROOMS_PER_GROUP, ROOMS - g * ROOMS_PER_GROUP);
    for (let r = 0; r < n; r++) {
      const room = createRoom(owner);
      joinAndApprove(room, owner, members);
      for (const u of [owner, ...members]) clients.push({ token: u.token, roomId: room.id });
    }
  }
  console.log(`seeded ${ROOMS} rooms x ${PER_ROOM} clients`);
  return { clients };
}

export default function ({ clients }) {
  const slot = clients[__VU - 1];
  const roomId = slot.roomId;
  const pending = new Map(); // draw id -> send time
  const timers = [];
  let closing = false;

  // Spread connections over RAMP seconds instead of all at once.
  setTimeout(connect, (RAMP * 1000 * (__VU - 1)) / SLOTS);

  function connect() {
    const opened = Date.now();
    const ws = new WebSocket(`${BASE_WS}?token=${encodeURIComponent(slot.token)}`);

    ws.onopen = () => ws.send(JSON.stringify({ type: "subscribe", roomId }));

    ws.onerror = (e) => {
      wsErrors.add(1);
      console.warn(`VU ${__VU} ws error: ${e.error}`);
    };

    ws.onclose = () => {
      timers.forEach(clearInterval);
      if (!closing) wsClosedEarly.add(1);
      drawsUnconfirmed.add(pending.size);
    };

    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.type === "subscribed") {
        subscribeTime.add(Date.now() - opened);
        start(ws);
      } else if (m.type === "broadcasted" && pending.size) {
        // Every draw in the room arrives here; only our own confirm ours.
        let id;
        try {
          id = JSON.parse(m.message).id;
        } catch {
          return;
        }
        const sent = pending.get(id);
        if (sent !== undefined) {
          drawConfirm.add(Date.now() - sent);
          pending.delete(id);
        }
      } else if (m.type === "cursor") {
        // y carries the sender's send time (same machine, same clock).
        cursorRelay.add(Date.now() - m.y);
      } else if (m.type === "subscribe-error" || m.type === "subscribe-pending") {
        console.warn(`VU ${__VU} not admitted to room ${roomId}: ${m.type} ${m.message ?? ""}`);
        wsErrors.add(1);
        closing = true;
        ws.close();
      }
    };
  }

  function start(ws) {
    const stopDrawingAt = Date.now() + (HOLD - DRAIN) * 1000;
    timers.push(
      setInterval(() => {
        ws.send(JSON.stringify({ type: "cursor", roomId, x: __VU, y: Date.now() }));
      }, 1000 / CURSOR_HZ)
    );
    if (DRAW_HZ > 0) {
      timers.push(
        setInterval(() => {
          if (Date.now() > stopDrawingAt) return;
          const id = `k6-${rid(16)}`;
          const message = JSON.stringify({
            id,
            function: "draw",
            shape: { type: "rect", x: Math.random() * 2000, y: Math.random() * 2000, width: 80, height: 60 },
            color: "#1f2937",
            strokeWidth: 2,
          });
          pending.set(id, Date.now());
          drawsSent.add(1);
          ws.send(JSON.stringify({ type: "chat", roomId, message }));
        }, 1000 / DRAW_HZ)
      );
    }
    // The client's keepalive.
    timers.push(setInterval(() => ws.send(JSON.stringify({ type: "ping" })), 5000));
    setTimeout(() => {
      closing = true;
      ws.close();
    }, HOLD * 1000);
  }
}
