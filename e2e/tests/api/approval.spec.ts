import { expect, test } from "@playwright/test";
import { connect, createRoom, req, signup, sleep, waitFor } from "../../lib/api";

test("joining a room needs the owner's approval, and removal cuts access live", async () => {
  test.setTimeout(90_000);
  const [alice, bob, carol, dave] = await Promise.all(["alice", "bob", "carol", "dave"].map((n) => signup(n)));
  const room = await createRoom(alice.token);
  const A = await connect(alice.token);
  A.send({ type: "subscribe", roomId: room.id });
  expect(await waitFor(() => A.inbox.find((m) => m.type === "subscribed")), "owner subscribes").toBeTruthy();

  const Bw = await test.step("a share code only requests to join", async () => {
    const j = await req("POST", "/room/join", bob.token, { code: room.shareCode });
    expect(j.body?.status).toBe("pending");
    expect((await req("POST", "/room/join", bob.token, { code: room.shareCode })).body?.status, "asking twice").toBe("pending");
    expect((await req("POST", "/room/join", alice.token, { code: room.shareCode })).status, "owner joining").toBe(400);
    expect((await req("GET", `/room/${room.id}`, bob.token)).status, "pending can't read").toBe(403);
    const bobRooms = (await req("GET", "/rooms", bob.token)).body.rooms;
    expect(bobRooms.find((r: any) => r.id === room.id)?.status).toBe("pending");
    const aliceRooms = (await req("GET", "/rooms", alice.token)).body.rooms;
    expect(aliceRooms.find((r: any) => r.id === room.id)?.pendingCount).toBe(1);

    const Bw = await connect(bob.token);
    Bw.send({ type: "subscribe", roomId: room.id });
    expect(await waitFor(() => Bw.inbox.find((m) => m.type === "subscribe-pending")), "requester waits").toBeTruthy();
    const live = await waitFor(() =>
      A.inbox.find((m) => m.type === "join-requests" && m.requests.some((r: any) => r.username === "bob"))
    );
    expect(live, "owner is told live").toBeTruthy();
    expect((await req("POST", `/room/${room.id}/requests/${bob.userId}/approve`, carol.token)).status, "non-owner approves").toBe(404);
    expect((await req("GET", `/room/${room.id}/members`, bob.token)).status, "non-owner lists members").toBe(404);
    return Bw;
  });

  await test.step("approving lets the waiting requester in", async () => {
    expect((await req("POST", `/room/${room.id}/requests/${bob.userId}/approve`, alice.token)).status).toBe(200);
    expect(await waitFor(() => Bw.inbox.find((m) => m.type === "subscribed")), "admitted live").toBeTruthy();
    expect((await req("GET", `/room/${room.id}`, bob.token)).status).toBe(200);
    const cleared = await waitFor(() => A.inbox.filter((m) => m.type === "join-requests").at(-1)?.requests.length === 0);
    expect(cleared, "owner's request list clears").toBeTruthy();
  });

  await test.step("denying turns the requester away, with a cooldown", async () => {
    await req("POST", "/room/join", carol.token, { code: room.shareCode });
    const Cw = await connect(carol.token);
    Cw.send({ type: "subscribe", roomId: room.id });
    await waitFor(() => Cw.inbox.find((m) => m.type === "subscribe-pending"));
    expect((await req("POST", `/room/${room.id}/requests/${carol.userId}/deny`, alice.token)).status).toBe(200);
    expect(await waitFor(() => Cw.inbox.find((m) => m.type === "subscribe-error")), "turned away live").toBeTruthy();
    expect((await req("POST", "/room/join", carol.token, { code: room.shareCode })).status, "asking again").toBe(429);
    expect((await req("GET", "/rooms", carol.token)).body.rooms.some((r: any) => r.id === room.id)).toBe(false);
    expect((await req("POST", `/room/${room.id}/leave`, carol.token)).status, "leaving to dodge the cooldown").toBe(404);
  });

  await test.step("removing a member cuts their live connection", async () => {
    const before = (await req("GET", `/room/${room.id}`, alice.token)).body.messages.length;
    expect((await req("DELETE", `/room/${room.id}/members/${bob.userId}`, alice.token)).status).toBe(200);
    const revoked = await waitFor(() => Bw.closeCode === 4003 && Bw.inbox.some((m) => m.type === "access-revoked"));
    expect(revoked, "socket revoked and closed with 4003").toBeTruthy();
    expect((await req("GET", `/room/${room.id}`, bob.token)).status).toBe(403);

    const B2 = await connect(bob.token);
    B2.send({
      type: "chat",
      roomId: room.id,
      message: JSON.stringify({ id: "x", function: "draw", shape: { type: "rect", x: 0, y: 0, width: 1, height: 1 }, timestamp: 1 }),
    });
    B2.send({ type: "subscribe", roomId: room.id });
    expect(await waitFor(() => B2.inbox.find((m) => m.type === "subscribe-error")), "re-subscribe refused").toBeTruthy();
    await sleep(300);
    expect((await req("GET", `/room/${room.id}`, alice.token)).body.messages.length, "write ignored").toBe(before);
    B2.ws.close();
  });

  await test.step("resetting the share code retires the old one", async () => {
    const reset = await req("POST", `/room/${room.id}/share-code/reset`, alice.token);
    expect(reset.status).toBe(200);
    expect(reset.body.shareCode).not.toBe(room.shareCode);
    expect((await req("POST", "/room/join", dave.token, { code: room.shareCode })).status, "old code").toBe(404);
    expect((await req("POST", "/room/join", dave.token, { code: reset.body.shareCode.toLowerCase() })).body?.status).toBe("pending");
    expect((await req("POST", `/room/${room.id}/share-code/reset`, bob.token)).status, "non-owner resets").toBe(404);
    const members = (await req("GET", `/room/${room.id}/members`, alice.token)).body.members;
    expect(members.map((m: any) => [m.username, m.status])).toEqual([["dave", "pending"]]);
  });

  A.ws.close();
});
