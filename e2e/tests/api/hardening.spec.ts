import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { connect, createRoom, req, signup, waitFor, type TestUser } from "../../lib/api";
import { insertStoredShape, sql } from "../../lib/db";

const count = (table: string, roomId: number) => Number(sql(`select count(*) from "${table}" where "roomId"=${roomId}`));

/** A room with an owner, and someone at each stage of asking to join. */
async function cast() {
  const [owner, member, pending, denied, stranger] = await Promise.all(
    ["owner", "member", "pending", "denied", "stranger"].map((n) => signup(n))
  );
  const room = await createRoom(owner!.token);
  for (const u of [member, pending, denied]) await req("POST", "/room/join", u!.token, { code: room.shareCode });
  await req("POST", `/room/${room.id}/requests/${member!.userId}/approve`, owner!.token);
  await req("POST", `/room/${room.id}/requests/${denied!.userId}/deny`, owner!.token);
  return { room, owner: owner!, member: member!, pending: pending!, denied: denied!, stranger: stranger! };
}

test("room access: one rule on every route, member and owner", async () => {
  const { room, owner, member, pending, denied, stranger } = await cast();
  const id = room.id;
  const who: [string, TestUser][] = [
    ["owner", owner],
    ["member", member],
    ["pending", pending],
    ["denied", denied],
    ["stranger", stranger],
  ];

  await test.step("member routes: owner and approved members only (403 otherwise)", async () => {
    const routes: [string, string, unknown?][] = [
      ["GET", `/room/${id}`],
      ["GET", `/room/${id}/shapes`],
      ["GET", `/room/${id}/comments`],
      ["POST", `/room/${id}/mentions/read`, {}],
    ];
    for (const [method, path, body] of routes) {
      const got = Object.fromEntries(
        await Promise.all(who.map(async ([name, u]) => [name, (await req(method, path, u.token, body)).status]))
      );
      expect(got, `${method} ${path}`).toEqual({ owner: 200, member: 200, pending: 403, denied: 403, stranger: 403 });
    }
    // By name too: members only, and a 404 (names are guessable).
    for (const [name, u] of who) {
      const status = (await req("GET", `/chats/${room.slug}`, u.token)).status;
      expect(status, name).toBe(name === "owner" || name === "member" ? 200 : 404);
    }
  });

  await test.step("live: the same rule for subscribing", async () => {
    for (const [name, u] of who) {
      const live = await connect(u.token);
      live.send({ type: "subscribe", roomId: id });
      const answer = await waitFor(() => live.inbox.find((m) => String(m.type).startsWith("subscribe")));
      expect(answer?.type, name).toBe(
        name === "owner" || name === "member" ? "subscribed" : name === "pending" ? "subscribe-pending" : "subscribe-error"
      );
      live.ws.close();
    }
  });

  await test.step("owner routes: the owner only; members get a 404 like strangers", async () => {
    const routes: [string, string, unknown?][] = [
      ["GET", `/room/${id}/members`],
      ["POST", `/room/${id}/share-code/reset`],
      ["POST", `/room/${id}/view-code/reset`],
      ["POST", `/room/${id}/members/${member.userId}/role`, { role: "editor" }],
    ];
    for (const [method, path, body] of routes) {
      for (const [name, u] of who) {
        const status = (await req(method, path, u.token, body)).status;
        expect(status, `${name}: ${method} ${path}`).toBe(name === "owner" ? 200 : 404);
      }
    }
    expect((await req("DELETE", `/room/${id}/delete`, member.token)).status).toBe(404);
  });
});

test("route ids and bodies are checked before anything else runs", async () => {
  const { room, owner, member } = await cast();
  const bad = async (method: string, path: string, body?: unknown) => {
    const r = await req(method, path, owner.token, body);
    return [r.status, r.body.message];
  };
  for (const id of ["abc", "0", "-3", "1.5", "99999999999"]) {
    expect(await bad("GET", `/room/${id}`), id).toEqual([400, "Invalid room ID"]);
  }
  expect(await bad("GET", `/room/${room.id}/shapes?limit=0`)).toEqual([400, expect.stringMatching(/^limit: /)]);
  expect(await bad("GET", `/room/${room.id}?before=x`)).toEqual([400, expect.stringMatching(/^before: /)]);
  expect(await bad("DELETE", `/room/${room.id}/members/not-a-user`)).toEqual([400, "Invalid user ID"]);
  expect(await bad("POST", `/room/${room.id}/requests/${member.userId}/maybe`)).toEqual([400, "Decision must be approve or deny"]);
  expect(await bad("POST", `/room/${room.id}/members/${member.userId}/role`, { role: "admin" })).toEqual([
    400,
    "Role must be editor or viewer",
  ]);
  expect(await bad("POST", "/room/join", {})).toEqual([400, "Share code is required"]);
  expect(await bad("POST", `/room/${room.id}/mentions/read`, { commentIds: "all" })).toEqual([
    400,
    expect.stringMatching(/^commentIds: /),
  ]);
  // Still fine with good input.
  expect((await req("POST", `/room/${room.id}/members/${member.userId}/role`, owner.token, { role: "viewer" })).status).toBe(200);
});

