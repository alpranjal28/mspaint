import { verifiedUser } from "@repo/backend-common/config";
import { prismaClient, roomAccess, type Role } from "@repo/db-config";
import { randomUUID } from "crypto";
import { handleComment } from "./comments.js";
import { MAX_CONNECTIONS_PER_USER, newMessageBucket, newWriteBucket } from "./limits.js";
import { handleRelayed, RELAYED } from "./relay.js";
import {
  admit,
  announceJoin,
  announceLeave,
  removeFromRoom,
  send,
  userMap,
  waitingMap,
  type Connection,
  type Viewport,
} from "./rooms.js";
import { handleChat } from "./shapes.js";
import type { Sock } from "./socket.js";

// One connection's life, whichever server runs it: who it is, what it may
// do, each message, and the cleanup when it goes.

export type Session = {
  /** One text frame from the client. */
  message: (text: string) => Promise<void>;
  /** The socket closed (or was dropped): out of every room. */
  closed: () => void;
};

/**
 * A new socket, with the URL it opened (`?token=`). Refuses (closes it, and
 * returns null) without a valid token, or past the per-user limit.
 */
export function openSession(ws: Sock, url: string | undefined): Session | null {
  const token = url ? new URLSearchParams(url.split("?")[1]).get("token") : null;
  if (!token) {
    console.log("Connection closed: no token provided");
    ws.close();
    return null;
  }
  const userId = verifiedUser(token);
  if (!userId) {
    console.log("Connection closed: invalid user or token");
    ws.close();
    return null;
  }

  let open = 0;
  userMap.forEach((c) => {
    if (c.userId === userId) open++;
  });
  if (open >= MAX_CONNECTIONS_PER_USER) {
    console.log("Connection closed: too many connections for", userId);
    ws.close(1008, "Too many connections");
    return null;
  }

  console.log("User", userId, "connected");
  const connection: Connection = {
    userId,
    rooms: new Set<number>(),
    connId: randomUUID(),
    username: "Someone",
    viewports: new Map<number, Viewport>(),
    follows: new Map<number, string>(),
    roles: new Map<number, Role>(),
    lastLaserAt: 0,
    messages: newMessageBucket(),
    writes: newWriteBucket(),
    warned: false,
  };
  const dropped = (what: string) => {
    if (!connection.warned) console.log("rate limit:", what, "from", userId);
    connection.warned = true;
  };
  userMap.set(ws, connection);
  // Name for the cursor label; cursors work (as "Someone") until it resolves.
  prismaClient.user
    .findUnique({ where: { id: userId }, select: { username: true } })
    .then((u) => {
      if (!u) return;
      connection.username = u.username;
      // Anyone who saw "Someone" join gets the real name.
      connection.rooms.forEach((roomId) => announceJoin(ws, roomId));
    })
    .catch((e) => console.log("username lookup failed", e));

  const handleMessage = async (text: string) => {
    if (!connection.messages.take()) return dropped("messages");
    let parsedData: any;
    try {
      parsedData = JSON.parse(text);
    } catch {
      return; // not JSON: ignore
    }
    if (!parsedData || typeof parsedData !== "object") return;

    // Client heartbeat: a socket on bad wifi can go quiet without closing,
    // and the browser can't see ws-level pings, so the client asks.
    if (parsedData.type === "ping") {
      if (ws.open) ws.send(JSON.stringify({ type: "pong" }));
      return;
    }

    // --- Room subscription management ---
    if (parsedData.type === "subscribe") {
      const roomId = Number(parsedData.roomId);
      // Joining a live session needs the same access as reading the room.
      const access = Number.isInteger(roomId) ? await roomAccess(roomId, userId) : null;
      if (access?.status === "pending") {
        // Hold the connection; syncMemberships admits it once approved.
        if (!waitingMap.has(roomId)) waitingMap.set(roomId, new Set());
        waitingMap.get(roomId)!.add(ws);
        send(ws, { type: "subscribe-pending", roomId });
        return;
      }
      if (access?.status !== "approved") {
        send(ws, {
          type: "subscribe-error",
          roomId: parsedData.roomId,
          message: "You don't have access to this room",
        });
        console.log("User", userId, "denied subscribe to room", roomId);
        return;
      }
      admit(ws, roomId, access.role);
      console.log("User", userId, "subscribed to room", roomId, "as", access.role);
      return;
    }
    if (parsedData.type === "unsubscribe") {
      const roomId = Number(parsedData.roomId);
      waitingMap.get(roomId)?.delete(ws);
      if (!connection.rooms.has(roomId)) return;
      announceLeave(ws, roomId);
      removeFromRoom(ws, roomId);
      connection.rooms.delete(roomId);
      connection.roles.delete(roomId);
      console.log("User", userId, "unsubscribed from room", roomId);
      return;
    }

    const client = { ws, connection, userId, dropped };
    if (RELAYED.has(parsedData.type)) return handleRelayed(client, parsedData);
    if (parsedData.type === "comment") return handleComment(client, parsedData);
    if (parsedData.type === "chat") return handleChat(client, parsedData);
  };

  return {
    message: async (text) => {
      // One bad frame or failed DB write must never take the server down
      // for everyone (an async throw here is an unhandled rejection).
      try {
        await handleMessage(text);
      } catch (error) {
        console.error("ws message error from user", userId, error);
      }
    },
    closed: () => {
      const user = userMap.get(ws);
      if (user) {
        user.rooms.forEach((roomId) => {
          announceLeave(ws, roomId);
          removeFromRoom(ws, roomId);
        });
        waitingMap.forEach((set) => set.delete(ws));
        userMap.delete(ws);
      }
      console.log("User", userId, "disconnected and cleaned up.");
    },
  };
}
