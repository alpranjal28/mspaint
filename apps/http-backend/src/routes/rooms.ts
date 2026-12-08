import { Router, type Router as ExpressRouter } from "express";
import { CreateRoomSchems, JoinBody, PageQuery, RoomParams, SlugParams } from "@repo/common/zod-types";
import { memberOf, prismaClient, roleOf, storedRole, type Role } from "@repo/db-config";
import { requireRoom } from "../access.js";
import { handle, parse } from "../http.js";
import { limits } from "../limits.js";
import { middleware } from "../middleware.js";
import { rateLimit } from "../rateLimit.js";
import { generateShareCode } from "../tools.js";

/** Rooms: create, join, list, read, delete, leave. */
export const rooms: ExpressRouter = Router();

/** After a denial, how long before the same person may ask again. */
const DENY_COOLDOWN_MS = 10 * 60 * 1000;

/** A code no room uses yet, as either its edit or its view-only code. */
export async function uniqueCode(): Promise<string> {
  for (;;) {
    const code = generateShareCode();
    const taken = await prismaClient.room.findFirst({
      where: { OR: [{ shareCode: code }, { viewCode: code }] },
      select: { id: true },
    });
    if (!taken) return code;
  }
}

/** Rooms from before view-only access get their view code on first use. */
async function ensureViewCode(room: { id: number; viewCode: string | null }): Promise<string> {
  if (room.viewCode) return room.viewCode;
  const viewCode = await uniqueCode();
  await prismaClient.room.update({ where: { id: room.id }, data: { viewCode } });
  return viewCode;
}

rooms.post(
  "/room",
  middleware,
  handle("Create room", "Failed to create room", async (req, res) => {
    const data = parse(CreateRoomSchems, req.body, res);
    if (!data) return;
    const existing = await prismaClient.room.findFirst({ where: { slug: data.name }, select: { id: true } });
    if (existing) {
      res.status(400).json({ message: "Room name already exists" });
      return;
    }
    try {
      const room = await prismaClient.room.create({
        data: {
          adminId: req.user.userId, // the creator owns the room
          slug: data.name,
          shareCode: await uniqueCode(),
          viewCode: await uniqueCode(),
        },
      });
      res.json({ room });
    } catch (error) {
      // Two creates of one name at once: the second hits the unique slug.
      console.error("Create room error:", error);
      res.status(400).json({ message: "Room already exists" });
    }
  })
);

// Ask to join another user's room with its share code. The owner approves
// or denies the request; until then the requester only sees a waiting screen.
const joinLimit = rateLimit(limits.joinUser, (req) => `user:${req.user.userId}`, "join attempts");
rooms.post(
  "/room/join",
  middleware,
  joinLimit,
  handle("Join room", "Failed to join room", async (req, res) => {
    const body = parse(JoinBody, req.body, res, true);
    if (!body) return;
    const { code } = body;
    const userId = req.user.userId;
    const room = await prismaClient.room.findFirst({ where: { OR: [{ shareCode: code }, { viewCode: code }] } });
    if (!room) {
      res.status(404).json({ message: "No room with that code" });
      return;
    }
    // The code decides what's asked for; the owner can change it later.
    const role: Role = room.viewCode === code ? "viewer" : "editor";
    if (room.adminId === userId) {
      res.status(400).json({ message: "That's your own room" });
      return;
    }

    const existing = await prismaClient.roomParticipant.findUnique({
      where: { userId_roomId: { userId, roomId: room.id } },
    });
    if (existing?.status === "approved") {
      res.status(400).json({ message: "You're already in this room" });
      return;
    }
    if (existing?.status === "pending") {
      // Asking again with the other code changes what's asked for.
      if (roleOf(existing.role) !== role) {
        await prismaClient.roomParticipant.update({ where: { id: existing.id }, data: { role: storedRole(role) } });
      }
      res.json({ message: "Request already sent", roomId: room.id, status: "pending", role });
      return;
    }
    if (existing?.status === "denied" && existing.deniedAt && Date.now() - existing.deniedAt.getTime() < DENY_COOLDOWN_MS) {
      res.status(429).json({ message: "The owner declined your request. Try again in a few minutes." });
      return;
    }

    // New request, or a fresh one after the cooldown.
    await prismaClient.roomParticipant.upsert({
      where: { userId_roomId: { userId, roomId: room.id } },
      create: { userId, roomId: room.id, status: "pending", role: storedRole(role) },
      update: { status: "pending", deniedAt: null, joinedAt: new Date(), role: storedRole(role) },
    });
    res.json({ message: "Request sent", roomId: room.id, status: "pending", role });
  })
);

