console.log("hello from ws backend");

import WebSocket, { WebSocketServer } from "ws";
import { verifiedUser } from "@repo/backend-common/config";
import { membersOf, prismaClient, roleOf, roomAccess, type Role } from "@repo/db-config";
import { IncomingMessage } from "http";
import { randomUUID } from "crypto";

// 1 MB per frame: a big pasted text or long stroke is far below this.
const wss = new WebSocketServer({
  port: 8080,
  host: "0.0.0.0",
  maxPayload: 1024 * 1024,
});

// Open sockets per user (tabs, devices). Past this, new ones are refused.
const MAX_CONNECTIONS_PER_USER = 20;

// Token bucket: `capacity` messages in a burst, refilled at `perSecond`.
// Over the limit, messages are dropped rather than queued.
class Bucket {
  private tokens: number;
  private last = Date.now();
  constructor(
    private capacity: number,
    private perSecond: number
  ) {
    this.tokens = capacity;
  }
  take() {
    const now = Date.now();
    this.tokens = Math.min(
      this.capacity,
      this.tokens + ((now - this.last) / 1000) * this.perSecond
    );
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
// Every message. Dragging a big selection sends one move per shape per
// frame, so this is generous: it only stops floods.
const newMessageBucket = () => new Bucket(5000, 2000);
// Messages that write a row (draw, erase, style, ...). A paste or undo of
// many shapes fits in the burst; a sustained stream doesn't.
const newWriteBucket = () => new Bucket(1000, 50);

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
    /** The last view this connection reported, per room (for following). */
    viewports: Map<number, Viewport>;
    /** Per room: may this connection draw? Viewers' writes are dropped. */
    roles: Map<number, Role>;
  }
>();

/** What part of the canvas a client is looking at. Relayed, never stored. */
type Viewport = { x: number; y: number; scale: number; width: number; height: number };

/** Who is in a room, for the presence list: everyone but `except`. */
function presenceOf(roomId: number, except?: WebSocket) {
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

function announceJoin(ws: WebSocket, roomId: number) {
  const u = userMap.get(ws);
  if (!u) return;
  relayToRoom(roomId, ws, { type: "presence-join", connId: u.connId, userId: u.userId, username: u.username });
}

// --- Presenting: one presenter per room, followed by everyone else ---
// Who is presenting, and which frame is on show. Held in memory only: it
// ends when the presenter stops, leaves or drops.
const presenters = new Map<number, { ws: WebSocket; frameId: string }>();

/** The room's presenter, as `ws` should hear it (`self`: it's them). */
function presenterFor(roomId: number, ws: WebSocket) {
  const p = presenters.get(roomId);
  const u = p && userMap.get(p.ws);
  return {
    type: "presenter",
    roomId,
    presenter: p && u ? { connId: u.connId, userId: u.userId, username: u.username, frameId: p.frameId, self: p.ws === ws } : null,
  };
}

/** Tells everyone in the room who's presenting now. */
function announcePresenter(roomId: number) {
  roomMap.get(roomId)?.forEach((client) => send(client, presenterFor(roomId, client)));
}

// Send to everyone in a room except the sender. Nothing here is persisted.
function relayToRoom(roomId: number, sender: WebSocket, payload: object) {
  const data = JSON.stringify(payload);
  roomMap.get(roomId)?.forEach((client) => {
    if (client !== sender && client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  });
}

function send(ws: WebSocket, payload: object) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

// Connections sitting on the "waiting for the owner" screen, per room.
const waitingMap = new Map<number, Set<WebSocket>>();

function admit(ws: WebSocket, roomId: number, role: Role) {
  const user = userMap.get(ws);
  if (!user) return;
  if (!roomMap.has(roomId)) roomMap.set(roomId, new Set());
  roomMap.get(roomId)!.add(ws);
  user.rooms.add(roomId);
  user.roles.set(roomId, role);
  send(ws, { type: "subscribed", roomId, role });
  announceJoin(ws, roomId);
  lastRequestsSent.delete(roomId); // owner may have just arrived: resend requests
}

// --- Membership sync ---
// The HTTP API records approvals, denials and removals in the database. Every
// couple of seconds this applies them to live connections: admit approved
// requesters, drop removed members, and push pending requests to the owner.
// (Polling the shared DB keeps the two servers decoupled; no extra infra.)
const MEMBERSHIP_SYNC_MS = 2_000;
const lastRequestsSent = new Map<number, string>();

async function syncMemberships() {
  const roomIds = [...new Set([...roomMap.keys(), ...waitingMap.keys()])].filter(
    (id) => (roomMap.get(id)?.size ?? 0) + (waitingMap.get(id)?.size ?? 0) > 0
  );
  if (!roomIds.length) return;

  const rooms = await prismaClient.room.findMany({
    where: { id: { in: roomIds } },
    select: {
      id: true,
      adminId: true,
      participants: {
        where: { status: { in: ["approved", "pending"] } },
        select: {
          userId: true,
          status: true,
          role: true,
          joinedAt: true,
          user: { select: { username: true } },
        },
        orderBy: { joinedAt: "asc" },
      },
    },
  });
  const byId = new Map(rooms.map((r) => [r.id, r]));

  for (const roomId of roomIds) {
    const room = byId.get(roomId); // undefined = room was deleted
    const approved = room ? membersOf(room) : new Set<string>();
    const pending = room ? room.participants.filter((p) => p.status === "pending") : [];
    const roleFor = (userId: string): Role =>
      room?.adminId === userId
        ? "editor"
        : roleOf(room?.participants.find((p) => p.userId === userId)?.role);

    // Removed members (or a deleted room): cut the live connection.
    for (const ws of [...(roomMap.get(roomId) ?? [])]) {
      const user = userMap.get(ws);
      if (!user || approved.has(user.userId)) continue;
      announceLeave(ws, roomId);
      roomMap.get(roomId)?.delete(ws);
      user.rooms.delete(roomId);
      send(ws, { type: "access-revoked", roomId });
      ws.close(4003, "access revoked");
    }

    // Role changes reach open canvases: they switch to view-only or back.
    for (const ws of roomMap.get(roomId) ?? []) {
      const user = userMap.get(ws);
      if (!user) continue;
      const role = roleFor(user.userId);
      if (user.roles.get(roomId) !== role) {
        user.roles.set(roomId, role);
        send(ws, { type: "role", roomId, role });
      }
    }

    // Waiting requesters: let them in once approved, turn them away if denied.
    for (const ws of [...(waitingMap.get(roomId) ?? [])]) {
      const user = userMap.get(ws);
      if (!user) continue;
      if (approved.has(user.userId)) {
        waitingMap.get(roomId)?.delete(ws);
        admit(ws, roomId, roleFor(user.userId));
      } else if (!pending.some((p) => p.userId === user.userId)) {
        waitingMap.get(roomId)?.delete(ws);
        send(ws, { type: "subscribe-error", roomId, message: "The owner declined your request" });
      }
    }

    // Live join requests for the owner (only sent when the list changes).
    if (room) {
      const requests = pending.map((p) => ({
        userId: p.userId,
        username: p.user.username,
        role: roleOf(p.role),
        requestedAt: p.joinedAt.toISOString(),
      }));
      const signature = JSON.stringify(requests);
      if (lastRequestsSent.get(roomId) !== signature) {
        lastRequestsSent.set(roomId, signature);
        roomMap.get(roomId)?.forEach((ws) => {
          if (userMap.get(ws)?.userId === room.adminId) {
            send(ws, { type: "join-requests", roomId, requests });
          }
        });
      }
    }
  }
}

setInterval(() => {
  syncMemberships().catch((e) => console.error("membership sync failed", e));
}, MEMBERSHIP_SYNC_MS);

// Sockets that have answered a protocol ping since the last sweep. A client
// that vanished (wifi gone, laptop shut) never closes its socket; without
// this it would hold a seat in the room, and a ghost in everyone's presence
// list, until TCP gives up minutes later. Browsers answer pings on their own.
const HEARTBEAT_MS = 15_000;
const alive = new WeakSet<WebSocket>();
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

// --- Comments ---
// Pinned to shapes, stored in their own table. Anyone in the room may add,
// reply, resolve and reopen (viewers too: commenting doesn't change the
// drawing). Deleting is for the comment's author or the room's owner.
const COMMENT_MAX = 2_000;
const ID_MAX = 100;

const commentSelect = {
  id: true,
  shapeId: true,
  parentId: true,
  body: true,
  resolved: true,
  resolvedAt: true,
  resolvedById: true,
  createdAt: true,
  userId: true,
  user: { select: { username: true } },
  mentions: { select: { userId: true, user: { select: { username: true } } } },
} as const;
type CommentRow = {
  id: string;
  shapeId: string;
  parentId: string | null;
  body: string;
  resolved: boolean;
  resolvedAt: Date | null;
  resolvedById: string | null;
  createdAt: Date;
  userId: string;
  user: { username: string };
  mentions: { userId: string; user: { username: string } }[];
};
/** At most this many people @mentioned in one comment. */
const MENTIONS_MAX = 20;

/** What clients see of a comment (the HTTP API sends the same shape). */
async function commentOut(c: CommentRow) {
  const resolver = c.resolvedById
    ? await prismaClient.user.findUnique({ where: { id: c.resolvedById }, select: { username: true } })
    : null;
  return {
    id: c.id,
    shapeId: c.shapeId,
    parentId: c.parentId,
    body: c.body,
    author: { id: c.userId, username: c.user.username },
    createdAt: c.createdAt.toISOString(),
    resolved: c.resolved,
    resolvedBy: resolver?.username ?? null,
    resolvedAt: c.resolvedAt?.toISOString() ?? null,
    mentions: c.mentions.map((m) => ({ id: m.userId, username: m.user.username })),
  };
}

/** To everyone in the room, the sender included (that's their confirmation). */
function toRoom(roomId: number, payload: object) {
  const data = JSON.stringify(payload);
  roomMap.get(roomId)?.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) client.send(data);
  });
}

