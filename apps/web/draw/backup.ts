// The local board as a file: saved to the device, and opened again. A file
// may come from anyone, so what's in it is checked like a shared board is.
import { ImportShape } from "@repo/common/zod-types";
import { z } from "zod";
import { dataUrlOf, IMAGE_TYPES, prepareImage } from "./images";
import type { LocalConnection } from "./localConnection";

const FILE_TYPE = "draw-app-board";
/** Bigger files aren't read (and aren't made): they'd be held in memory whole. */
export const BACKUP_MAX_BYTES = 200 * 1024 * 1024;
const MAX_SHAPES = 100_000;

/** The file's outline. Shapes and images are checked one by one: a bad one is left out, not fatal. */
const BackupFile = z.object({
  type: z.literal(FILE_TYPE),
  version: z.number().int().positive(),
  shapes: z.array(z.unknown()).max(MAX_SHAPES),
  images: z.array(z.unknown()).max(MAX_SHAPES),
});
const BackupImage = z.object({
  id: z.string().uuid(),
  type: z.string().refine((t) => IMAGE_TYPES.includes(t)),
  /** base64 */
  data: z.string(),
});

export type Contents = {
  shapes: ImportShape[];
  images: { id: string; blob: Blob }[];
  /** Shapes that were damaged, or whose picture was. */
  left: number;
};

/** Raised with a message to show as it is. */
export class BackupError extends Error {}

const imageOf = ({ shape }: ImportShape) => (shape.type === "rect" && shape.kind === "image" ? shape.imageId : undefined);

/**
 * The sound shapes, each id once, with the pictures they use. `picture`
 * finds one by id: null if it's missing or unreadable.
 */
async function collect(found: unknown[], picture: (id: string) => Promise<Blob | null>): Promise<Contents> {
  const seen = new Set<string>();
  const pictures = new Map<string, Blob | null>();
  const shapes: ImportShape[] = [];
  for (const item of found) {
    const { success, data } = ImportShape.safeParse(item);
    if (!success || seen.has(data.id)) continue;
    if (data.shape.type === "rect" && data.shape.kind === "image") {
      const id = imageOf(data);
      if (!id) continue;
      if (!pictures.has(id)) pictures.set(id, await picture(id));
      if (!pictures.get(id)) continue;
    }
    seen.add(data.id);
    shapes.push(data);
  }
  const images = [...pictures].flatMap(([id, blob]) => (blob ? [{ id, blob }] : []));
  return { shapes, images, left: found.length - shapes.length };
}

/** The board as a file to download, and how many damaged shapes it leaves out. */
export async function makeBackup(conn: LocalConnection): Promise<{ file: Blob; left: number }> {
  const { shapes, images, left } = await collect(await conn.loadShapes(), (id) => conn.fetchImage(id).catch(() => null));
  if (!shapes.length) throw new BackupError("There’s nothing on this board to download yet.");
  // In pieces: a board's pictures joined in one string could be too long for one.
  const parts: BlobPart[] = [
    `{"type":"${FILE_TYPE}","version":1,"savedAt":"${new Date().toISOString()}","shapes":${JSON.stringify(shapes)},"images":[`,
  ];
  for (const [i, { id, blob }] of images.entries()) {
    const data = (await dataUrlOf(blob)).split(",")[1] ?? "";
    parts.push(`${i ? "," : ""}${JSON.stringify({ id, type: blob.type, data })}`);
  }
  parts.push("]}");
  const file = new Blob(parts, { type: "application/json" });
  if (file.size > BACKUP_MAX_BYTES) throw new BackupError("This board is too big for one file. Remove some images first.");
  return { file, left };
}

/** Reads a backup, checking everything in it. Changes nothing. Throws BackupError. */
export async function readBackup(file: File): Promise<Contents> {
  if (file.size > BACKUP_MAX_BYTES) throw new BackupError("That file is too big to be a board.");
  const parsed = BackupFile.safeParse(
    await file.text().then(
      (text) => JSON.parse(text),
      () => null
    ).catch(() => null)
  );
  if (!parsed.success) throw new BackupError("That file isn’t a board saved from draw.app.");
  const { version, shapes, images } = parsed.data;
  if (version > 1) throw new BackupError("That file is from a newer version of draw.app. Reload the page and try again.");
  const byId = new Map<string, z.infer<typeof BackupImage>>();
  for (const item of images) {
    const image = BackupImage.safeParse(item);
    if (image.success) byId.set(image.data.id, image.data);
  }
  const contents = await collect(shapes, async (id) => {
    const image = byId.get(id);
    if (!image) return null;
    try {
      const bytes = Uint8Array.from(atob(image.data), (c) => c.charCodeAt(0));
      // As for a pasted picture: it must really be one, and no bigger than we'd keep.
      const { blob, bitmap } = await prepareImage(new Blob([bytes], { type: image.type }));
      bitmap.close();
      return blob;
    } catch {
      return null;
    }
  });
  if (!contents.shapes.length) throw new BackupError("There’s nothing in that file that can be opened.");
  return contents;
}
