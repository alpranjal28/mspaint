import { Router, type Router as ExpressRouter } from "express";
import { MentionsReadBody } from "@repo/common/zod-types";
import { prismaClient } from "@repo/db-config";
import { requireRoom } from "../access.js";
import { handle, parse } from "../http.js";
import { middleware } from "../middleware.js";

/** Comments and @mentions. Writes go over the WebSocket (apps/ws-backend). */
export const comments: ExpressRouter = Router();

// A room's comments, oldest first, for anyone with access to it. Live
// changes arrive over the WebSocket, in this same shape.
const COMMENTS_MAX = 5_000;
comments.get(
  "/room/:roomId/comments",
  middleware,
  handle("Get comments", "Failed to fetch comments", async (req, res) => {
    const room = await requireRoom(req, res);
    if (!room) return;
    const { roomId } = room;
    const userId: string = req.user.userId;
    const [members, rows, unread] = await Promise.all([
      prismaClient.room.findUniqueOrThrow({
        where: { id: roomId },
        select: {
          admin: { select: { id: true, username: true } },
          participants: { where: { status: "approved" }, select: { user: { select: { id: true, username: true } } } },
        },
      }),
      prismaClient.comment.findMany({
        where: { roomId },
        orderBy: { createdAt: "asc" },
        take: COMMENTS_MAX,
        select: {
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
        },
      }),
      prismaClient.commentMention.findMany({ where: { userId, roomId, readAt: null }, select: { commentId: true } }),
    ]);
    const resolverIds = [...new Set(rows.map((r) => r.resolvedById).filter((id): id is string => !!id))];
    const resolvers = new Map(
      (await prismaClient.user.findMany({ where: { id: { in: resolverIds } }, select: { id: true, username: true } })).map(
        (u) => [u.id, u.username]
      )
    );
    res.json({
      comments: rows.map((c) => ({
        id: c.id,
        shapeId: c.shapeId,
        parentId: c.parentId,
        body: c.body,
        author: { id: c.userId, username: c.user.username },
        createdAt: c.createdAt.toISOString(),
        resolved: c.resolved,
        resolvedBy: c.resolvedById ? (resolvers.get(c.resolvedById) ?? null) : null,
        resolvedAt: c.resolvedAt?.toISOString() ?? null,
        mentions: c.mentions.map((m) => ({ id: m.userId, username: m.user.username })),
      })),
      // Who's asking: they may delete their own comments, the owner any.
      me: { id: userId, owner: room.access.owner },
      // Who can be @mentioned: the owner and approved members.
      people: [members.admin, ...members.participants.map((p) => p.user)],
      // Comments that mention the caller, not yet seen.
      unread: unread.map((m) => m.commentId),
    });
  })
);

// Marks the caller's @mentions in a room as seen: the given comment ids, or
// all of them. Answers with what's still unread.
comments.post(
  "/room/:roomId/mentions/read",
  middleware,
  handle("Read mentions", "Failed to update mentions", async (req, res) => {
    const body = parse(MentionsReadBody, req.body, res);
    if (!body) return;
    const room = await requireRoom(req, res);
    if (!room) return;
    const where = { userId: req.user.userId as string, roomId: room.roomId, readAt: null };
    await prismaClient.commentMention.updateMany({
      where: { ...where, ...(body.commentIds && { commentId: { in: body.commentIds } }) },
      data: { readAt: new Date() },
    });
    const left = await prismaClient.commentMention.findMany({ where, select: { commentId: true } });
    res.json({ unread: left.map((m) => m.commentId) });
  })
);
