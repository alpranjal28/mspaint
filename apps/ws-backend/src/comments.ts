import { membersOf, prismaClient, roomAccess } from "@repo/db-config";
import { ID_MAX } from "./limits.js";
import { send, toRoom, type Client } from "./rooms.js";

// --- Comments ---
// Pinned to shapes, stored in their own table. Anyone in the room may add,
// reply, resolve and reopen (viewers too: commenting doesn't change the
// drawing). Deleting is for the comment's author or the room's owner.
const COMMENT_MAX = 2_000;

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

/** A `comment` message: add, resolve (or reopen) or delete. */
export async function handleComment({ ws, connection, userId, dropped }: Client, parsedData: any) {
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
