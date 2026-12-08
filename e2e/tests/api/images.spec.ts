import { expect, test } from "@playwright/test";
import { connect, createRoom, req, signup, waitFor } from "../../lib/api";
import { API_URL } from "../../lib/env";
import { sql } from "../../lib/db";
import { makePng } from "../../lib/png";

/** Sends bytes as an image upload. */
async function upload(roomId: number, token: string, bytes: Buffer, type = "image/png") {
  const r = await fetch(`${API_URL}/room/${roomId}/images`, {
    method: "POST",
    headers: { Authorization: token, "content-type": type },
    body: bytes,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

async function download(roomId: number, imageId: string, token: string) {
  const r = await fetch(`${API_URL}/room/${roomId}/images/${imageId}`, { headers: { Authorization: token } });
  return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) };
}

/** Headers of the other formats: enough for the server, which reads only the header. */
const gif = () => Buffer.concat([Buffer.from("GIF89a"), Buffer.from([0x40, 0x01, 0xc8, 0x00]), Buffer.alloc(30)]);
const jpeg = () =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.alloc(14),
    Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x01, 0x90]), // 400 x 300
    Buffer.alloc(16),
  ]);
const webp = () => {
  const b = Buffer.alloc(40);
  b.write("RIFF", 0, "latin1");
  b.write("WEBP", 8, "latin1");
  b.write("VP8X", 12, "latin1");
  b.writeUIntLE(639, 24, 3); // width - 1
  b.writeUIntLE(479, 27, 3); // height - 1
  return b;
};

test("images: editors upload, members read, the bytes decide what it is", async () => {
  const [alice, vic, eve] = await Promise.all([signup("alice"), signup("vic"), signup("eve")]);
  const room = await createRoom(alice.token);
  const other = await createRoom(alice.token);
  const viewCode = (await req("GET", "/rooms", alice.token)).body.rooms.find((r: { id: number }) => r.id === room.id).viewCode;
  await req("POST", "/room/join", vic.token, { code: viewCode });
  await req("POST", `/room/${room.id}/requests/${vic.userId}/approve`, alice.token);
  const png = makePng(120, 80);

  const stored = await upload(room.id, alice.token, png, "application/octet-stream");
  await test.step("an upload is read for what it is (not what it claims), size included", async () => {
    expect(stored.status).toBe(201);
    expect(stored.body).toMatchObject({ mime: "image/png", width: 120, height: 80 });
    for (const [bytes, mime, w, h] of [
      [gif(), "image/gif", 320, 200],
      [jpeg(), "image/jpeg", 400, 300],
      [webp(), "image/webp", 640, 480],
    ] as const) {
      expect((await upload(room.id, alice.token, bytes)).body, mime).toMatchObject({ mime, width: w, height: h });
    }
  });

  await test.step("members read it back exactly, typed and cached; others can't", async () => {
    const got = await download(room.id, stored.body.id, vic.token);
    expect(got.status).toBe(200);
    expect(got.bytes.equals(png)).toBe(true);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect(got.headers.get("x-content-type-options")).toBe("nosniff");
    expect(got.headers.get("cache-control")).toContain("immutable");
    expect((await download(room.id, stored.body.id, eve.token)).status, "not a member").toBe(403);
    expect((await download(other.id, stored.body.id, alice.token)).status, "another room").toBe(404);
    expect((await download(room.id, "not-an-id", alice.token)).status).toBe(400);
  });

  await test.step("refused: viewers, strangers, non-images, SVG, too big", async () => {
    expect(await upload(room.id, vic.token, png)).toEqual({ status: 403, body: { message: "Viewers can't add images" } });
    expect((await upload(room.id, eve.token, png)).status).toBe(403);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    for (const bytes of [svg, Buffer.from("<html><body>hi</body></html>"), Buffer.alloc(0), png.subarray(0, 20)]) {
      expect((await upload(room.id, alice.token, bytes, "image/png")).status).toBe(415);
    }
    const huge = Buffer.alloc(3 * 1024 * 1024 + 1);
    png.copy(huge);
    expect(await upload(room.id, alice.token, huge)).toEqual({ status: 413, body: { message: "Images can be at most 3 MB" } });
    // A small file that would unpack to a huge bitmap.
    const wide = Buffer.from(png);
    wide.writeUInt32BE(9_000, 16); // over 8192 a side
    expect((await upload(room.id, alice.token, wide)).body.message).toBe("That image has too many pixels");
  });

  await test.step("a room holds at most 50 MB of images", async () => {
    // One row that says it's (almost) the room's whole allowance.
    sql(
      `insert into "Image" (id, "roomId", "userId", mime, size, width, height, data)
       values (gen_random_uuid(), ${room.id}, '${alice.userId}', 'image/png', ${50 * 1024 * 1024 - 100}, 1, 1, '\\x00')`
    );
    expect(await upload(room.id, alice.token, png)).toEqual({
      status: 413,
      body: { message: "This room has no space left for images" },
    });
    sql(`delete from "Image" where "roomId"=${room.id} and width=1`);
  });

  await test.step("deleting the room takes its images", async () => {
    expect(Number(sql(`select count(*) from "Image" where "roomId"=${room.id}`))).toBe(4);
    await req("DELETE", `/room/${room.id}/delete`, alice.token);
    expect(Number(sql(`select count(*) from "Image" where "roomId"=${room.id}`))).toBe(0);
  });
});

test("images nobody uses are cleaned up after a day; used ones stay", async () => {
  const alice = await signup("alice");
  const room = await createRoom(alice.token);
  const [used, erased, unused, recent] = await Promise.all(
    [1, 2, 3, 4].map(async (i) => (await upload(room.id, alice.token, makePng(10 + i, 10))).body.id as string)
  );
  const A = await connect(alice.token);
  A.send({ type: "subscribe", roomId: room.id });
  await waitFor(() => A.inbox.find((m) => m.type === "subscribed"));
  const shape = (id: string, imageId: string, fn = "draw") =>
    JSON.stringify({ id, function: fn, shape: { type: "rect", kind: "image", imageId, x: 0, y: 0, width: 10, height: 10 }, timestamp: Date.now() });
  for (const m of [shape("a", used), shape("b", erased), shape("b", erased, "erase")]) {
    A.send({ type: "chat", roomId: room.id, message: m });
    await waitFor(() => A.inbox.find((x) => x.type === "broadcasted" && x.message === m));
  }
  A.ws.close();
  sql(`update "Image" set "createdAt" = now() - interval '25 hours' where "roomId"=${room.id} and id <> '${recent}'`);
  const purge = () => Number(sql(`select purge_unused_images((now() - interval '24 hours')::timestamp(3))`));
  const left = () => sql(`select string_agg(id, ',' order by id) from "Image" where "roomId"=${room.id}`).split(",");

  // The erased shape can still be undone: its image stays with it.
  expect(purge()).toBeGreaterThanOrEqual(1);
  expect(left()).toEqual([used, erased, recent].sort());
  expect(left()).not.toContain(unused);
  // Once the erased shape is purged, its image goes on the next run.
  sql(`update "Chat" set "updatedAt" = now() - interval '25 hours' where "roomId"=${room.id} and "shapeId"='b'`);
  sql(`select purge_erased_shapes((now() - interval '24 hours')::timestamp(3))`);
  purge();
  expect(left()).toEqual([used, recent].sort());
});
