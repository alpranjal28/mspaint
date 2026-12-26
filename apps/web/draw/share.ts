// Sharing the local board: a copy of it becomes a new room. Nothing is sent
// until createSharedRoom(), which only the dialog's Share button calls.
import { IMPORT_MAX_SHAPES, ImportShape } from "@repo/common/zod-types";
import { authedRequest } from "../src/lib/auth";
import { UploadError, uploadImage } from "./http";
import type { LocalConnection } from "./localConnection";

/** What the server keeps for one room (ROOM_IMAGES_MAX_BYTES). */
const IMAGES_MAX_BYTES = 50 * 1024 * 1024;

export type SharedRoom = { id: number; slug: string; shareCode: string; viewCode: string };
type Picture = { id: string; blob: Blob };
export type Copy = {
  shapes: ImportShape[];
  pictures: Picture[];
  /** Shapes that can't go along: damaged, or their picture is missing. */
  left: number;
  /** Why it can't be shared at all, if it can't. */
  refusal: string | null;
};

/**
 * Reads the board and readies a copy: checked with the server's own schema,
 * so one damaged shape doesn't get the whole board refused. Pictures get new
 * ids, as an id belongs to one room for good: a board may be shared twice.
 */
export async function readCopy(conn: LocalConnection): Promise<Copy> {
  const stored = await conn.loadShapes();
  const pictures = new Map<string, Picture | null>();
  const shapes: ImportShape[] = [];
  for (const s of stored) {
    const { success, data } = ImportShape.safeParse(s);
    if (!success) continue;
    if (data.shape.type === "rect" && data.shape.kind === "image") {
      const from = data.shape.imageId;
      if (!from) continue;
      if (!pictures.has(from)) {
        const blob = await conn.fetchImage(from).catch(() => null);
        pictures.set(from, blob && { id: crypto.randomUUID(), blob });
      }
      const picture = pictures.get(from);
      if (!picture) continue;
      data.shape.imageId = picture.id;
    }
    shapes.push(data);
  }
  const found = [...pictures.values()].filter((p): p is Picture => !!p);
  const refusal = !shapes.length
    ? "There’s nothing on this board to share yet."
    : shapes.length > IMPORT_MAX_SHAPES
      ? `This board has ${shapes.length.toLocaleString("en")} shapes. At most ${IMPORT_MAX_SHAPES.toLocaleString("en")} can be shared.`
      : found.reduce((sum, p) => sum + p.blob.size, 0) > IMAGES_MAX_BYTES
        ? "The images on this board add up to more than the 50 MB a room can hold."
        : null;
  return { shapes, pictures: found, left: stored.length - shapes.length, refusal };
}

/** Makes the room, with every shape in it. Throws, and then there's no room. */
export async function createSharedRoom(name: string, { shapes }: Copy): Promise<SharedRoom> {
  const { room } = await authedRequest<{ room: SharedRoom }>({
    method: "POST",
    url: "/rooms/import",
    data: { name, shapes },
  });
  return room;
}

/**
 * Uploads the pictures not yet `sent`, adding each as it lands: call it again
 * to pick up where it stopped. One the server refuses for good is skipped and
 * counted; anything else (no network, too many at once) throws.
 */
export async function uploadPictures(
  roomId: number,
  { pictures }: Copy,
  sent: Set<string>,
  onProgress: () => void
): Promise<number> {
  let refused = 0;
  for (const { id, blob } of pictures) {
    if (sent.has(id)) continue;
    try {
      await uploadImage(roomId, blob, id);
    } catch (err) {
      if (!(err instanceof UploadError) || err.retry) throw err;
      refused++;
    }
    sent.add(id);
    onProgress();
  }
  return refused;
}
