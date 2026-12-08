// The live server on Node, with the `ws` library. (`bun.ts` is the same
// server on Bun's own WebSocket support; the room logic is shared.)
import WebSocket, { WebSocketServer } from "ws";
import { IncomingMessage } from "http";
import { alive, startHeartbeat } from "./heartbeat.js";
import { allowConnect, clientIp } from "./limits.js";
import { startMembershipSync } from "./membership.js";
import { sendEach } from "./rooms.js";
import { openSession } from "./session.js";
import type { Sock } from "./socket.js";

const PORT = Number(process.env.WS_PORT) || 8080;

/** A `ws` socket as the room logic sees it. Room broadcasts are a loop. */
class NodeSock implements Sock {
  constructor(private ws: WebSocket) {}
  get open() {
    return this.ws.readyState === WebSocket.OPEN;
  }
  send(data: string) {
    this.ws.send(data);
  }
  close(code?: number, reason?: string) {
    this.ws.close(code, reason);
  }
  join() {}
  leave() {}
  publish(roomId: number, data: string) {
    sendEach(roomId, data, this);
  }
}

// 1 MB per frame: a big pasted text or long stroke is far below this.
const wss = new WebSocketServer({
  port: PORT,
  host: "0.0.0.0",
  maxPayload: 1024 * 1024,
  // Floods of new connections from one IP are refused before the upgrade.
  verifyClient: ({ req }, done) => {
    const xff = req.headers["x-forwarded-for"];
    const ip = clientIp(req.socket.remoteAddress, Array.isArray(xff) ? xff.join(",") : xff);
    if (allowConnect(ip)) done(true);
    else done(false, 429, "Too many connections");
  },
});
console.log("ws server (node) on port", PORT);

startMembershipSync();
startHeartbeat(wss);

wss.on("connection", (ws: WebSocket, request: IncomingMessage) => {
  console.log("new connection from", request.socket.remoteAddress);
  // A bad frame (oversized, malformed) errors the socket; ws then closes it.
  // Without a listener the error is unhandled and crashes the server.
  ws.on("error", (error) => console.log("ws socket error:", error.message));
  alive.add(ws);
  ws.on("pong", () => alive.add(ws));

  const session = openSession(new NodeSock(ws), request.url);
  if (!session) return;
  ws.on("message", (message) => session.message(message.toString()));
  ws.on("close", session.closed);
});

wss.on("error", (error) => {
  console.log(error);
});
