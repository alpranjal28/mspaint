// The live server on Bun's own WebSocket support (`bun src/bun.ts`). The
// same protocol and room logic as `index.ts` (Node, `ws`); what differs:
// - a room is a topic: one publish reaches the whole room, sent natively
//   rather than looped over in JS;
// - Bun pings idle clients itself and drops those that don't answer
//   (`idleTimeout`), in place of heartbeat.ts;
// - TypeScript runs as is: no build step.
import type { ServerWebSocket } from "bun";
import { allowConnect, clientIp } from "./limits.js";
import { startMembershipSync } from "./membership.js";
import { openSession, type Session } from "./session.js";
import { setPublisher, topic, type Sock } from "./socket.js";

const PORT = Number(process.env.WS_PORT) || 8080;

type Data = { url: string; sock?: BunSock; session?: Session | null };

class BunSock implements Sock {
  closed = false;
  constructor(private ws: ServerWebSocket<Data>) {}
  get open() {
    return !this.closed && this.ws.readyState === 1;
  }
  send(data: string) {
    this.ws.sendText(data);
  }
  close(code?: number, reason?: string) {
    this.ws.close(code, reason);
  }
  join(roomId: number) {
    this.ws.subscribe(topic(roomId));
  }
  leave(roomId: number) {
    if (this.open) this.ws.unsubscribe(topic(roomId));
  }
  publish(roomId: number, data: string) {
    // A socket that's closing can't publish; it's out of the topic by then,
    // so the server's own publish skips it just the same.
    if (this.open) this.ws.publishText(topic(roomId), data);
    else server.publish(topic(roomId), data);
  }
}

const server = Bun.serve({
  port: PORT,
  hostname: "0.0.0.0",
  fetch(req, server) {
    // Floods of new connections from one IP are refused before the upgrade.
    const ip = clientIp(server.requestIP(req)?.address, req.headers.get("x-forwarded-for"));
    if (!allowConnect(ip)) {
      return new Response("Too many connections", { status: 429, headers: { "Retry-After": "60" } });
    }
    const url = new URL(req.url);
    // The token is checked once open, as on Node: a refusal is a close the
    // client can see (1008 for too many connections), not a failed upgrade.
    if (server.upgrade(req, { data: { url: url.pathname + url.search } })) return;
    return new Response("WebSocket only", { status: 426 });
  },
  websocket: {
    data: {} as Data,
    // 1 MB per frame: a big pasted text or long stroke is far below this.
    maxPayloadLength: 1024 * 1024,
    // Pinged when quiet and dropped after 30s without a word (pongs count):
    // what heartbeat.ts does on Node.
    idleTimeout: 30,
    sendPings: true,
    publishToSelf: false,
    open(ws) {
      const sock = new BunSock(ws);
      ws.data.sock = sock;
      ws.data.session = openSession(sock, ws.data.url);
    },
    message(ws, message) {
      ws.data.session?.message(typeof message === "string" ? message : message.toString());
    },
    close(ws) {
      if (ws.data.sock) ws.data.sock.closed = true;
      ws.data.session?.closed();
    },
  },
});

setPublisher((roomId, data) => {
  server.publish(topic(roomId), data);
});
startMembershipSync();
console.log("ws server (bun) on port", PORT);