/** This connection left the room: its cursor and presence go. */
function announceLeave(ws: WebSocket, roomId: number) {
  const user = userMap.get(ws);
  if (!user) return;
  relayToRoom(roomId, ws, { type: "cursor-leave", connId: user.connId });
  relayToRoom(roomId, ws, { type: "presence-leave", connId: user.connId });
  user.viewports.delete(roomId);
  // Gone while presenting: the presentation ends for everyone.
  if (presenters.get(roomId)?.ws === ws) {
    presenters.delete(roomId);
    announcePresenter(roomId);
  }
}

// Debounce timers and latest move messages per shape id
// moveDebounceTimers: stores a timer for each shape's move action
// latestMoveMessages: stores the latest move message for each shape
const moveDebounceTimers: Record<string, NodeJS.Timeout> = {};
const latestMoveMessages: Record<string, any> = {};

wss.on("connection", (ws: WebSocket, request: IncomingMessage) => {
  console.log("new connection from", request.socket.remoteAddress);
  // A bad frame (oversized, malformed) errors the socket; ws then closes it.
  // Without a listener the error is unhandled and crashes the server.
  ws.on("error", (error) => console.log("ws socket error:", error.message));
  alive.add(ws);
  ws.on("pong", () => alive.add(ws));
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

  let open = 0;
  userMap.forEach((c) => {
    if (c.userId === userId) open++;
  });
  if (open >= MAX_CONNECTIONS_PER_USER) {
    console.log("Connection closed: too many connections for", userId);
    ws.close(1008, "Too many connections");
    return;
  }

  console.log("User", userId, "connected");
  const connection = {
    userId,
    rooms: new Set<number>(),
    connId: randomUUID(),
    username: "Someone",
    viewports: new Map<number, Viewport>(),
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

  const handleMessage = async (message: WebSocket.RawData) => {
    if (!connection.messages.take()) return dropped("messages");
    let parsedData: any;
    try {
      parsedData = JSON.parse(message.toString());
    } catch {
      return; // not JSON: ignore
    }
    if (!parsedData || typeof parsedData !== "object") return;

    // Client heartbeat: a socket on bad wifi can go quiet without closing,
    // and the browser can't see ws-level pings, so the client asks.
    if (parsedData.type === "ping") {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "pong" }));
      return;
    }

    // --- Room subscription management ---
    if (parsedData.type === "subscribe") {
      const roomId = Number(parsedData.roomId);
      // Joining a live session needs the same access as reading the room.
      const access = Number.isInteger(roomId)
        ? await roomAccess(roomId, userId)
        : null;
      if (access?.status === "pending") {
        // Hold the connection; syncMemberships admits it once approved.
        if (!waitingMap.has(roomId)) waitingMap.set(roomId, new Set());
        waitingMap.get(roomId)!.add(ws);
        send(ws, { type: "subscribe-pending", roomId });
        return;
      }
      if (access?.status !== "approved") {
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
      admit(ws, roomId, access.role);
      console.log("User", userId, "subscribed to room", roomId, "as", access.role);
      return;
    }
    if (parsedData.type === "unsubscribe") {
      const roomId = Number(parsedData.roomId);
      waitingMap.get(roomId)?.delete(ws);
      if (!connection.rooms.has(roomId)) return;
      announceLeave(ws, roomId);
      roomMap.get(roomId)?.delete(ws);
      connection.rooms.delete(roomId);
      connection.roles.delete(roomId);
      console.log("User", userId, "unsubscribed from room", roomId);
      return;
    }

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
      if (frameId === null) {
        if (presenters.get(roomId)?.ws !== ws) return;
        presenters.delete(roomId);
      } else {
        if (typeof frameId !== "string" || !frameId || frameId.length > ID_MAX) return;
        presenters.set(roomId, { ws, frameId });
      }
      announcePresenter(roomId);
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

    // --- Comments: stored, then sent to the whole room ---
    if (parsedData.type === "comment") {
      const roomId = Number(parsedData.roomId);
      // Subscribed means approved; removals cut the subscription (see
      // syncMemberships), so this is the access check on every write.
      if (!connection.rooms.has(roomId)) return;
      if (!connection.writes.take()) return dropped("writes");
      const id = parsedData.id;
      if (typeof id !== "string" || !id || id.length > ID_MAX) return;
      const fail = (message: string) => send(ws, { type: "comment-error", roomId, id, message });

      if (parsedData.op === "add") {
        const body = typeof parsedData.body === "string" ? parsedData.body.trim() : "";
        if (!body) return fail("Write something first");
        if (body.length > COMMENT_MAX) return fail(`Keep it under ${COMMENT_MAX} characters`);
        // A re-sent add: confirm what's stored.
        const known = await prismaClient.comment.findUnique({ where: { id }, select: commentSelect });
        if (known) {
          const room = await prismaClient.comment.findUnique({ where: { id }, select: { roomId: true } });
          if (room?.roomId !== roomId) return fail("That comment id is taken");
          return send(ws, { type: "comment", roomId, comment: await commentOut(known) });
        }
        let shapeId: string;
        let parentId: string | null = null;
        if (parsedData.parentId !== undefined && parsedData.parentId !== null) {
          // A reply: to a thread (a root comment) in this room, on its shape.
          if (typeof parsedData.parentId !== "string") return;
          const parent = await prismaClient.comment.findFirst({
            where: { id: parsedData.parentId, roomId, parentId: null },
            select: { id: true, shapeId: true },
          });
          if (!parent) return fail("That thread is gone");
          shapeId = parent.shapeId;
          parentId = parent.id;
        } else {
          shapeId = parsedData.shapeId;
          if (typeof shapeId !== "string" || !shapeId || shapeId.length > ID_MAX) return;
          // Only on shapes of this room (erased ones too: undo restores them).
          const shape = await prismaClient.chat.findFirst({ where: { roomId, shapeId }, select: { id: true } });
          if (!shape) return fail("That shape isn't in this room");
        }
        // @mentions: user ids picked in the composer. Only members of the
        // room (never the author) are kept; anything else is dropped quietly.
        const raw: unknown[] = Array.isArray(parsedData.mentions) ? parsedData.mentions : [];
        const asked: string[] = [...new Set(raw.filter((m): m is string => typeof m === "string"))].slice(0, MENTIONS_MAX);
        let mentioned: string[] = [];
        if (asked.length) {
          const room = await prismaClient.room.findUnique({
            where: { id: roomId },
            select: { adminId: true, participants: { where: { userId: { in: asked } }, select: { userId: true, status: true } } },
          });
          const members = room ? membersOf(room) : new Set<string>();
          mentioned = asked.filter((m) => m !== userId && members.has(m));
        }
        let row;
        try {
          row = await prismaClient.comment.create({
            data: {
              id,
              roomId,
              shapeId,
              parentId,
              userId,
              body,
              mentions: { create: mentioned.map((m) => ({ userId: m, roomId })) },
            },
            select: commentSelect,
          });
        } catch (e) {
          // Two copies of a re-sent add at once: the other one stored it.
          if ((e as { code?: string }).code !== "P2002") throw e;
          const stored = await prismaClient.comment.findFirst({ where: { id, roomId }, select: commentSelect });
          if (!stored) return fail("That comment id is taken");
          return send(ws, { type: "comment", roomId, comment: await commentOut(stored) });
        }
        return toRoom(roomId, { type: "comment", roomId, comment: await commentOut(row) });
      }

      // Resolve, reopen and delete act on a comment of this room.
      const found = await prismaClient.comment.findFirst({
        where: { id, roomId },
        select: { id: true, userId: true, parentId: true },
      });
      if (!found) return fail("That comment is gone");

      if (parsedData.op === "resolve") {
        if (found.parentId) return fail("Resolve the thread, not a reply");
        const resolved = parsedData.resolved !== false;
        const row = await prismaClient.comment.update({
          where: { id },
          data: resolved
            ? { resolved: true, resolvedById: userId, resolvedAt: new Date() }
            : { resolved: false, resolvedById: null, resolvedAt: null },
          select: commentSelect,
        });
        return toRoom(roomId, { type: "comment", roomId, comment: await commentOut(row) });
      }

      if (parsedData.op === "delete") {
        if (found.userId !== userId) {
          if (!(await roomAccess(roomId, userId))?.owner) return fail("Only its author or the room's owner can delete it");
        }
        // A thread goes with its replies, and each with its mentions
        // (onDelete: Cascade in the schema).
        await prismaClient.comment.deleteMany({ where: { id, roomId } });
        return toRoom(roomId, { type: "comment-deleted", roomId, id });
      }
      return;
    }

    // --- Drawing/chat message handling ---
    if (parsedData.type === "chat") {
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
      waitingMap.forEach((set) => set.delete(ws));
      userMap.delete(ws);
    }
    console.log("User", userId, "disconnected and cleaned up.");
  });
});

wss.on("error", (error) => {
  console.log(error);
});
