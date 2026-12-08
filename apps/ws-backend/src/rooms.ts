import { publishToRoom, type Sock } from "./socket.js";
import type { Role } from "@repo/db-config";
import type { Bucket } from "./limits.js";

// Who is connected, and to which rooms: in memory, per process.

/** One open socket: a user in one tab. */
export type Connection = {
  userId: string;
  rooms: Set<number>;
  // Per-connection id, so one user in two tabs shows two cursors.
  connId: string;
  username: string;
  /** The last view this connection reported, per room (for following). */
  viewports: Map<number, Viewport>;
  /** Per room: whose view this connection follows (their connId), if anyone's. */
  follows: Map<number, string>;
  /** Per room: may this connection draw? Viewers' writes are dropped. */
  roles: Map<number, Role>;
  lastLaserAt: number;
  /** Rate limits: every message, and messages that write a row. */
  messages: Bucket;
  writes: Bucket;
  /** Whether a dropped message was logged already (once per connection). */
  warned: boolean;
};

/** A message's sender, as the handlers see it. */
export type Client = {
  ws: Sock;
  connection: Connection;
  userId: string;
  /** Logs (once) that a message was dropped by a rate limit. */
  dropped: (what: string) => void;
};

// Efficient room/user management
export const roomMap = new Map<number, Set<Sock>>();
export const userMap = new Map<Sock, Connection>();

/** What part of the canvas a client is looking at. Relayed, never stored. */
export type Viewport = { x: number; y: number; scale: number; width: number; height: number };

/** Who is in a room, for the presence list: everyone but `except`. */
export function presenceOf(roomId: number, except?: Sock) {
  return [...(roomMap.get(roomId) ?? [])]
    .filter((ws) => ws !== except)
    .map((ws) => userMap.get(ws))
    .filter((u): u is NonNullable<typeof u> => !!u)
    .map((u) => ({
      connId: u.connId,
      userId: u.userId,
      username: u.username,
      viewport: u.viewports.get(roomId) ?? null,
    }));
}

export function announceJoin(ws: Sock, roomId: number) {
  const u = userMap.get(ws);
  if (!u) return;
  relayToRoom(roomId, ws, { type: "presence-join", connId: u.connId, userId: u.userId, username: u.username });
}

// --- Presenting: one presenter per room, followed by everyone else ---
// Who is presenting, and which frame is on show. Held in memory only: it
// ends when the presenter stops, leaves or drops.
// `audience`: whether each other connection is following along (true) or has
// stepped out (false), as each last said ("watching"). Kept for the
// presentation, so moving to another frame keeps it.
export const presenters = new Map<number, { ws: Sock; frameId: string; audience: Map<Sock, boolean> }>();

/** The room's presenter, as `ws` should hear it (`self`: it's them). */
export function presenterFor(roomId: number, ws: Sock) {
  const p = presenters.get(roomId);
  const u = p && userMap.get(p.ws);
  return {
    type: "presenter",
    roomId,
    presenter: p && u ? { connId: u.connId, userId: u.userId, username: u.username, frameId: p.frameId, self: p.ws === ws } : null,
  };
}

/**
 * Tells the presenter who's following along and who has stepped out (only
 * those who've said: someone who just joined answers at once).
 */
export function sendAudience(roomId: number) {
  const p = presenters.get(roomId);
  if (!p) return;
  const following: { connId: string; username: string }[] = [];
  const away: { connId: string; username: string }[] = [];
  for (const [ws, on] of p.audience) {
    const u = userMap.get(ws);
    if (!u || !u.rooms.has(roomId)) continue;
    (on ? following : away).push({ connId: u.connId, username: u.username });
  }
  const byName = (a: { username: string }, b: { username: string }) => a.username.localeCompare(b.username);
  send(p.ws, { type: "audience", roomId, following: following.sort(byName), away: away.sort(byName) });
}

// --- Following someone's view: told to them ("followers") ---

/** The connection in the room with this connId, if it's there. */
function inRoom(roomId: number, connId: string) {
  for (const ws of roomMap.get(roomId) ?? []) {
    if (userMap.get(ws)?.connId === connId) return ws;
  }
  return undefined;
}

