import { expect, test } from "@playwright/test";
import { connect, createRoom, signup, waitFor } from "../../lib/api";
import { gotoCanvas, parkPointer, pixel, settled, signInContext, trackErrors } from "../../lib/canvas";
import { insertStoredShape, storedShapes } from "../../lib/db";

const N = 30;
/** N small solid squares in one group, on a 6×5 grid from (300, 300). */
function seed(roomId: number) {
  for (let i = 0; i < N; i++) {
    insertStoredShape(roomId, {
      id: `r${roomId}m${i}`,
      function: "draw",
      shape: { type: "rect", x: 300 + (i % 6) * 20, y: 300 + Math.floor(i / 6) * 20, width: 14, height: 14 },
      color: "#FFD43B",
      fill: "solid",
      fillColor: "#FFD43B",
      strokeWidth: 2,
      group: "g1",
      timestamp: i + 1,
    });
  }
}

const isMove = (text: string) => text.includes('"function":"move"');

test("dragging a big group sends batched moves, and everyone ends up with the final positions", async ({ page }) => {
  const errors = trackErrors(page);
  const user = await signup("artist");
  const room = await createRoom(user.token);
  seed(room.id);

  // Someone else in the room, watching what arrives.
  const other = await connect(user.token);
  other.send({ type: "subscribe", roomId: room.id });
  await waitFor(() => other.inbox.some((m) => m.type === "subscribed"));

  let moves = 0;
  page.on("websocket", (ws) => ws.on("framesent", (f) => typeof f.payload === "string" && isMove(f.payload) && moves++));
  await signInContext(page.context(), user);
  await gotoCanvas(page, room.id);
  await page.keyboard.press("v");

  const steps = 40;
  const started = Date.now();
  await page.mouse.move(307, 307);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) await page.mouse.move(307 + (100 * i) / steps, 307 + (50 * i) / steps);
  await page.mouse.up();
  const elapsed = Date.now() - started;
  await settled(page);

  await test.step("the drag's moves go in batches, not one per shape per pointer move", async () => {
    // At most one write per shape per batch (every 50 ms), plus the release.
    expect(moves).toBeLessThanOrEqual(N * (Math.ceil(elapsed / 50) + 2));
    expect(moves, "fewer than one per shape per step").toBeLessThan(N * steps);
  });

  await test.step("every shape is stored where it was dropped", async () => {
    // Moves are stored shortly after they're echoed (the server debounces them).
    const want = Array.from({ length: N }, (_, i) => ({ x: 400 + (i % 6) * 20, y: 350 + Math.floor(i / 6) * 20 }));
    await expect.poll(() => storedShapes(room.id).map((s) => ({ x: s.shape.x, y: s.shape.y }))).toEqual(want);
  });

  await test.step("the other person's last move of each shape is the final position", async () => {
    const last = new Map<string, any>();
    const done = await waitFor(() => {
      for (const m of other.inbox) {
        if (m.type !== "broadcasted") continue;
        const msg = JSON.parse(m.message);
        if (msg.function === "move") last.set(msg.id, msg.shape);
      }
      return last.size === N && [...last.values()].every((s) => s.x >= 400);
    });
    expect(done).toBeTruthy();
    expect(last.get(`r${room.id}m7`)).toMatchObject({ x: 420, y: 370 });
  });

  await test.step("a reload shows the group where it was dropped", async () => {
    await gotoCanvas(page, room.id);
    await parkPointer(page);
    const yellow = async (x: number, y: number) => {
      const [r, g, b] = await pixel(page, x, y);
      return r > b + 30 && g > b + 30;
    };
    expect(await yellow(407, 357), "new spot").toBe(true);
    expect(await yellow(307, 307), "old spot").toBe(false);
  });

  other.ws.close();
  expect(errors).toEqual([]);
});

test("resizing a big group saves every member's final size", async ({ page }) => {
  const user = await signup("artist");
  const room = await createRoom(user.token);
  seed(room.id);
  await signInContext(page.context(), user);
  await gotoCanvas(page, room.id);
  await page.keyboard.press("v");
  await page.mouse.click(307, 307);
  await settled(page);

  // The group spans 300..414 × 300..394; its corner handle is 10px out.
  const before = storedShapes(room.id);
  await page.mouse.move(424, 404);
  await page.mouse.down();
  for (let i = 1; i <= 30; i++) await page.mouse.move(424 + 3 * i, 404 + 2 * i);
  await page.mouse.up();
  await settled(page);

  await expect(async () => {
    const after = storedShapes(room.id);
    expect(after).toHaveLength(N);
    after.forEach((s, i) => {
      expect(s.shape.width, s.id).toBeGreaterThan(before[i]!.shape.width);
      expect(s.shape.height, s.id).toBeGreaterThan(before[i]!.shape.height);
    });
    // The far corner member moved out with the corner.
    expect(after[N - 1]!.shape.x).toBeGreaterThan(before[N - 1]!.shape.x);
  }).toPass();
});
