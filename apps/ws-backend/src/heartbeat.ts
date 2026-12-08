import type WebSocket from "ws";
import type { WebSocketServer } from "ws";

// Sockets that have answered a protocol ping since the last sweep. A client
// that vanished (wifi gone, laptop shut) never closes its socket; without
// this it would hold a seat in the room, and a ghost in everyone's presence
// list, until TCP gives up minutes later. Browsers answer pings on their own.
const HEARTBEAT_MS = 15_000;
export const alive = new WeakSet<WebSocket>();

export function startHeartbeat(wss: WebSocketServer) {
  setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate(); // runs the usual "close" cleanup
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, HEARTBEAT_MS);
}