// The caller's rooms: owned ones, then joined (or asked to join) ones.
rooms.get(
  "/rooms",
  middleware,
  handle("Get rooms", "Failed to fetch rooms", async (req, res) => {
    const userId = req.user.userId;
    const owned = await prismaClient.room.findMany({
      where: { adminId: userId },
      select: {
        id: true,
        slug: true,
        shareCode: true,
        viewCode: true,
        createdAt: true,
        participants: { select: { status: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    const memberships = await prismaClient.roomParticipant.findMany({
      where: { userId, status: { in: ["approved", "pending"] } },
      select: { status: true, role: true, joinedAt: true, room: { select: { id: true, slug: true } } },
      orderBy: { joinedAt: "desc" },
    });
    const viewCodes = await Promise.all(owned.map((room) => ensureViewCode(room)));
    res.json({
      rooms: [
        ...owned.map((room, i) => ({
          id: room.id,
          name: room.slug,
          shareCode: room.shareCode || null,
          viewCode: viewCodes[i],
          role: "editor" as Role,
          createdAt: room.createdAt.toISOString(),
          isOwner: true,
          pendingCount: room.participants.filter((p) => p.status === "pending").length,
          memberCount: room.participants.filter((p) => p.status === "approved").length,
        })),
        ...memberships.map((m) => ({
          id: m.room.id,
          name: m.room.slug,
          joinedAt: m.joinedAt.toISOString(),
          isOwner: false,
          status: m.status,
          role: roleOf(m.role),
        })),
      ],
    });
  })
);

// Every stored row of a room, erased ones included, newest first, a page at
// a time (tests and tools; the canvas loads /shapes). `before` is the `next`
// of the previous page.
const ROW_PAGE = 1000;
const ROW_PAGE_MAX = 5000;
rooms.get(
  "/room/:roomId",
  middleware,
  handle("Get room messages", "Failed to fetch room messages", async (req, res) => {
    const room = await requireRoom(req, res);
    if (!room) return;
    const page = parse(PageQuery, req.query, res);
    if (!page) return;
    const take = Math.min(page.limit ?? ROW_PAGE, ROW_PAGE_MAX);
    const messages = await prismaClient.chat.findMany({
      where: { roomId: room.roomId, ...(page.before && { id: { lt: page.before } }) },
      orderBy: { id: "desc" },
      take,
    });
    res.json({
      messages,
      // Where the next (older) page starts; null when this was the last.
      next: messages.length === take ? messages[messages.length - 1]!.id : null,
    });
  })
);

// The room's live shapes, a page at a time, oldest first: what the canvas
// loads. Erased rows stay out, and only the stored payload goes over the
// wire, so a big room starts drawing after the first page instead of after
// its whole history.
const SHAPE_PAGE = 1000;
const SHAPE_PAGE_MAX = 5000;
rooms.get(
  "/room/:roomId/shapes",
  middleware,
  handle("Get room shapes", "Failed to fetch shapes", async (req, res) => {
    const room = await requireRoom(req, res);
    if (!room) return;
    const page = parse(PageQuery, req.query, res);
    if (!page) return;
    const take = Math.min(page.limit ?? SHAPE_PAGE, SHAPE_PAGE_MAX);
    const rows = await prismaClient.chat.findMany({
      where: { roomId: room.roomId, erased: false, id: { gt: page.after ?? 0 } },
      orderBy: { id: "asc" },
      take,
      select: { id: true, message: true },
    });
    res.json({
      shapes: rows.map((r) => r.message),
      // Where the next page starts; null when this was the last.
      next: rows.length === take ? rows[rows.length - 1]!.id : null,
    });
  })
);

// The owner deletes a room. Members, shapes, comments and mentions go with
// it (onDelete: Cascade in the schema).
rooms.delete(
  "/room/:roomId/delete",
  middleware,
  handle("Delete room", "Failed to delete room", async (req, res) => {
    const room = await requireRoom(req, res, { owner: true });
    if (!room) return;
    await prismaClient.room.delete({ where: { id: room.roomId } });
    res.json({ message: "Room deleted successfully", roomId: room.roomId });
  })
);

// A member (or someone waiting) leaves a room.
rooms.post(
  "/room/:roomId/leave",
  middleware,
  handle("Leave room", "Failed to leave room", async (req, res) => {
    // Not requireRoom: someone still waiting may take their request back.
    const params = parse(RoomParams, req.params, res, true);
    if (!params) return;
    const where = { userId_roomId: { userId: req.user.userId, roomId: params.roomId } };
    const participant = await prismaClient.roomParticipant.findUnique({ where, select: { status: true } });
    if (!participant || participant.status === "denied") {
      res.status(404).json({ message: "You are not a member of this room" });
      return;
    }
    await prismaClient.roomParticipant.delete({ where });
    res.json({ message: "Left room successfully" });
  })
);

rooms.get(
  "/chats/:slug",
  middleware,
  handle("Get room by slug", "Failed to fetch room by slug", async (req, res) => {
    const params = parse(SlugParams, req.params, res, true);
    if (!params) return;
    // Members only, and never the share code: room names are guessable and
    // the share code is what lets someone join.
    const room = await prismaClient.room.findFirst({
      where: { slug: params.slug, ...memberOf(req.user.userId) },
      select: { id: true, slug: true },
    });
    if (!room) {
      res.status(404).json({ message: "Room not found" });
      return;
    }
    res.json({ roomId: room });
  })
);
