console.log("hello from ws backend");

import WebSocket, { WebSocketServer } from "ws";
import { verifiedUser } from "@repo/backend-common/config";
import { prismaClient } from "@repo/db-config";
import { IncomingMessage } from "http";
import { randomUUID } from "crypto";

const wss = new WebSocketServer({ port: 8080, host: "0.0.0.0" });

// Efficient room/user management
const roomMap = new Map<number, Set<WebSocket>>();
const userMap = new Map<
  WebSocket,
  {
    userId: string;
    rooms: Set<number>;
    // Per-connection id, so one user in two tabs shows two cursors.
    connId: string;
    username: string;
  }
>();

// Send to everyone in a room except the sender. Nothing here is persisted.
function relayToRoom(roomId: number, sender: WebSocket, payload: object) {
  const data = JSON.stringify(payload);
  roomMap.get(roomId)?.forEach((client) => {
    if (client !== sender && client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  });
}

// Same rule as the HTTP API's GET /room/:roomId: owner or joined participant.
async function canAccessRoom(userId: string, roomId: number) {
  const room = await prismaClient.room.findFirst({
    where: {
      id: roomId,
      OR: [{ adminId: userId }, { participants: { some: { userId } } }],
    },
    select: { id: true },
  });
  return room !== null;
}

function announceLeave(ws: WebSocket, roomId: number) {
  const user = userMap.get(ws);
  if (user) relayToRoom(roomId, ws, { type: "cursor-leave", connId: user.connId });
}

// Debounce timers and latest move messages per shape id
// moveDebounceTimers: stores a timer for each shape's move action
// latestMoveMessages: stores the latest move message for each shape
const moveDebounceTimers: Record<string, NodeJS.Timeout> = {};
const latestMoveMessages: Record<string, any> = {};

wss.on("connection", (ws: WebSocket, request: IncomingMessage) => {
  console.log("new connection from", request.socket.remoteAddress);
  const url = request.url;
  if (!url) {
    console.log("Connection closed: no URL provided");
    ws.close();
    return;
  }
  const token = new URLSearchParams(url.split("?")[1]).get("token");
  if (!token) {
    console.log("Connection closed: no token provided");
    ws.close();
    return;
  }
  const userId = verifiedUser(token);

  if (!userId || !token) {
    console.log("Connection closed: invalid user or token");
    ws.close();
    return;
  }

  console.log("User", userId, "connected");
  const connection = {
    userId,
    rooms: new Set<number>(),
    connId: randomUUID(),
    username: "Someone",
  };
  userMap.set(ws, connection);
  // Name for the cursor label; cursors work (as "Someone") until it resolves.
  prismaClient.user
    .findUnique({ where: { id: userId }, select: { username: true } })
    .then((u) => {
      if (u) connection.username = u.username;
    })
    .catch((e) => console.log("username lookup failed", e));

  const handleMessage = async (message: WebSocket.RawData) => {
    let parsedData: any;
    try {
      parsedData = JSON.parse(message.toString());
    } catch {
      return; // not JSON: ignore
    }
    if (!parsedData || typeof parsedData !== "object") return;

    // --- Room subscription management ---
    if (parsedData.type === "subscribe") {
      const roomId = Number(parsedData.roomId);
      // Joining a live session needs the same access as reading the room.
      if (!Number.isInteger(roomId) || !(await canAccessRoom(userId, roomId))) {
        ws.send(
          JSON.stringify({
            type: "subscribe-error",
            roomId: parsedData.roomId,
            message: "You don't have access to this room",
          })
        );
        console.log("User", userId, "denied subscribe to room", roomId);
        return;
      }
      if (!roomMap.has(roomId)) roomMap.set(roomId, new Set());
      // Avoid duplicate subscriptions
      if (!connection.rooms.has(roomId)) {
        roomMap.get(roomId)!.add(ws);
        connection.rooms.add(roomId);
      }
      ws.send(JSON.stringify({ type: "subscribed", roomId }));
      console.log("User", userId, "subscribed to room", roomId);
      return;
    }
    if (parsedData.type === "unsubscribe") {
      const roomId = Number(parsedData.roomId);
      if (!connection.rooms.has(roomId)) return;
      announceLeave(ws, roomId);
      roomMap.get(roomId)?.delete(ws);
      connection.rooms.delete(roomId);
      console.log("User", userId, "unsubscribed from room", roomId);
      return;
    }

    // --- Live cursors: relayed only, never stored ---
    if (parsedData.type === "cursor" || parsedData.type === "cursor-leave") {
      const roomId = Number(parsedData.roomId);
      // Only relay into rooms this connection actually subscribed to.
      if (!connection.rooms.has(roomId)) return;
      if (parsedData.type === "cursor-leave") return announceLeave(ws, roomId);
      const x = Number(parsedData.x);
      const y = Number(parsedData.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      relayToRoom(roomId, ws, {
        type: "cursor",
        connId: connection.connId,
        userId,
        username: connection.username,
        x,
        y,
      });
      return;
    }

    // --- Drawing/chat message handling ---
    if (parsedData.type === "chat") {
      const roomId = Number(parsedData.roomId);
      // Writes (draw/move/erase/un-erase) only into rooms this connection
      // was allowed to subscribe to.
      if (!connection.rooms.has(roomId)) return;
      const messageContent = parsedData.message;
      if (typeof messageContent !== "string") return;
      let shapeId, action;
      try {
        const msgObj =
          typeof messageContent === "string"
            ? JSON.parse(messageContent)
            : messageContent;
        shapeId = msgObj.id || parsedData.shapeId;
        action = msgObj.function || parsedData.action;
      } catch {
        shapeId = parsedData.shapeId;
        action = parsedData.action;
      }

      // --- Shape actions ---
      if (action === "move" && shapeId) {
        // move action with debounce for database update,
        // broadcast works without debounce
        latestMoveMessages[shapeId] = messageContent;
        if (moveDebounceTimers[shapeId])
          clearTimeout(moveDebounceTimers[shapeId]);
        moveDebounceTimers[shapeId] = setTimeout(async () => {
          await prismaClient.chat.updateMany({
            where: { shapeId: shapeId, roomId: roomId },
            data: {
              message: latestMoveMessages[shapeId],
              updatedAt: new Date(),
              erased: false,
            },
          });
          delete moveDebounceTimers[shapeId];
          delete latestMoveMessages[shapeId];
          console.log("Moved shape", shapeId, "in room", roomId);
        }, 80);
        // Broadcast move to all room members
        roomMap.get(roomId)?.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(
              JSON.stringify({
                type: "broadcasted",
                message: latestMoveMessages[shapeId],
                roomId,
                userId,
              })
            );
          }
        });
        return;
      }
      if (action === "draw" && shapeId) {
        await prismaClient.chat.create({
          data: {
            roomId: roomId,
            userId: userId,
            message: messageContent,
            shapeId: shapeId,
            erased: false,
          },
        });
        // Broadcast draw to all room members
        roomMap.get(roomId)?.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(
              JSON.stringify({
                type: "broadcasted",
                message: messageContent,
                roomId,
                userId,
              })
            );
          }
        });
        return;
      }
      if (action === "erase" && shapeId) {
        await prismaClient.chat.updateMany({
          where: { shapeId: shapeId, roomId: roomId },
          data: { erased: true },
        });
        // Broadcast erase to all room members
        roomMap.get(roomId)?.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(
              JSON.stringify({
                type: "broadcasted",
                message: messageContent,
                roomId,
                userId,
              })
            );
          }
        });
        return;
      }
      if (action === "un-erase" && shapeId) {
        await prismaClient.chat.updateMany({
          where: { shapeId: shapeId, roomId: roomId },
          data: { erased: false },
        });
        // Broadcast un-erase to all participants in the room
        roomMap.get(roomId)?.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(
              JSON.stringify({
                type: "broadcasted",
                message: JSON.stringify({
                  function: "un-erase",
                  id: shapeId,
                  timestamp: Date.now(),
                }),
                roomId,
                userId,
              })
            );
          }
        });
        return;
      }
      // --- Regular chat message (no shapeId/action) ---
      await prismaClient.chat.create({
        data: {
          roomId: roomId,
          userId: userId,
          message: messageContent,
        },
      });
      // Broadcast chat to all room members
      roomMap.get(roomId)?.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(
            JSON.stringify({
              type: "broadcasted",
              message: messageContent,
              roomId,
              userId,
            })
          );
        }
      });
    }
  };

  ws.on("message", async (message) => {
    // One bad frame or failed DB write must never take the server down for
    // everyone (an async throw here is an unhandled rejection = process exit).
    try {
      await handleMessage(message);
    } catch (error) {
      console.error("ws message error from user", userId, error);
    }
  });

  ws.on("close", () => {
    // Remove user from all rooms
    const user = userMap.get(ws);
    if (user) {
      user.rooms.forEach((roomId) => {
        announceLeave(ws, roomId);
        roomMap.get(roomId)?.delete(ws);
      });
      userMap.delete(ws);
    }
    console.log("User", userId, "disconnected and cleaned up.");
  });
});

wss.on("error", (error) => {
  console.log(error);
});
