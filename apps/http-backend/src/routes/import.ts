import express, { Router, type NextFunction, type Request, type Response, type Router as ExpressRouter } from "express";
import { ImportBody, IMPORT_MAX_BYTES, IMPORT_SHAPE_MAX_BYTES } from "@repo/common/zod-types";
import { prismaClient } from "@repo/db-config";
import { handle, parse } from "../http.js";
import { limits } from "../limits.js";
import { middleware } from "../middleware.js";
import { rateLimit, tooMany } from "../rateLimit.js";
import { uniqueCode } from "./rooms.js";

/** Sharing a board kept in the browser (/draw): it becomes a new room. */
export const importRoom: ExpressRouter = Router();

/** The app's own JSON parser skips this path (see index.ts): too small for it. */
export const IMPORT_PATH = "/rooms/import";

const MB = 1024 * 1024;
const json = express.json({ limit: IMPORT_MAX_BYTES });

/** The body, up to IMPORT_MAX_BYTES. Runs after auth, so strangers can't make us read it. */
function boardBody(req: Request, res: Response, next: NextFunction) {
  json(req, res, (err?: unknown) => {
    if (!err) return next();
    if ((err as { type?: string }).type === "entity.too.large") {
      res.status(413).json({ message: `This board is too big to share: at most ${IMPORT_MAX_BYTES / MB} MB, not counting images` });
      return;
    }
    res.status(400).json({ message: "The board couldn't be read" });
  });
}

const byUser = (req: Request) => `user:${req.user.userId}`;

importRoom.post(
  IMPORT_PATH,
  middleware,
  rateLimit(limits.importTries, byUser, "tries"),
  boardBody,
  handle("Share board", "Failed to share the board", async (req, res) => {
    const wait = limits.importUser.blockedFor(byUser(req));
    if (wait) return tooMany(res, wait, "shared boards");
    const body = parse(ImportBody, req.body, res);
    if (!body) return;
    const rows = body.shapes.map((shape) => ({ shapeId: shape.id, message: JSON.stringify(shape) }));
    if (rows.some((r) => Buffer.byteLength(r.message) > IMPORT_SHAPE_MAX_BYTES)) {
      res.status(413).json({ message: "One of the shapes is too big to share" });
      return;
    }
    const taken = { message: "Room name already exists" };
    if (await prismaClient.room.findFirst({ where: { slug: body.name }, select: { id: true } })) {
      res.status(409).json(taken);
      return;
    }
    const userId: string = req.user.userId;
    const [shareCode, viewCode] = [await uniqueCode(), await uniqueCode()];
    try {
      // The room and everything on it, or nothing.
      const room = await prismaClient.$transaction(
        async (tx) => {
          const made = await tx.room.create({
            data: { adminId: userId, slug: body.name, shareCode, viewCode },
            select: { id: true, slug: true, shareCode: true, viewCode: true },
          });
          if (rows.length) await tx.chat.createMany({ data: rows.map((r) => ({ ...r, roomId: made.id, userId })) });
          return made;
        },
        { timeout: 20_000 }
      );
      limits.importUser.hit(byUser(req));
      res.status(201).json({ room });
    } catch (error) {
      // Two rooms of one name at once: the second hits the unique slug.
      if ((error as { code?: string }).code !== "P2002") throw error;
      res.status(409).json(taken);
    }
  })
);
