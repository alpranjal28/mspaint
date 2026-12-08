import { execFileSync } from "node:child_process";
import { PG_CONTAINER, PG_DB, PG_USER, TEST_EMAIL_DOMAIN } from "./env";

/** Runs SQL in the dev Postgres container and returns its raw output. */
export function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", PG_CONTAINER, "psql", "-U", PG_USER, "-d", PG_DB, "-v", "ON_ERROR_STOP=1", "-tAc", query],
    { encoding: "utf8" }
  ).trim();
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** A stored shape payload (see apps/web/draw/http.ts). Loosely typed on purpose. */
export type Stored = {
  id: string;
  function: string;
  shape: any;
  color?: string;
  strokeWidth?: number;
  fill?: string;
  fillColor?: string;
  z?: number;
  [key: string]: unknown;
};

/** The room's live (not erased) shapes, oldest first. */
export function storedShapes(roomId: number): Stored[] {
  const out = sql(`select message from "Chat" where "roomId"=${roomId} and erased=false order by id`);
  return out ? out.split("\n").map((line) => JSON.parse(line)) : [];
}

/** A room's stored comments, oldest first. */
export function storedComments(roomId: number): { id: string; shapeId: string; parentId: string | null; body: string; resolved: boolean; userId: string }[] {
  const out = sql(
    `select json_build_object('id',id,'shapeId',"shapeId",'parentId',"parentId",'body',body,'resolved',resolved,'userId',"userId") from "Comment" where "roomId"=${roomId} order by "createdAt", id`
  );
  return out ? out.split("\n").map((line) => JSON.parse(line)) : [];
}

/** Every row for a room, erased or not. */
export function rowCount(roomId: number): number {
  return Number(sql(`select count(*) from "Chat" where "roomId"=${roomId}`));
}

/**
 * Stores a shape directly, as an older client (or older data) would have:
 * for back-compat tests. Attributed to the room's owner.
 */
export function insertStoredShape(roomId: number, payload: Stored) {
  sql(
    `insert into "Chat" ("roomId","userId",message,"shapeId","updatedAt")
     select ${roomId}, "adminId", ${lit(JSON.stringify(payload))}, ${lit(payload.id)}, now()
     from "Room" where id=${roomId}`
  );
}

/** Deletes every account with the test email domain, with its rooms and shapes. */
export function deleteTestAccounts(): number {
  const users = `select id from "User" where email like ${lit("%@" + TEST_EMAIL_DOMAIN)}`;
  const rooms = `select id from "Room" where "adminId" in (${users})`;
  sql(`delete from "CommentMention" where "roomId" in (${rooms}) or "userId" in (${users}) or "commentId" in (select id from "Comment" where "roomId" in (${rooms}) or "userId" in (${users}))`);
  sql(`delete from "Comment" where "roomId" in (${rooms}) or "userId" in (${users})`);
  sql(`delete from "Chat" where "roomId" in (${rooms}) or "userId" in (${users})`);
  sql(`delete from "RoomParticipant" where "roomId" in (${rooms}) or "userId" in (${users})`);
  sql(`delete from "Image" where "roomId" in (${rooms}) or "userId" in (${users})`);
  sql(`delete from "Room" where id in (${rooms})`);
  return Number(sql(`with d as (delete from "User" where id in (${users}) returning 1) select count(*) from d`));
}
