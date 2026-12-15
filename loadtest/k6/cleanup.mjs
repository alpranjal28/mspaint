// Deletes the k6 test accounts (k6-…@e2e.mspaint.test) with their rooms,
// shapes, comments and images. The same steps as deleteTestAccounts() in
// e2e/lib/db.ts, which the e2e teardown runs for every test account.
//
//   node loadtest/k6/cleanup.mjs
import { execFileSync } from "node:child_process";

const PG_CONTAINER = process.env.PG_CONTAINER ?? "mspaint-postgres";
const sql = (query) =>
  execFileSync("docker", ["exec", PG_CONTAINER, "psql", "-U", "mspaint", "-d", "mspaint", "-v", "ON_ERROR_STOP=1", "-tAc", query], {
    encoding: "utf8",
  }).trim();

const users = `select id from "User" where email like 'k6-%@e2e.mspaint.test'`;
const rooms = `select id from "Room" where "adminId" in (${users})`;
sql(`delete from "CommentMention" where "roomId" in (${rooms}) or "userId" in (${users}) or "commentId" in (select id from "Comment" where "roomId" in (${rooms}) or "userId" in (${users}))`);
sql(`delete from "Comment" where "roomId" in (${rooms}) or "userId" in (${users})`);
sql(`delete from "Chat" where "roomId" in (${rooms}) or "userId" in (${users})`);
sql(`delete from "RoomParticipant" where "roomId" in (${rooms}) or "userId" in (${users})`);
sql(`delete from "Image" where "roomId" in (${rooms}) or "userId" in (${users})`);
sql(`delete from "Room" where id in (${rooms})`);
const n = sql(`with d as (delete from "User" where id in (${users}) returning 1) select count(*) from d`);
console.log(`deleted ${n} k6 account(s)`);
