import { Router, type Router as ExpressRouter } from "express";
import { DecisionParams, MemberParams, RoleBody } from "@repo/common/zod-types";
import { prismaClient, roleOf, storedRole } from "@repo/db-config";
import { requireRoom } from "../access.js";
import { handle, parse } from "../http.js";
import { middleware } from "../middleware.js";
import { uniqueCode } from "./rooms.js";

/**
 * The owner's side of a room: members, join requests, codes. Every route is
 * owner-only (requireRoom with `owner`). The live server applies changes to
 * open connections within a couple of seconds (syncMemberships).
 */
export const members: ExpressRouter = Router();

members.get(
  "/room/:roomId/members",
  middleware,
  handle("List members", "Failed to load members", async (req, res) => {
    const room = await requireRoom(req, res, { owner: true });
    if (!room) return;
    const participants = await prismaClient.roomParticipant.findMany({
      where: { roomId: room.roomId, status: { in: ["approved", "pending"] } },
      select: { userId: true, status: true, role: true, joinedAt: true, user: { select: { username: true } } },
      orderBy: { joinedAt: "asc" },
    });
    res.json({
      members: participants.map((p) => ({
        userId: p.userId,
        username: p.user.username,
        status: p.status,
        role: roleOf(p.role),
        since: p.joinedAt.toISOString(),
      })),
    });
  })
);

// Approve or deny a pending request.
members.post(
  "/room/:roomId/requests/:userId/:decision",
  middleware,
  handle("Request decision", "Failed to update request", async (req, res) => {
    const params = parse(DecisionParams, req.params, res, true);
    if (!params) return;
    const room = await requireRoom(req, res, { owner: true });
    if (!room) return;
    const approve = params.decision === "approve";
    const result = await prismaClient.roomParticipant.updateMany({
      where: { roomId: room.roomId, userId: params.userId, status: "pending" },
      data: approve ? { status: "approved", joinedAt: new Date() } : { status: "denied", deniedAt: new Date() },
    });
    if (result.count === 0) {
      res.status(404).json({ message: "No pending request from that user" });
      return;
    }
    res.json({ message: approve ? "Approved" : "Denied" });
  })
);

// Remove an approved member. The live server drops their connection on its
// next membership check.
members.delete(
  "/room/:roomId/members/:userId",
  middleware,
  handle("Remove member", "Failed to remove member", async (req, res) => {
    const params = parse(MemberParams, req.params, res, true);
    if (!params) return;
    const room = await requireRoom(req, res, { owner: true });
    if (!room) return;
    const result = await prismaClient.roomParticipant.deleteMany({
      where: { roomId: room.roomId, userId: params.userId, status: "approved" },
    });
    if (result.count === 0) {
      res.status(404).json({ message: "That user isn't a member" });
      return;
    }
    res.json({ message: "Removed" });
  })
);

// New share (edit) or view-only code; the old one stops working at once.
for (const [path, field, label] of [
  ["share-code", "shareCode", "share code"],
  ["view-code", "viewCode", "view-only code"],
] as const) {
  members.post(
    `/room/:roomId/${path}/reset`,
    middleware,
    handle(`Reset ${label}`, `Failed to reset ${label}`, async (req, res) => {
      const room = await requireRoom(req, res, { owner: true });
      if (!room) return;
      const code = await uniqueCode();
      await prismaClient.room.update({ where: { id: room.roomId }, data: { [field]: code } });
      res.json({ [field]: code });
    })
  );
}

// Let a member (or someone asking) edit, or only view.
members.post(
  "/room/:roomId/members/:userId/role",
  middleware,
  handle("Change role", "Failed to change role", async (req, res) => {
    const params = parse(MemberParams, req.params, res, true);
    if (!params) return;
    const room = await requireRoom(req, res, { owner: true });
    if (!room) return;
    const body = parse(RoleBody, req.body, res, true);
    if (!body) return;
    const result = await prismaClient.roomParticipant.updateMany({
      where: { roomId: room.roomId, userId: params.userId, status: { in: ["approved", "pending"] } },
      data: { role: storedRole(body.role) },
    });
    if (result.count === 0) {
      res.status(404).json({ message: "That user isn't a member" });
      return;
    }
    res.json({ message: "Role updated", role: body.role });
  })
);
