import { expect, test } from "@playwright/test";
import { connect, createRoom, req, signup, sleep, waitFor, type Live } from "../../lib/api";

async function join(live: Live, roomId: number) {
  live.send({ type: "subscribe", roomId });
  await waitFor(() => live.inbox.find((m) => m.type === "subscribed"));
}
/** The connId of `userId`'s connection, as `live` sees the room. */
async function connIdOf(live: Live, roomId: number, userId: string) {
  live.inbox.length = 0;
  live.send({ type: "presence-request", roomId });
  const list = await waitFor(() => live.inbox.find((m) => m.type === "presence"));
  return list.users.find((u: any) => u.userId === userId).connId as string;
}
/** The latest followers list this connection got. */
const latest = (live: Live) => [...live.inbox].reverse().find((m) => m.type === "followers");
const names = (live: Live) => (latest(live)?.users ?? []).map((u: any) => u.username);

test("follow: the one followed hears who follows them, by name", async () => {
  const [alice, bob, cat, eve] = await Promise.all([signup("alice"), signup("bob"), signup("cat"), signup("eve")]);
  const room = await createRoom(alice.token);
  for (const u of [bob, cat]) {
    await req("POST", "/room/join", u.token, { code: room.shareCode });
    await req("POST", `/room/${room.id}/requests/${u.userId}/approve`, alice.token);
  }
  const [A, B, C, E] = await Promise.all([alice, bob, cat, eve].map((u) => connect(u.token)));
  for (const l of [A, B, C]) await join(l, room.id);
  const aliceConn = await connIdOf(B, room.id, alice.userId);
  const bobConn = await connIdOf(A, room.id, bob.userId);

  await test.step("following someone tells them; a second follower is added, by name", async () => {
    B.send({ type: "follow", roomId: room.id, connId: aliceConn });
    await expect.poll(() => names(A)).toEqual([bob.username]);
    expect(latest(A).users[0].connId).toBe(bobConn);
    C.send({ type: "follow", roomId: room.id, connId: aliceConn });
    await expect.poll(() => names(A)).toEqual([bob.username, cat.username].sort());
    expect(B.inbox.filter((m) => m.type === "followers")).toEqual([]); // only Alice hears
  });

  await test.step("following yourself, someone not here, bad ids and outsiders count for nothing", async () => {
    const before = A.inbox.length;
    A.send({ type: "follow", roomId: room.id, connId: aliceConn });
    A.send({ type: "follow", roomId: room.id, connId: 7 });
    A.send({ type: "follow", roomId: room.id, connId: "x".repeat(101) });
    E.send({ type: "follow", roomId: room.id, connId: aliceConn }); // not in the room
    B.send({ type: "follow", roomId: room.id, connId: aliceConn }); // no change
    await sleep(400);
    expect(A.inbox.slice(before).filter((m) => m.type === "followers")).toEqual([]);
  });

  await test.step("switching to someone else tells both", async () => {
    C.send({ type: "follow", roomId: room.id, connId: bobConn });
    await expect.poll(() => names(A)).toEqual([bob.username]);
    await expect.poll(() => names(B)).toEqual([cat.username]);
  });

  await test.step("stopping, and leaving, take them off the list", async () => {
    B.send({ type: "follow", roomId: room.id, connId: null });
    await expect.poll(() => names(A)).toEqual([]);
    C.ws.close();
    await expect.poll(() => names(B)).toEqual([]);
  });

  for (const l of [A, B, E]) l.ws.close();
});
