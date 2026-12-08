import { expect, test } from "@playwright/test";
import { connect, createRoom, req, signup, sleep, waitFor, type Live } from "../../lib/api";

async function join(live: Live, roomId: number) {
  live.send({ type: "subscribe", roomId });
  await waitFor(() => live.inbox.find((m) => m.type === "subscribed"));
}
/** The latest presenter message this connection got. */
const latest = (live: Live) => [...live.inbox].reverse().find((m) => m.type === "presenter");

test("present: one presenter per room, relayed to everyone, ended by stop or leaving", async () => {
  const [alice, vic, eve] = await Promise.all([signup("alice"), signup("vic"), signup("eve")]);
  const room = await createRoom(alice.token);
  // Vic may only view: presenting changes nothing, so viewers may present.
  const codes = (await req("GET", "/rooms", alice.token)).body.rooms[0];
  await req("POST", "/room/join", vic.token, { code: codes.viewCode });
  await req("POST", `/room/${room.id}/requests/${vic.userId}/approve`, alice.token);
  const [A, V, E] = await Promise.all([connect(alice.token), connect(vic.token), connect(eve.token)]);
  await join(A, room.id);
  await join(V, room.id);

  await test.step("a viewer presents; everyone hears it, the presenter as `self`", async () => {
    V.send({ type: "present", roomId: room.id, frameId: "f1" });
    const toAlice = await waitFor(() => latest(A));
    expect(toAlice.presenter).toMatchObject({ userId: vic.userId, username: vic.username, frameId: "f1", self: false });
    expect((await waitFor(() => latest(V)))?.presenter.self).toBe(true);
  });

  await test.step("bad ids, strangers and others' stops are ignored", async () => {
    const before = A.inbox.length;
    V.send({ type: "present", roomId: room.id, frameId: "x".repeat(101) });
    V.send({ type: "present", roomId: room.id, frameId: 7 });
    A.send({ type: "present", roomId: room.id, frameId: null }); // not Alice's to stop
    E.send({ type: "present", roomId: room.id, frameId: "evil" }); // not in the room
    await sleep(400);
    expect(A.inbox.slice(before).filter((m) => m.type === "presenter")).toEqual([]);
  });

  await test.step("someone joining later hears who's presenting, and where", async () => {
    const A2 = await connect(alice.token);
    await join(A2, room.id);
    A2.send({ type: "presence-request", roomId: room.id });
    expect((await waitFor(() => latest(A2)))?.presenter).toMatchObject({ username: vic.username, frameId: "f1" });
    A2.ws.close();
  });

  await test.step("moving on, taking over, stopping", async () => {
    V.send({ type: "present", roomId: room.id, frameId: "f2" });
    await waitFor(() => latest(A)?.presenter?.frameId === "f2");
    A.send({ type: "present", roomId: room.id, frameId: "f9" });
    expect((await waitFor(() => latest(V)?.presenter?.userId === alice.userId && latest(V)))?.presenter.frameId).toBe("f9");
    A.send({ type: "present", roomId: room.id, frameId: null });
    expect(await waitFor(() => latest(V)?.presenter === null)).toBe(true);
  });

  await test.step("a presenter who leaves ends it for everyone", async () => {
    V.send({ type: "present", roomId: room.id, frameId: "f3" });
    await waitFor(() => latest(A)?.presenter?.frameId === "f3");
    V.send({ type: "unsubscribe", roomId: room.id });
    expect(await waitFor(() => latest(A)?.presenter === null)).toBe(true);
  });
  for (const l of [A, V, E]) l.ws.close();
});
