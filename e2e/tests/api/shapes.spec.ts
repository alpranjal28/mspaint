import { expect, test } from "@playwright/test";
import { connect, createRoom, req, signup, sleep, waitFor } from "../../lib/api";
import { insertStoredShape, rowCount, sql } from "../../lib/db";

const rect = (id: string, x = 0) => ({ id, function: "draw", shape: { type: "rect", x, y: 0, width: 10, height: 10 }, timestamp: 1 });

test("a room's shapes load a page at a time: live ones only, members only", async () => {
  const [owner, stranger] = await Promise.all([signup("owner"), signup("stranger")]);
  const room = await createRoom(owner.token);
  for (let i = 1; i <= 5; i++) insertStoredShape(room.id, rect(`s${i}`, i));
  sql(`update "Chat" set erased=true where "roomId"=${room.id} and "shapeId"='s3'`);

  const ids: string[] = [];
  let after = 0;
  let pages = 0;
  for (;;) {
    const r = await req("GET", `/room/${room.id}/shapes?after=${after}&limit=2`, owner.token);
    expect(r.status).toBe(200);
    pages++;
    ids.push(...r.body.shapes.map((m: string) => JSON.parse(m).id));
    if (r.body.next === null) break;
    after = r.body.next;
  }
  expect(ids, "oldest first, erased left out").toEqual(["s1", "s2", "s4", "s5"]);
  expect(pages).toBe(3);

  expect((await req("GET", `/room/${room.id}/shapes`, stranger.token)).status, "not a member").toBe(403);
  expect((await req("GET", `/room/${room.id}/shapes`, null)).status, "signed out").toBe(401);
  for (const q of ["after=-1", "after=x", "limit=0", "limit=2.5"])
    expect((await req("GET", `/room/${room.id}/shapes?${q}`, owner.token)).status, q).toBe(400);
});

test("un-erase confirms to the sender as sent, with the stored shape; unknown writes aren't stored", async () => {
  const owner = await signup("owner");
  const room = await createRoom(owner.token);
  const A = await connect(owner.token);
  const B = await connect(owner.token);
  for (const c of [A, B]) c.send({ type: "subscribe", roomId: room.id });
  await waitFor(() => A.inbox.some((m) => m.type === "subscribed") && B.inbox.some((m) => m.type === "subscribed"));

  const draw = JSON.stringify(rect("u1", 40));
  A.send({ type: "chat", roomId: room.id, message: draw });
  A.send({ type: "chat", roomId: room.id, message: JSON.stringify({ function: "erase", id: "u1", timestamp: 2 }) });
  await waitFor(() => B.inbox.filter((m) => m.type === "broadcasted").length === 2);
  const unErase = JSON.stringify({ function: "un-erase", id: "u1", timestamp: 3 });
  A.send({ type: "chat", roomId: room.id, message: unErase });
  const echo = await waitFor(() => A.inbox.find((m) => m.type === "broadcasted" && m.message === unErase));
  expect(echo, "the sender's own text comes back").toBeTruthy();
  expect(JSON.parse(echo.stored)).toMatchObject({ id: "u1", shape: { type: "rect", x: 40 } });
  expect((await waitFor(() => B.inbox.find((m) => m.message === unErase)))?.stored, "others get the shape too").toBeTruthy();

  const before = rowCount(room.id);
  A.send({ type: "chat", roomId: room.id, message: "hello" });
  A.send({ type: "chat", roomId: room.id, message: JSON.stringify({ function: "mystery", id: "m1" }) });
  await sleep(400);
  expect(rowCount(room.id), "nothing stored").toBe(before);
  A.ws.close();
  B.ws.close();
});

test("moves of the same shape id in two rooms are both stored", async () => {
  const owner = await signup("owner");
  const [r1, r2] = await Promise.all([createRoom(owner.token), createRoom(owner.token)]);
  for (const r of [r1, r2]) insertStoredShape(r.id, rect("same", 0));
  const live = await connect(owner.token);
  for (const r of [r1, r2]) live.send({ type: "subscribe", roomId: r.id });
  await waitFor(() => live.inbox.filter((m) => m.type === "subscribed").length === 2);

  // Moves are saved a moment after the last one; one room's mustn't cancel the other's.
  const move = (x: number) => JSON.stringify({ ...rect("same", x), function: "move", timestamp: 2 });
  live.send({ type: "chat", roomId: r1.id, message: move(100) });
  live.send({ type: "chat", roomId: r2.id, message: move(200) });
  const xOf = (roomId: number) => Number(sql(`select message::json->'shape'->>'x' from "Chat" where "roomId"=${roomId}`));
  expect(await waitFor(() => xOf(r1.id) === 100 && xOf(r2.id) === 200)).toBeTruthy();
  live.ws.close();
});
