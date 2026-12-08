import type { Request, Response } from "express";
import { roomAccess, type Access } from "@repo/db-config";
import { RoomParams } from "@repo/common/zod-types";
import { parse } from "./http.js";

/**
 * The room a request names (`:roomId`), when the caller may use it: its
 * owner or an approved member (or, with `owner`, only its owner). Otherwise
 * it answers (400 bad id, 403 no access, 404 not the owner) and returns null.
 *
 * Every route under /room/:roomId starts with this; the rule itself is
 * roomAccess() in @repo/db-config, shared with the live server.
 */
export async function requireRoom(
  req: Request,
  res: Response,
  { owner = false }: { owner?: boolean } = {}
): Promise<{ roomId: number; access: Access } | null> {
  const params = parse(RoomParams, req.params, res, true);
  if (!params) return null;
  const access = await roomAccess(params.roomId, req.user.userId);
  if (owner) {
    if (!access?.owner) {
      res.status(404).json({ message: "Room not found or you don't own it" });
      return null;
    }
  } else if (access?.status !== "approved") {
    res.status(403).json({ message: "Access denied" });
    return null;
  }
  return { roomId: params.roomId, access };
}
