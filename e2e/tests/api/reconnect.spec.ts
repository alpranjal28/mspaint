import { expect, test } from "@playwright/test";
import { connect, createRoom, signup, sleep, waitFor } from "../../lib/api";
import { rowCount } from "../../lib/db";

test("the live server answers heartbeats and ignores a re-sent draw", async () => {
  const user = await signup("artist");
  const room = await createRoom(user.token);
  const A = await connect(user.token);
  const B = await connect(user.token);
  for (const c of [A, B]) c.send({ type: "subscribe", roomId: room.id });
  await waitFor(() => A.inbox.some((m) => m.type === "subscribed") && B.inbox.some((m) => m.type === "subscribed"));

  A.send({ type: "ping" });
  expect(await waitFor(() => A.inbox.find((m) => m.type === "pong")), "pong").toBeTruthy();

  const draw = JSON.stringify({ id: "s1", function: "draw", shape: { type: "rect", x: 0, y: 0, width: 9, height: 9 }, timestamp: 1 });
  A.send({ type: "chat", roomId: room.id, message: draw });
  await waitFor(() => B.inbox.some((m) => m.type === "broadcasted"));
  // After a reconnect the client sends what it never saw confirmed: maybe again.
  A.send({ type: "chat", roomId: room.id, message: draw });
  expect(await waitFor(() => A.inbox.filter((m) => m.type === "broadcasted").length === 2), "confirmed to the sender").toBeTruthy();
  await sleep(300);
  expect(rowCount(room.id), "stored once").toBe(1);
  expect(B.inbox.filter((m) => m.type === "broadcasted").length, "others see it once").toBe(1);

  await test.step("redo after undo still re-draws the same id", async () => {
    A.send({ type: "chat", roomId: room.id, message: JSON.stringify({ id: "s1", function: "erase", timestamp: 2 }) });
    await waitFor(() => B.inbox.filter((m) => m.type === "broadcasted").length === 2);
    A.send({ type: "chat", roomId: room.id, message: draw });
    expect(await waitFor(() => B.inbox.filter((m) => m.type === "broadcasted").length === 3), "redo reaches others").toBeTruthy();
  });

  A.ws.close();
  B.ws.close();
});
