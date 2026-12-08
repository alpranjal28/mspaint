import { membersOf, prismaClient, roleOf, type Role } from "@repo/db-config";
import { admit, announceLeave, lastRequestsSent, removeFromRoom, roomMap, send, userMap, waitingMap } from "./rooms.js";

// --- Membership sync ---
// The HTTP API records approvals, denials and removals in the database. Every
// couple of seconds this applies them to live connections: admit approved
// requesters, drop removed members, and push pending requests to the owner.
// (Polling the shared DB keeps the two servers decoupled; no extra infra.)
const MEMBERSHIP_SYNC_MS = 2_000;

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
      removeFromRoom(ws, roomId);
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

export function startMembershipSync() {
  setInterval(() => {
    syncMemberships().catch((e) => console.error("membership sync failed", e));
  }, MEMBERSHIP_SYNC_MS);
}
