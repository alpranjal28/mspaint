import { ID_MAX } from "./limits.js";
import {
  announcePresenter,
  presenceOf,
  presenterFor,
  presenters,
  relayToRoom,
  send,
  sendAudience,
  setFollows,
  type Client,
} from "./rooms.js";

// Messages relayed to the room as they come, never stored.

/** The message types handleRelayed() takes. */
export const RELAYED = new Set(["cursor", "cursor-leave", "presence-request", "viewport", "present", "image-ready", "laser", "watching", "follow"]);

export function handleRelayed({ ws, connection, userId }: Client, parsedData: any) {
  // --- Live cursors: relayed only, never stored ---
  if (parsedData.type === "cursor" || parsedData.type === "cursor-leave") {
    const roomId = Number(parsedData.roomId);
    // Only relay into rooms this connection actually subscribed to.
    if (!connection.rooms.has(roomId)) return;
    // The pointer left the canvas: only the cursor goes, not the presence.
    if (parsedData.type === "cursor-leave") {
      return relayToRoom(roomId, ws, { type: "cursor-leave", connId: connection.connId });
    }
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

  // --- Presence and views: relayed only, never stored ---
  // The canvas asks once it's listening (it mounts after "subscribed").
  if (parsedData.type === "presence-request") {
    const roomId = Number(parsedData.roomId);
    if (!connection.rooms.has(roomId)) return;
    send(ws, { type: "presence", roomId, users: presenceOf(roomId, ws) });
    // Joining mid-presentation: follow it from the frame on show.
    if (presenters.has(roomId)) send(ws, presenterFor(roomId, ws));
    return;
  }
  if (parsedData.type === "viewport") {
    const roomId = Number(parsedData.roomId);
    if (!connection.rooms.has(roomId)) return;
    const v = {
      x: Number(parsedData.x),
      y: Number(parsedData.y),
      scale: Number(parsedData.scale),
      width: Number(parsedData.width),
      height: Number(parsedData.height),
    };
    const ok =
      Number.isFinite(v.x) && Number.isFinite(v.y) &&
      v.scale > 0 && v.scale <= 100 &&
      v.width >= 1 && v.width <= 20000 && v.height >= 1 && v.height <= 20000;
    if (!ok) return;
    connection.viewports.set(roomId, v);
    relayToRoom(roomId, ws, { type: "viewport", connId: connection.connId, ...v });
    return;
  }

  // --- Presenting: anyone in the room, viewers too (it changes nothing) ---
  // `frameId` starts presenting, or moves to that frame; null stops. A new
  // presenter takes over from the last one.
  if (parsedData.type === "present") {
    const roomId = Number(parsedData.roomId);
    if (!connection.rooms.has(roomId)) return;
    const frameId = parsedData.frameId;
    let started = false;
    if (frameId === null) {
      if (presenters.get(roomId)?.ws !== ws) return;
      presenters.delete(roomId);
    } else {
      if (typeof frameId !== "string" || !frameId || frameId.length > ID_MAX) return;
      const current = presenters.get(roomId);
      if (current?.ws === ws) current.frameId = frameId;
      else {
        presenters.set(roomId, { ws, frameId, audience: new Map() });
        started = true;
      }
    }
    announcePresenter(roomId);
    // A new presentation starts with nobody's answer yet: they come as
    // everyone hears about it.
    if (started) sendAudience(roomId);
    return;
  }

  // --- Following a presentation, or stepped out: told to the presenter ---
  // Every other connection says so when a presentation starts (or reaches
  // it) and when that changes. Only the presenter hears it ("audience").
  if (parsedData.type === "watching") {
    const roomId = Number(parsedData.roomId);
    if (!connection.rooms.has(roomId) || typeof parsedData.on !== "boolean") return;
    const p = presenters.get(roomId);
    if (!p || p.ws === ws || p.audience.get(ws) === parsedData.on) return;
    p.audience.set(ws, parsedData.on);
    sendAudience(roomId);
    return;
  }

  // --- Following someone's view: told to them, so they know ---
  // `connId`: whose view we follow now; null stops. Only someone else in
  // the room; anything else counts as null.
  if (parsedData.type === "follow") {
    const roomId = Number(parsedData.roomId);
    if (!connection.rooms.has(roomId)) return;
    const leader = parsedData.connId;
    if (leader !== null && (typeof leader !== "string" || !leader || leader.length > ID_MAX)) return;
    setFollows(ws, roomId, leader);
    return;
  }

  // --- An image finished uploading: those showing its placeholder load it ---
  // Relayed only. Anyone in the room may send it: the worst a false one
  // does is make others ask the HTTP API, which checks access, again.
  if (parsedData.type === "image-ready") {
    const roomId = Number(parsedData.roomId);
    if (!connection.rooms.has(roomId)) return;
    const imageId = parsedData.imageId;
    if (typeof imageId !== "string" || !imageId || imageId.length > ID_MAX) return;
    relayToRoom(roomId, ws, { type: "image-ready", roomId, imageId });
    return;
  }

  // --- Laser pointer: relayed only, never stored ---
  // Clients batch points every ~30ms; anything faster or bigger is dropped.
  if (parsedData.type === "laser") {
    const roomId = Number(parsedData.roomId);
    if (!connection.rooms.has(roomId)) return;
    const now = Date.now();
    if (now - connection.lastLaserAt < 15) return;
    const raw = parsedData.points;
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 64) return;
    const points: { x: number; y: number; start?: true }[] = [];
    for (const p of raw) {
      const x = Number(p?.x);
      const y = Number(p?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      points.push(p.start === true ? { x, y, start: true } : { x, y });
    }
    connection.lastLaserAt = now;
    relayToRoom(roomId, ws, {
      type: "laser",
      connId: connection.connId,
      userId,
      points,
    });
    return;
  }
}
