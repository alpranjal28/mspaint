import type { Prisma } from "@prisma/client";
import { prismaClient } from "./client.js";

/**
 * Room access, in one place for the HTTP API and the live server.
 *
 * The rule: a room's owner, or a participant with status "approved". A
 * "pending" participant has asked and is waiting; "denied" has no access.
 * Members are editors or viewers; the owner is always an editor.
 */

/** Roles as the API and protocol name them; stored as "member" / "viewer". */
export type Role = "editor" | "viewer";
export const roleOf = (stored: string | null | undefined): Role => (stored === "viewer" ? "viewer" : "editor");
export const storedRole = (role: Role) => (role === "viewer" ? "viewer" : "member");

export type Access = {
  /** "pending": asked to join, waiting on the owner. Not access yet. */
  status: "approved" | "pending";
  role: Role;
  owner: boolean;
};

/** Rooms `userId` may open, as a Prisma filter (for lists and lookups by slug). */
export function memberOf(userId: string): Prisma.RoomWhereInput {
  return { OR: [{ adminId: userId }, { participants: { some: { userId, status: "approved" } } }] };
}

/**
 * Where `userId` stands in a room: approved (with their role), pending, or
 * null for no access at all (a stranger, denied, or no such room).
 */
export async function roomAccess(roomId: number, userId: string): Promise<Access | null> {
  const room = await prismaClient.room.findUnique({
    where: { id: roomId },
    select: {
      adminId: true,
      participants: { where: { userId }, select: { status: true, role: true } },
    },
  });
  if (!room) return null;
  if (room.adminId === userId) return { status: "approved", role: "editor", owner: true };
  const p = room.participants[0];
  return p && (p.status === "approved" || p.status === "pending")
    ? { status: p.status, role: roleOf(p.role), owner: false }
    : null;
}

/** Whether `userId` may use the room: the owner or an approved member. */
export async function canUseRoom(roomId: number, userId: string): Promise<boolean> {
  return (await roomAccess(roomId, userId))?.status === "approved";
}

/**
 * Everyone with access to a room, from one load of it: the owner and its
 * approved participants. For checks over many users at once.
 */
export function membersOf(room: { adminId: string; participants: { userId: string; status: string }[] }): Set<string> {
  return new Set([room.adminId, ...room.participants.filter((p) => p.status === "approved").map((p) => p.userId)]);
}
