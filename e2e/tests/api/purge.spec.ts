import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { connect, createRoom, req, signup, waitFor, type Live } from "../../lib/api";
import { sql, storedComments, storedShapes } from "../../lib/db";

const rect = (id: string, fn = "draw") =>
  JSON.stringify({ id, function: fn, shape: { type: "rect", x: 0, y: 0, width: 40, height: 40 }, timestamp: Date.now() });

/** Sends a write and waits for the room's echo of it. */
async function write(live: Live, roomId: number, message: string) {
  const from = live.inbox.length;
  live.send({ type: "chat", roomId, message });
  return waitFor(() => live.inbox.slice(from).find((m) => m.type === "broadcasted" && m.message === message));
}

async function comment(live: Live, roomId: number, shapeId: string, body: string, mentions: string[] = []) {
  const id = randomUUID();
  live.send({ type: "comment", op: "add", roomId, id, shapeId, body, mentions });
  await waitFor(() => live.inbox.find((m) => m.comment?.id === id));
  return id;
}

/** What the server's hourly job runs: everything erased over a day ago goes. */
const purge = () => Number(sql(`select purge_erased_shapes((now() - interval '24 hours')::timestamp(3))`));
const age = (roomId: number, shapeId: string, hours: number) =>
  sql(`update "Chat" set "updatedAt" = now() - interval '${hours} hours' where "roomId"=${roomId} and "shapeId"='${shapeId}'`);
const mentionRows = (roomId: number) => Number(sql(`select count(*) from "CommentMention" where "roomId"=${roomId}`));

test("purging erased shapes takes their comments; undo still brings a shape back", async () => {
  const [alice, bob] = await Promise.all([signup("alice"), signup("bob")]);
  const room = await createRoom(alice.token);
  await req("POST", "/room/join", bob.token, { code: room.shareCode });
  await req("POST", `/room/${room.id}/requests/${bob.userId}/approve`, alice.token);
  const A = await connect(alice.token);
  A.send({ type: "subscribe", roomId: room.id });
  await waitFor(() => A.inbox.find((m) => m.type === "subscribed"));

  for (const id of ["keep", "old", "recent"]) await write(A, room.id, rect(id));
  await comment(A, room.id, "keep", "Still here");
  const onOld = await comment(A, room.id, "old", "@bob look", [bob.userId]);
  await comment(A, room.id, "recent", "Erased an hour ago");
  await write(A, room.id, rect("old", "erase"));
  await write(A, room.id, rect("recent", "erase"));
  age(room.id, "old", 25);
  age(room.id, "recent", 1);
  expect(mentionRows(room.id)).toBe(1);

  await test.step("a day after its erase a shape goes, with its comments and their mentions", async () => {
    expect(purge()).toBeGreaterThanOrEqual(1);
    expect(sql(`select count(*) from "Chat" where "roomId"=${room.id} and "shapeId"='old'`)).toBe("0");
    expect(storedComments(room.id).map((c) => c.body)).toEqual(["Still here", "Erased an hour ago"]);
    expect(storedComments(room.id).some((c) => c.id === onOld)).toBe(false);
    expect(mentionRows(room.id)).toBe(0);
    expect((await req("GET", `/room/${room.id}/comments`, bob.token)).body.unread).toEqual([]);
  });

  await test.step("undo after the purge: the shape sent along is stored afresh", async () => {
    // Without the shape (an older client), there's nothing to restore.
    await write(A, room.id, JSON.stringify({ id: "old", function: "un-erase", timestamp: Date.now() }));
    expect(storedShapes(room.id).map((s) => s.id)).toEqual(["keep"]);
    const echo = await write(A, room.id, rect("old", "un-erase"));
    expect(JSON.parse(echo!.stored).function).toBe("draw");
    expect(storedShapes(room.id).map((s) => s.id).sort()).toEqual(["keep", "old"]);
  });

  await test.step("an un-erase of a shape that's still stored doesn't copy it", async () => {
    await write(A, room.id, rect("recent", "un-erase"));
    expect(Number(sql(`select count(*) from "Chat" where "roomId"=${room.id} and "shapeId"='recent'`))).toBe(1);
  });
  A.ws.close();
});
