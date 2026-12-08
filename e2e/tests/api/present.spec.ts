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

test("present: the presenter hears who follows along and who stepped out; nobody else does", async () => {
  const [alice, bob, carol, eve] = await Promise.all([signup("alice"), signup("bob"), signup("carol"), signup("eve")]);
  const room = await createRoom(alice.token);
  for (const u of [bob, carol]) {
    await req("POST", "/room/join", u.token, { code: room.shareCode });
    await req("POST", `/room/${room.id}/requests/${u.userId}/approve`, alice.token);
  }
  const [A, B, C, E] = await Promise.all([alice, bob, carol, eve].map((u) => connect(u.token)));
  for (const l of [A, B, C]) await join(l, room.id);
  const audience = (l: Live) => [...l.inbox].reverse().find((m) => m.type === "audience");
  const names = (people: { username: string }[]) => people.map((p) => p.username);

  await test.step("a new presentation starts with nobody's answer", async () => {
    A.send({ type: "present", roomId: room.id, frameId: "f1" });
    expect(await waitFor(() => audience(A))).toMatchObject({ roomId: room.id, following: [], away: [] });
  });

  await test.step("answers come in: following, or stepped out", async () => {
    B.send({ type: "watching", roomId: room.id, on: true });
    await waitFor(() => audience(A)?.following.length === 1);
    C.send({ type: "watching", roomId: room.id, on: false });
    const a = await waitFor(() => audience(A)?.away.length === 1 && audience(A));
    expect(names(a.following)).toEqual([bob.username]);
    expect(names(a.away)).toEqual([carol.username]);
    expect(a.following[0].connId).toEqual(expect.any(String));
    C.send({ type: "watching", roomId: room.id, on: true });
    expect(names((await waitFor(() => audience(A)?.following.length === 2 && audience(A))).following)).toEqual(
      [bob.username, carol.username].sort((x, y) => x.localeCompare(y))
    );
  });

  await test.step("only the presenter hears it; strangers, bad values and the presenter's own are ignored", async () => {
    expect(audience(B)).toBeUndefined();
    expect(audience(C)).toBeUndefined();
    const before = A.inbox.length;
    E.send({ type: "watching", roomId: room.id, on: false }); // not in the room
    B.send({ type: "watching", roomId: room.id, on: "yes" });
    A.send({ type: "watching", roomId: room.id, on: false });
    B.send({ type: "watching", roomId: room.id, on: true }); // no change
    await sleep(400);
    expect(A.inbox.slice(before).filter((m) => m.type === "audience")).toEqual([]);
  });

  await test.step("moving on keeps it; someone leaving drops off it", async () => {
    A.send({ type: "present", roomId: room.id, frameId: "f2" });
    await waitFor(() => latest(B)?.presenter?.frameId === "f2");
    const before = A.inbox.length;
    C.send({ type: "unsubscribe", roomId: room.id });
    const a = await waitFor(() => A.inbox.slice(before).find((m) => m.type === "audience"));
    expect(names(a.following)).toEqual([bob.username]);
  });

  await test.step("a new presenter starts afresh, and hears it", async () => {
    B.send({ type: "present", roomId: room.id, frameId: "f1" });
    expect(await waitFor(() => audience(B))).toMatchObject({ following: [], away: [] });
    A.send({ type: "watching", roomId: room.id, on: true });
    expect(names((await waitFor(() => audience(B)?.following.length === 1 && audience(B))).following)).toEqual([alice.username]);
  });
  for (const l of [A, B, C, E]) l.ws.close();
});
