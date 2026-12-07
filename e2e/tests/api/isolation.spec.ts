import { expect, test } from "@playwright/test";
import { connect, connectionStays, createRoom, req, signup, sleep, waitFor } from "../../lib/api";

test("someone outside a room can't see, write to or break it", async () => {
  const [alice, bob, mallory] = await Promise.all(["alice", "bob", "mallory"].map((n) => signup(n)));
  const room = await createRoom(alice.token);
  await req("POST", "/room/join", bob.token, { code: room.shareCode });
  await req("POST", `/room/${room.id}/requests/${bob.userId}/approve`, alice.token);

  await test.step("the share code doesn't leak over HTTP", async () => {
    const leak = await req("GET", `/chats/${room.slug}`, mallory.token);
    // "Not found", so outsiders can't even confirm the room exists.
    expect(leak.status).toBe(404);
    expect(JSON.stringify(leak.body ?? {})).not.toContain(room.shareCode);
  });

  const A = await connect(alice.token);
  const Bo = await connect(bob.token);
  const M = await connect(mallory.token);
  await test.step("a non-member can't subscribe or watch live drawing", async () => {
    A.send({ type: "subscribe", roomId: room.id });
    Bo.send({ type: "subscribe", roomId: room.id });
    M.send({ type: "subscribe", roomId: room.id });
    expect(await waitFor(() => M.inbox.find((m) => m.type === "subscribe-error"))).toBeTruthy();
    await waitFor(() => Bo.inbox.find((m) => m.type === "subscribed"));
    const shape = { id: "alice-shape", function: "draw", shape: { type: "rect", x: 1, y: 1, width: 5, height: 5 }, timestamp: Date.now() };
    A.send({ type: "chat", roomId: room.id, message: JSON.stringify(shape) });
    expect(await waitFor(() => Bo.inbox.find((m) => m.type === "broadcasted")), "the member sees it").toBeTruthy();
    expect(M.inbox.some((m) => m.type === "broadcasted"), "the outsider doesn't").toBe(false);
  });

  await test.step("an unsubscribed connection can't draw or erase", async () => {
    const M2 = await connect(mallory.token);
    const vandal = { id: "mallory-shape", function: "draw", shape: { type: "rect", x: 9, y: 9, width: 9, height: 9 }, timestamp: Date.now() };
    M2.send({ type: "chat", roomId: room.id, message: JSON.stringify(vandal) });
    M2.send({ type: "chat", roomId: room.id, message: JSON.stringify({ id: "alice-shape", function: "erase", timestamp: Date.now() }) });
    await sleep(500);
    const msgs = (await req("GET", `/room/${room.id}`, alice.token)).body.messages;
    expect(msgs.some((m: any) => m.shapeId === "mallory-shape")).toBe(false);
    expect(msgs.find((m: any) => m.shapeId === "alice-shape")?.erased).toBeFalsy();

    await test.step("malformed frames don't take the server down", async () => {
      M2.send("this is not json");
      M2.send(JSON.stringify(null));
      M2.send({ type: "subscribe", roomId: "abc" });
      M2.send({ type: "laser", roomId: room.id, points: "nope" });
      await sleep(500);
      expect(await connectionStays(alice.token)).toBe(true);
    });
    M2.ws.close();
  });

  for (const c of [A, Bo, M]) c.ws.close();
});
