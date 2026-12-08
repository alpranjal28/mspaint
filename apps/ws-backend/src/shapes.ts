import WebSocket from "ws";
import { prismaClient } from "@repo/db-config";
import { roomMap, type Client } from "./rooms.js";

// --- Shape writes: stored, then sent to the whole room (the sender too) ---

// Debounce timers and latest move messages per shape id
// moveDebounceTimers: stores a timer for each shape's move action
// latestMoveMessages: stores the latest move message for each shape
const moveDebounceTimers: Record<string, NodeJS.Timeout> = {};
const latestMoveMessages: Record<string, any> = {};

/** A `chat` message: a shape write (draw, move, erase, un-erase). */
export async function handleChat({ ws, connection, userId, dropped }: Client, parsedData: any) {
  const roomId = Number(parsedData.roomId);
  // Writes (draw/move/erase/un-erase) only into rooms this connection
  // was allowed to subscribe to, and only by editors.
  if (!connection.rooms.has(roomId)) return;
  if (connection.roles.get(roomId) !== "editor") return;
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

  // Moves only touch the DB through the debounce below.
  if (action !== "move" && !connection.writes.take()) {
    return dropped("writes");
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
    // After a reconnect the client re-sends writes it never saw confirmed.
    // If this one is already stored and live, just confirm it to the
    // sender instead of storing it twice. (An erased row doesn't count:
    // redo re-draws an undone shape with the same id.)
    const known = await prismaClient.chat.findFirst({
      where: { roomId, shapeId: String(shapeId), erased: false },
      select: { id: true },
    });
    if (known) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "broadcasted", message: messageContent, roomId, userId }));
      }
      return;
    }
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
    const restored = await prismaClient.chat.updateMany({
      where: { shapeId: shapeId, roomId: roomId },
      data: { erased: false },
    });
    if (restored.count === 0) {
      // Gone for good: purged a day after its erase. The client still
      // had it in its undo history and sent the whole shape along, so
      // store it afresh. (Comments on it were purged with it.)
      let shape: any;
      try {
        shape = JSON.parse(messageContent);
      } catch {}
      if (shape?.shape && typeof shape.shape === "object" && shape.id === shapeId) {
        await prismaClient.chat.create({
          data: {
            roomId,
            userId,
            shapeId: String(shapeId),
            erased: false,
            message: JSON.stringify({ ...shape, function: "draw" }),
          },
        });
      }
    }
    // The restored shape rides along, so clients needn't reload the
    // board to get it back.
    const row = await prismaClient.chat.findFirst({
      where: { roomId, shapeId: String(shapeId) },
      orderBy: { id: "desc" },
      select: { message: true },
    });
    // The sender's own text goes back as-is: it's how the sender knows
    // the write was stored (see the client's outbox).
    const out = JSON.stringify({
      type: "broadcasted",
      message: messageContent,
      stored: row?.message,
      roomId,
      userId,
    });
    roomMap.get(roomId)?.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) client.send(out);
    });
    return;
  }
  // Anything else (no shape id, unknown action) is dropped: storing it
  // would only bloat the room, and every load would carry it.
  return;
}