test("GET /room/:roomId pages through every row, newest first", async () => {
  const owner = await signup("pager");
  const room = await createRoom(owner.token);
  for (let i = 0; i < 5; i++) {
    insertStoredShape(room.id, { id: `p${i}`, function: "draw", shape: { type: "rect", x: i, y: 0, width: 1, height: 1 } });
  }
  sql(`update "Chat" set erased = true where "roomId"=${room.id} and "shapeId"='p1'`);
  const ids: string[] = [];
  let before: number | null = null;
  let pages = 0;
  do {
    const r = await req("GET", `/room/${room.id}?limit=2${before ? `&before=${before}` : ""}`, owner.token);
    expect(r.status).toBe(200);
    expect(r.body.messages.length).toBeLessThanOrEqual(2);
    ids.push(...r.body.messages.map((m: { shapeId: string }) => m.shapeId));
    before = r.body.next;
    pages++;
  } while (before && pages < 10);
  expect(ids, "all of them, erased too, newest first").toEqual(["p4", "p3", "p2", "p1", "p0"]);
  expect(pages).toBe(3);
  // Without a limit: one page of up to 1000.
  const all = await req("GET", `/room/${room.id}`, owner.token);
  expect([all.body.messages.length, all.body.next]).toEqual([5, null]);
});

test("deletes cascade in the database: a room takes everything in it, a thread its replies", async () => {
  const { room, owner, member } = await cast();
  const A = await connect(owner.token);
  A.send({ type: "subscribe", roomId: room.id });
  await waitFor(() => A.inbox.find((m) => m.type === "subscribed"));
  insertStoredShape(room.id, { id: "s1", function: "draw", shape: { type: "rect", x: 0, y: 0, width: 9, height: 9 } });
  const comment = async (body: string, to: Record<string, unknown>) => {
    const id = randomUUID();
    A.send({ type: "comment", op: "add", roomId: room.id, id, body, mentions: [member.userId], ...to });
    expect(await waitFor(() => A.inbox.find((m) => m.comment?.id === id)), body).toBeTruthy();
    return id;
  };

  await test.step("deleting a thread takes its replies and every mention", async () => {
    const thread = await comment("Thread", { shapeId: "s1" });
    await comment("Reply", { parentId: thread });
    const kept = await comment("Another thread", { shapeId: "s1" });
    expect(count("CommentMention", room.id)).toBe(3);
    A.send({ type: "comment", op: "delete", roomId: room.id, id: thread });
    await waitFor(() => A.inbox.find((m) => m.type === "comment-deleted" && m.id === thread));
    expect(sql(`select string_agg(id, ',') from "Comment" where "roomId"=${room.id}`)).toBe(kept);
    expect(count("CommentMention", room.id)).toBe(1);
  });

  await test.step("deleting the room takes its members, shapes, comments and mentions", async () => {
    await comment("One more", { shapeId: "s1" });
    for (const t of ["RoomParticipant", "Chat", "Comment", "CommentMention"]) expect(count(t, room.id), t).toBeGreaterThan(0);
    expect((await req("DELETE", `/room/${room.id}/delete`, owner.token)).status).toBe(200);
    for (const t of ["RoomParticipant", "Chat", "Comment", "CommentMention"]) expect(count(t, room.id), t).toBe(0);
    expect(sql(`select count(*) from "Room" where id=${room.id}`)).toBe("0");
    // The people are untouched.
    expect(sql(`select count(*) from "User" where id in ('${owner.userId}','${member.userId}')`)).toBe("2");
  });
  A.ws.close();
});
