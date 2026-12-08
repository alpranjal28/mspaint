import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { connect, createRoom, req, signup, sleep, waitFor, type Live } from "../../lib/api";
import { storedComments } from "../../lib/db";

const rect = (id: string) =>
  JSON.stringify({ id, function: "draw", shape: { type: "rect", x: 0, y: 0, width: 40, height: 40 }, timestamp: Date.now() });

async function subscribe(live: Live, roomId: number) {
  live.send({ type: "subscribe", roomId });
  return waitFor(() => live.inbox.find((m) => m.type === "subscribed" && m.roomId === roomId));
}

/** The next comment message about `id`, from the moment this is called. */
function nextAbout(live: Live, id: string, type = "comment") {
  const from = live.inbox.length;
  return () => waitFor(() => live.inbox.slice(from).find((m) => (m.comment?.id ?? m.id) === id && m.type === type));
}

test("comments: pinned to shapes, live to the room, resolved and deleted by the right people", async () => {
  test.setTimeout(60_000);
  const [alice, bob, vic, eve] = await Promise.all(["alice", "bob", "vic", "eve"].map((n) => signup(n)));
  const room = await createRoom(alice.token);
  // Bob edits, Vic only views, Eve is not in the room.
  for (const [u, code] of [[bob, room.shareCode], [vic, null]] as const) {
    const c = code ?? (await req("GET", "/rooms", alice.token)).body.rooms.find((r: any) => r.id === room.id).viewCode;
    await req("POST", "/room/join", u.token, { code: c });
    await req("POST", `/room/${room.id}/requests/${u.userId}/approve`, alice.token);
  }
  const [A, B, V, E] = await Promise.all([alice, bob, vic, eve].map((u) => connect(u.token)));
  await Promise.all([subscribe(A, room.id), subscribe(B, room.id), subscribe(V, room.id)]);
  A.send({ type: "chat", roomId: room.id, message: rect("box") });
  await waitFor(() => A.inbox.find((m) => m.type === "broadcasted"));

  const thread = randomUUID();
  await test.step("a comment on a shape reaches everyone in the room, viewers included", async () => {
    const seen = nextAbout(B, thread);
    V.send({ type: "comment", op: "add", roomId: room.id, id: thread, shapeId: "box", body: "  Is this the final size?  " });
    const got = await seen();
    expect(got?.comment).toMatchObject({
      id: thread,
      shapeId: "box",
      parentId: null,
      body: "Is this the final size?",
      author: { id: vic.userId, username: "vic" },
      resolved: false,
    });
    expect(await waitFor(() => V.inbox.find((m) => m.comment?.id === thread)), "the author hears back too").toBeTruthy();
  });

  const reply = randomUUID();
  await test.step("a reply joins the thread, on its shape", async () => {
    const seen = nextAbout(A, reply);
    B.send({ type: "comment", op: "add", roomId: room.id, id: reply, parentId: thread, body: "Yes" });
    expect((await seen())?.comment).toMatchObject({ parentId: thread, shapeId: "box", author: { username: "bob" } });
    // Sent again (after a reconnect): stored once, confirmed again.
    const again = nextAbout(B, reply);
    B.send({ type: "comment", op: "add", roomId: room.id, id: reply, parentId: thread, body: "Yes" });
    expect(await again()).toBeTruthy();
    expect(storedComments(room.id).map((c) => c.id)).toEqual([thread, reply]);
  });

  await test.step("loading the room's comments needs access to the room", async () => {
    const got = await req("GET", `/room/${room.id}/comments`, vic.token);
    expect(got.status).toBe(200);
    expect(got.body.comments.map((c: any) => c.body)).toEqual(["Is this the final size?", "Yes"]);
    expect(got.body.me).toEqual({ id: vic.userId, owner: false });
    expect((await req("GET", `/room/${room.id}/comments`, alice.token)).body.me.owner).toBe(true);
    expect((await req("GET", `/room/${room.id}/comments`, eve.token)).status).toBe(403);
    expect((await req("GET", `/room/${room.id}/comments`, null)).status).toBe(401);
  });

  await test.step("bad comments are refused", async () => {
    const empty = randomUUID();
    const err = nextAbout(V, empty, "comment-error");
    V.send({ type: "comment", op: "add", roomId: room.id, id: empty, shapeId: "box", body: "   " });
    expect((await err())?.message).toBe("Write something first");
    const long = randomUUID();
    const err2 = nextAbout(V, long, "comment-error");
    V.send({ type: "comment", op: "add", roomId: room.id, id: long, shapeId: "box", body: "x".repeat(2001) });
    expect(await err2()).toBeTruthy();
    const nowhere = randomUUID();
    const err3 = nextAbout(V, nowhere, "comment-error");
    V.send({ type: "comment", op: "add", roomId: room.id, id: nowhere, shapeId: "no-such-shape", body: "hi" });
    expect((await err3())?.message).toBe("That shape isn't in this room");
    // Someone outside the room: not subscribed, so nothing happens at all.
    const outside = randomUUID();
    E.send({ type: "subscribe", roomId: room.id });
    await sleep(200);
    E.send({ type: "comment", op: "add", roomId: room.id, id: outside, shapeId: "box", body: "let me in" });
    await sleep(400);
    expect(storedComments(room.id).map((c) => c.id)).toEqual([thread, reply]);
    expect(A.inbox.some((m) => m.comment?.id === outside)).toBe(false);
  });

  await test.step("anyone in the room resolves and reopens a thread", async () => {
    const resolved = nextAbout(A, thread);
    V.send({ type: "comment", op: "resolve", roomId: room.id, id: thread, resolved: true });
    expect((await resolved())?.comment).toMatchObject({ resolved: true, resolvedBy: "vic" });
    const reopened = nextAbout(A, thread);
    B.send({ type: "comment", op: "resolve", roomId: room.id, id: thread, resolved: false });
    expect((await reopened())?.comment).toMatchObject({ resolved: false, resolvedBy: null });
    const err = nextAbout(B, reply, "comment-error");
    B.send({ type: "comment", op: "resolve", roomId: room.id, id: reply, resolved: true });
    expect(await err(), "replies aren't resolved on their own").toBeTruthy();
  });

  await test.step("@mentions: members only, unread until read, per person", async () => {
    const id = randomUUID();
    const seen = nextAbout(B, id);
    // Vic mentions Bob, Alice, himself and Eve (not in the room).
    V.send({
      type: "comment", op: "add", roomId: room.id, id, shapeId: "box",
      body: "@bob @alice what do you think?", mentions: [bob.userId, alice.userId, vic.userId, eve.userId, 42],
    });
    const got = (await seen())?.comment;
    expect(got.mentions.map((m: any) => m.username).sort(), "only other members").toEqual(["alice", "bob"]);

    const load = async (u: typeof bob) => (await req("GET", `/room/${room.id}/comments`, u.token)).body;
    expect((await load(bob)).unread).toEqual([id]);
    expect((await load(vic)).unread, "not for the author").toEqual([]);
    expect((await load(bob)).people.map((p: any) => p.username).sort()).toEqual(["alice", "bob", "vic"]);

    const read = await req("POST", `/room/${room.id}/mentions/read`, bob.token, { commentIds: [id] });
    expect(read.status).toBe(200);
    expect(read.body.unread).toEqual([]);
    expect((await load(bob)).unread).toEqual([]);
    expect((await load(alice)).unread, "alice hasn't read hers").toEqual([id]);
    expect((await req("POST", `/room/${room.id}/mentions/read`, alice.token, {})).body.unread).toEqual([]);
    expect((await req("POST", `/room/${room.id}/mentions/read`, eve.token, {})).status).toBe(403);
    expect((await req("POST", `/room/${room.id}/mentions/read`, bob.token, { commentIds: "x" })).status).toBe(400);

    const gone = nextAbout(A, id, "comment-deleted");
    V.send({ type: "comment", op: "delete", roomId: room.id, id });
    expect(await gone(), "a comment with mentions can be deleted").toBeTruthy();
  });

  await test.step("only its author or the owner deletes a comment; a thread takes its replies", async () => {
    const err = nextAbout(B, thread, "comment-error");
    B.send({ type: "comment", op: "delete", roomId: room.id, id: thread });
    expect((await err())?.message).toMatch(/author or the room's owner/);
    const mine = nextAbout(A, reply, "comment-deleted");
    B.send({ type: "comment", op: "delete", roomId: room.id, id: reply });
    expect(await mine(), "bob deletes his own reply").toBeTruthy();

    const again = randomUUID();
    B.send({ type: "comment", op: "add", roomId: room.id, id: again, parentId: thread, body: "One more" });
    await waitFor(() => A.inbox.find((m) => m.comment?.id === again));
    const gone = nextAbout(V, thread, "comment-deleted");
    A.send({ type: "comment", op: "delete", roomId: room.id, id: thread });
    expect(await gone(), "the owner deletes vic's thread").toBeTruthy();
    expect(storedComments(room.id)).toEqual([]);
  });

  await test.step("deleting the room takes its comments with it", async () => {
    const id = randomUUID();
    A.send({ type: "comment", op: "add", roomId: room.id, id, shapeId: "box", body: "bye" });
    await waitFor(() => A.inbox.find((m) => m.comment?.id === id));
    expect((await req("DELETE", `/room/${room.id}/delete`, alice.token)).status).toBe(200);
    expect(storedComments(room.id)).toEqual([]);
  });

  [A, B, V, E].forEach((l) => l.ws.close());
});
