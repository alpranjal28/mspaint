import { expect, test } from "@playwright/test";
import { connect, createRoom, req, signup, sleep, waitFor, type Live } from "../../lib/api";

const rect = (id: string) =>
  JSON.stringify({ id, function: "draw", shape: { type: "rect", x: 0, y: 0, width: 40, height: 40 }, timestamp: Date.now() });

const shapeCount = async (roomId: number, token: string) =>
  (await req("GET", `/room/${roomId}`, token)).body.messages.length as number;

/** Subscribes and waits for the `subscribed` reply, which carries the role. */
async function subscribe(live: Live, roomId: number) {
  live.send({ type: "subscribe", roomId });
  return waitFor(() => live.inbox.find((m) => m.type === "subscribed" && m.roomId === roomId));
}

test("the view-only code admits viewers who can look but not draw", async () => {
  test.setTimeout(90_000);
  const [alice, vic, erin] = await Promise.all(["alice", "vic", "erin"].map((n) => signup(n)));
  const room = await createRoom(alice.token);

  const viewCode: string = await test.step("only the owner sees the view-only code", async () => {
    const own = (await req("GET", "/rooms", alice.token)).body.rooms.find((r: any) => r.id === room.id);
    expect(own.viewCode).toMatch(/^[A-Z0-9]+$/);
    expect(own.viewCode).not.toBe(room.shareCode);
    expect(own.role).toBe("editor");
    return own.viewCode;
  });

  await test.step("joining with it asks to view, and the owner approves as usual", async () => {
    const j = await req("POST", "/room/join", vic.token, { code: viewCode.toLowerCase() });
    expect(j.body).toMatchObject({ status: "pending", role: "viewer" });
    const members = (await req("GET", `/room/${room.id}/members`, alice.token)).body.members;
    expect(members.map((m: any) => [m.username, m.status, m.role])).toEqual([["vic", "pending", "viewer"]]);
    expect((await req("POST", `/room/${room.id}/requests/${vic.userId}/approve`, alice.token)).status).toBe(200);
    const vicRooms = (await req("GET", "/rooms", vic.token)).body.rooms;
    const seen = vicRooms.find((r: any) => r.id === room.id);
    expect(seen.role).toBe("viewer");
    expect(seen.viewCode, "members never see codes").toBeUndefined();
    expect(seen.shareCode).toBeUndefined();
  });

  const A = await connect(alice.token);
  const V = await connect(vic.token);
  await test.step("a viewer reads the room but their drawing is dropped", async () => {
    expect((await subscribe(A, room.id))?.role).toBe("editor");
    expect((await subscribe(V, room.id))?.role).toBe("viewer");
    expect((await req("GET", `/room/${room.id}`, vic.token)).status, "viewer reads over HTTP").toBe(200);

    V.send({ type: "chat", roomId: room.id, message: rect("v1") });
    A.send({ type: "chat", roomId: room.id, message: rect("a1") });
    expect(await waitFor(() => V.inbox.find((m) => m.type === "broadcasted")), "viewer sees the owner's shape").toBeTruthy();
    await sleep(400);
    expect(A.inbox.some((m) => m.type === "broadcasted" && String(m.message).includes('"v1"')), "nobody sees the viewer's").toBe(false);
    const ids = (await req("GET", `/room/${room.id}`, alice.token)).body.messages.map((m: any) => JSON.parse(m.message).id);
    expect(ids).toEqual(["a1"]);
  });

  await test.step("the viewer can still point: cursors and the laser pass", async () => {
    V.send({ type: "cursor", roomId: room.id, x: 10, y: 20 });
    expect(await waitFor(() => A.inbox.find((m) => m.type === "cursor" && m.username === "vic"))).toBeTruthy();
  });

  await test.step("the owner promotes and demotes them live", async () => {
    expect((await req("POST", `/room/${room.id}/members/${vic.userId}/role`, alice.token, { role: "editor" })).status).toBe(200);
    expect(await waitFor(() => V.inbox.find((m) => m.type === "role" && m.role === "editor"), 6000), "told live").toBeTruthy();
    V.send({ type: "chat", roomId: room.id, message: rect("v2") });
    expect(await waitFor(() => A.inbox.find((m) => m.type === "broadcasted" && String(m.message).includes('"v2"')))).toBeTruthy();

    expect((await req("POST", `/room/${room.id}/members/${vic.userId}/role`, alice.token, { role: "viewer" })).status).toBe(200);
    expect(await waitFor(() => V.inbox.find((m) => m.type === "role" && m.role === "viewer"), 6000)).toBeTruthy();
    const before = await shapeCount(room.id, alice.token);
    V.send({ type: "chat", roomId: room.id, message: rect("v3") });
    await sleep(400);
    expect(await shapeCount(room.id, alice.token), "dropped again").toBe(before);
  });

  await test.step("only the owner changes roles, and only to a known role", async () => {
    const url = `/room/${room.id}/members/${vic.userId}/role`;
    expect((await req("POST", url, vic.token, { role: "editor" })).status, "member").toBe(404);
    expect((await req("POST", url, alice.token, { role: "admin" })).status, "bad role").toBe(400);
    expect((await req("POST", `/room/${room.id}/members/${erin.userId}/role`, alice.token, { role: "editor" })).status, "not a member").toBe(404);
  });

  await test.step("asking again with the other code while pending switches the request", async () => {
    await req("POST", "/room/join", erin.token, { code: viewCode });
    const j = await req("POST", "/room/join", erin.token, { code: room.shareCode });
    expect(j.body).toMatchObject({ status: "pending", role: "editor" });
  });

  await test.step("resetting the view-only code retires the old one", async () => {
    expect((await req("POST", `/room/${room.id}/view-code/reset`, vic.token)).status, "non-owner").toBe(404);
    const reset = await req("POST", `/room/${room.id}/view-code/reset`, alice.token);
    expect(reset.status).toBe(200);
    expect(reset.body.viewCode).not.toBe(viewCode);
    const late = await signup("late");
    expect((await req("POST", "/room/join", late.token, { code: viewCode })).status, "old code").toBe(404);
    expect((await req("POST", "/room/join", late.token, { code: reset.body.viewCode })).body?.role).toBe("viewer");
  });

  A.ws.close();
  V.ws.close();
});
