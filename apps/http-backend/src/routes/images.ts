import express, { Router, type NextFunction, type Request, type Response, type Router as ExpressRouter } from "express";
import { ImageParams } from "@repo/common/zod-types";
import { prismaClient } from "@repo/db-config";
import { requireRoom } from "../access.js";
import { handle, parse } from "../http.js";
import { imageInfo } from "../imageInfo.js";
import { limits } from "../limits.js";
import { middleware } from "../middleware.js";
import { rateLimit } from "../rateLimit.js";

/** Pictures on the board: upload (editors) and read (members). */
export const images: ExpressRouter = Router();

const MB = 1024 * 1024;
/** One file. The client shrinks big ones before sending. */
export const IMAGE_MAX_BYTES = 3 * MB;
/** Every image in a room together. */
export const ROOM_IMAGES_MAX_BYTES = 50 * MB;
/** Pixels, either way, and in all: a small file can still unpack to a huge bitmap. */
const IMAGE_MAX_SIDE = 8_192;
const IMAGE_MAX_PIXELS = 20_000_000;
/**
 * A picture's shape can be saved before its file (the upload follows). After
 * this long the file isn't coming: the uploader left first.
 */
export const IMAGE_ARRIVAL_MS = 60 * 60 * 1000;

/** The raw bytes, whatever the Content-Type; too big is a 413 the client can show. */
const rawBody = (req: Request, res: Response, next: NextFunction) =>
  express.raw({ type: () => true, limit: IMAGE_MAX_BYTES })(req, res, (err?: unknown) => {
    if ((err as { type?: string } | undefined)?.type === "entity.too.large") {
      res.status(413).json({ message: `Images can be at most ${IMAGE_MAX_BYTES / MB} MB` });
      return;
    }
    next(err);
  });

const uploadLimit = rateLimit(limits.uploadUser, (req) => `user:${req.user.userId}`, "image uploads");

/**
 * Stores the request's bytes as a picture in the room, with the client's
 * `id` (PUT) or a new one (POST). A PUT of an id already stored in this room
 * answers with what's stored: the client re-sends after a dropped link.
 */
async function store(req: Request, res: Response, id?: string) {
  const room = await requireRoom(req, res);
  if (!room) return;
  if (room.access.role !== "editor") {
    res.status(403).json({ message: "Viewers can't add images" });
    return;
  }
  const meta = { id: true, roomId: true, mime: true, width: true, height: true } as const;
  if (id) {
    const known = await prismaClient.image.findUnique({ where: { id }, select: meta });
    if (known) {
      if (known.roomId !== room.roomId) {
        res.status(409).json({ message: "That image id is taken" });
        return;
      }
      const { roomId: _, ...image } = known;
      res.status(200).json(image);
      return;
    }
  }
  const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const info = imageInfo(data);
  if (!info) {
    res.status(415).json({ message: "Only PNG, JPEG, GIF and WebP images can be added" });
    return;
  }
  if (info.width > IMAGE_MAX_SIDE || info.height > IMAGE_MAX_SIDE || info.width * info.height > IMAGE_MAX_PIXELS) {
    res.status(413).json({ message: "That image has too many pixels" });
    return;
  }
  const used = await prismaClient.image.aggregate({ where: { roomId: room.roomId }, _sum: { size: true } });
  if ((used._sum.size ?? 0) + data.length > ROOM_IMAGES_MAX_BYTES) {
    res.status(413).json({ message: "This room has no space left for images" });
    return;
  }
  try {
    const image = await prismaClient.image.create({
      data: { ...(id && { id }), roomId: room.roomId, userId: req.user.userId, size: data.length, data, ...info },
      select: { id: true, mime: true, width: true, height: true },
    });
    res.status(201).json(image);
  } catch (err) {
    // Two copies of a re-sent PUT at once: the other one stored it.
    if (!id || (err as { code?: string }).code !== "P2002") throw err;
    const { roomId: _, ...image } = (await prismaClient.image.findUniqueOrThrow({ where: { id }, select: meta }));
    res.status(200).json(image);
  }
}

images.post(
  "/room/:roomId/images",
  middleware,
  uploadLimit,
  rawBody,
  handle("Upload image", "Failed to save the image", (req, res) => store(req, res))
);

// The client names the image (a uuid), so its shape can go out before the
// upload is done, and the upload can be sent again safely.
images.put(
  "/room/:roomId/images/:imageId",
  middleware,
  uploadLimit,
  rawBody,
  handle("Upload image", "Failed to save the image", async (req, res) => {
    const params = parse(ImageParams, req.params, res, true);
    if (params) await store(req, res, params.imageId);
  })
);

images.get(
  "/room/:roomId/images/:imageId",
  middleware,
  handle("Get image", "Failed to load the image", async (req, res) => {
    const params = parse(ImageParams, req.params, res, true);
    if (!params) return;
    const room = await requireRoom(req, res);
    if (!room) return;
    const image = await prismaClient.image.findFirst({
      where: { id: params.imageId, roomId: room.roomId },
      select: { mime: true, data: true },
    });
    if (!image) {
      // A shape here has used this id for over an hour, and the file never
      // came: say it won't (410), so boards stop looking for it.
      const late = await prismaClient.chat.findFirst({
        where: {
          roomId: room.roomId,
          createdAt: { lt: new Date(Date.now() - IMAGE_ARRIVAL_MS) },
          message: { contains: `"imageId":"${params.imageId}"` },
        },
        select: { id: true },
      });
      if (late) {
        res.status(410).json({ message: "That image never arrived" });
        return;
      }
      // Not uploaded yet, or not an image of this room.
      res.status(404).json({ message: "Image not found" });
      return;
    }
    // An image never changes (a new picture is a new id). Only ever shown as
    // the raster type sniffed on upload, and never run as a page.
    res.set({
      "Content-Type": image.mime,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
    });
    res.send(Buffer.from(image.data));
  })
);