/** Tells `leader` (a connId) who in the room follows their view, by name. */
export function sendFollowers(roomId: number, leader: string) {
  const ws = inRoom(roomId, leader);
  if (!ws) return;
  const users: { connId: string; username: string }[] = [];
  for (const other of roomMap.get(roomId) ?? []) {
    const u = userMap.get(other);
    if (u && other !== ws && u.follows.get(roomId) === leader) users.push({ connId: u.connId, username: u.username });
  }
  users.sort((a, b) => a.username.localeCompare(b.username));
  send(ws, { type: "followers", roomId, users });
}

/** `ws` now follows `leader` in the room (null: nobody). Tells those it changes for. */
export function setFollows(ws: Sock, roomId: number, leader: string | null) {
  const u = userMap.get(ws);
  if (!u) return;
  const before = u.follows.get(roomId) ?? null;
  // Only someone else who's in the room; anyone else counts as nobody.
  if (leader !== null && (leader === u.connId || !inRoom(roomId, leader))) leader = null;
  if (before === leader) return;
  if (leader === null) u.follows.delete(roomId);
  else u.follows.set(roomId, leader);
  if (before) sendFollowers(roomId, before);
  if (leader) sendFollowers(roomId, leader);
}

/** Tells everyone in the room who's presenting now. */
export function announcePresenter(roomId: number) {
  roomMap.get(roomId)?.forEach((client) => send(client, presenterFor(roomId, client)));
}

// Send to everyone in a room except the sender. Nothing here is persisted.
export function relayToRoom(roomId: number, sender: Sock, payload: object) {
  sender.publish(roomId, JSON.stringify(payload));
}

/** Sends `data` to each open socket in the room but `except`: the plain loop. */
export function sendEach(roomId: number, data: string, except?: Sock) {
  roomMap.get(roomId)?.forEach((client) => {
    if (client !== except && client.open) client.send(data);
  });
}

export function send(ws: Sock, payload: object) {
  if (ws.open) ws.send(JSON.stringify(payload));
}

// Connections sitting on the "waiting for the owner" screen, per room.
export const waitingMap = new Map<number, Set<Sock>>();

export function admit(ws: Sock, roomId: number, role: Role) {
  const user = userMap.get(ws);
  if (!user) return;
  if (!roomMap.has(roomId)) roomMap.set(roomId, new Set());
  roomMap.get(roomId)!.add(ws);
  ws.join(roomId);
  user.rooms.add(roomId);
  user.roles.set(roomId, role);
  send(ws, { type: "subscribed", roomId, role });
  announceJoin(ws, roomId);
  lastRequestsSent.delete(roomId); // owner may have just arrived: resend requests
}

/**
 * The join-request list last sent to each room's owner, so it's only sent
 * when it changes (see syncMemberships).
 */
export const lastRequestsSent = new Map<number, string>();

/** To everyone in the room, the sender included (that's their confirmation). */
export function toRoom(roomId: number, payload: object) {
  toRoomRaw(roomId, JSON.stringify(payload));
}

/** `toRoom` for text already serialized: one string for everyone. */
export function toRoomRaw(roomId: number, data: string) {
  publishToRoom(roomId, data, () => sendEach(roomId, data));
}

/** Out of the room's list and its broadcasts (after announceLeave). */
export function removeFromRoom(ws: Sock, roomId: number) {
  roomMap.get(roomId)?.delete(ws);
  ws.leave(roomId);
}

/** This connection left the room: its cursor and presence go. */
export function announceLeave(ws: Sock, roomId: number) {
  const user = userMap.get(ws);
  if (!user) return;
  relayToRoom(roomId, ws, { type: "cursor-leave", connId: user.connId });
  relayToRoom(roomId, ws, { type: "presence-leave", connId: user.connId });
  user.viewports.delete(roomId);
  // Whoever it followed has one fewer; those following it stop (their
  // clients do too, on presence-leave).
  setFollows(ws, roomId, null);
  roomMap.get(roomId)?.forEach((other) => {
    const o = userMap.get(other);
    if (o?.follows.get(roomId) === user.connId) o.follows.delete(roomId);
  });
  // Gone while presenting: the presentation ends for everyone.
  const p = presenters.get(roomId);
  if (p?.ws === ws) {
    presenters.delete(roomId);
    announcePresenter(roomId);
  } else if (p?.audience.delete(ws)) {
    // One fewer in the audience.
    sendAudience(roomId);
  }
}
