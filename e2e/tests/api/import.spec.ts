import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { req, signup } from "../../lib/api";
import { sql, storedShapes } from "../../lib/db";

// Sharing a local board: POST /rooms/import makes a room with its shapes.

const name = () => "s" + randomUUID().slice(0, 12);
const rect = (id: string, extra: object = {}) => ({
  id,
  function: "move",
  shape: { type: "rect", x: 1, y: 2, width: 30, height: 40 },
  color: "#FFFFFF",
  strokeWidth: 2,
  timestamp: 1,
  ...extra,
});
const post = (token: string | null, body: unknown) => req("POST", "/rooms/import", token, body);
const roomsNamed = (n: string) => Number(sql(`select count(*) from "Room" where slug='${n}'`));

test("import: makes a room the caller owns, with every shape, in order", async () => {
  const user = await signup("ann");
  const shapes = [
    rect("a", { junk: "<script>", userId: "someone", shape: { type: "rect", x: 1, y: 2, width: 3, height: 4, label: "hi", evil: 1 } }),
    { id: "b", shape: { type: "pencil", points: [{ x: 1, y: 1, p: 9 }, { x: 5, y: 5 }], highlight: true }, timestamp: 2, z: 3, group: "g" },
    { id: "c", shape: { type: "line", x: 0, y: 0, x2: 9, y2: 9, startBind: "a", arrowEnd: true }, timestamp: 3 },
    { id: "d", shape: { type: "text", x: 0, y: 0, text: "héllo", fontSize: 20 }, timestamp: 4 },
    { id: "e", shape: { type: "ellipse", x: 0, y: 0, rx: 4, ry: 5 }, fill: "rough", fillColor: "#FF6B6B", timestamp: 5 },
  ];
  const n = name();
  const res = await post(user.token, { name: n, shapes });
  expect(res.status).toBe(201);
  expect(res.body.room).toEqual({ id: expect.any(Number), slug: n, shareCode: expect.any(String), viewCode: expect.any(String) });
  const stored = storedShapes(res.body.room.id);
  expect(stored.map((s) => s.id)).toEqual(["a", "b", "c", "d", "e"]);
  expect(stored.every((s) => s.function === "draw")).toBe(true);
  // Only what a shape has: anything else is dropped.
  expect(stored[0]).toEqual({
    id: "a", function: "draw", color: "#FFFFFF", strokeWidth: 2, timestamp: 1,
    shape: { type: "rect", x: 1, y: 2, width: 3, height: 4, label: "hi" },
  });
  expect(stored[1]!.shape.points[0]).toEqual({ x: 1, y: 1 });

  const mine = await req("GET", "/rooms", user.token);
  expect(mine.body.rooms.find((r: { id: number }) => r.id === res.body.room.id)).toMatchObject({ isOwner: true });
  const outsider = await signup("eve");
  expect((await req("GET", `/room/${res.body.room.id}/shapes`, outsider.token)).status).toBe(403);
});

test("import: bad boards are refused, and no room is left behind", async () => {
  const user = await signup("ann");
  const n = name();
  const bad: [string, unknown][] = [
    ["no shapes", undefined],
    ["not a shape", [{ id: "a" }]],
    ["unknown type", [rect("a", { shape: { type: "script", x: 0, y: 0 } })]],
    ["null coordinate", [rect("a", { shape: { type: "rect", x: null, y: 0, width: 1, height: 1 } })]],
    ["text for a number", [rect("a", { shape: { type: "rect", x: "1", y: 0, width: 1, height: 1 } })]],
    ["huge number", [rect("a", { shape: { type: "rect", x: 1e300, y: 0, width: 1, height: 1 } })]],
    ["colour that isn't one", [rect("a", { color: "url(https://example.com)" })]],
    ["bad image id", [rect("a", { shape: { type: "rect", kind: "image", imageId: "../x", x: 0, y: 0, width: 1, height: 1 } })]],
    ["empty stroke", [rect("a", { shape: { type: "pencil", points: [] } })]],
    ["same id twice", [rect("a"), rect("a")]],
    ["one bad among good", [rect("a"), rect("b", { strokeWidth: -1 })]],
    ["too many", Array.from({ length: 5001 }, (_, i) => rect(String(i)))],
  ];
  for (const [why, shapes] of bad) {
    const res = await post(user.token, { name: n, shapes });
    expect(res.status, why).toBe(400);
    expect(res.body.message, why).toEqual(expect.any(String));
  }
  expect((await post(user.token, { name: "ab", shapes: [rect("a")] })).status).toBe(400);
  expect(roomsNamed(n)).toBe(0);
});

test("import: size limits, a taken name, and no access without signing in", async () => {
  const user = await signup("ann");
  const n = name();
  const text = (length: number) => ({ id: randomUUID(), shape: { type: "text", x: 0, y: 0, fontSize: 9, text: "x".repeat(length) }, timestamp: 1 });
  // Over 100 KB, the limit everywhere else, is fine here.
  const big = await post(user.token, { name: n, shapes: Array.from({ length: 40 }, () => text(90_000)) });
  expect(big.status).toBe(201);
  expect((await post(user.token, { name: name(), shapes: Array.from({ length: 60 }, () => text(99_000)) })).status).toBe(413);
  const points = Array.from({ length: 50_000 }, () => ({ x: 123.456789012345, y: 123.456789012345 }));
  expect((await post(user.token, { name: name(), shapes: [rect("p", { shape: { type: "pencil", points } })] })).status).toBe(413);

  const taken = await post(user.token, { name: n, shapes: [rect("a")] });
  expect(taken).toMatchObject({ status: 409, body: { message: "Room name already exists" } });

  const n2 = name();
  expect((await post(null, { name: n2, shapes: [rect("a")] })).status).toBe(401);
  expect((await post("nonsense", { name: n2, shapes: [rect("a")] })).status).toBe(401);
  expect(roomsNamed(n2)).toBe(0);
});

test("import: ten boards an hour; refused tries don't use them up", async () => {
  const user = await signup("ann");
  for (let i = 0; i < 5; i++) expect((await post(user.token, { name: "x", shapes: [] })).status).toBe(400);
  for (let i = 0; i < 10; i++) expect((await post(user.token, { name: name(), shapes: [rect("a")] })).status).toBe(201);
  const over = await post(user.token, { name: name(), shapes: [rect("a")] });
  expect(over.status).toBe(429);
  expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
});
