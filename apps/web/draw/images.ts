// Pictures on the board: pasted or dropped, stored by the HTTP API. Files
// are read here, and shrunk or re-encoded before upload (see Game.addImages).
import type { BoardConnection } from "./connection";
import { statusOf, UploadError } from "./http";

/** At most this many images from one paste or drop. */
export const IMAGE_PASTE_MAX = 10;
/** Bigger than this (px, either side) is shrunk before upload. */
export const IMAGE_MAX_SIDE = 2560;
/** Bigger than this (bytes) is re-encoded before upload; the server takes 3 MB. */
export const IMAGE_REENCODE_BYTES = 1024 * 1024;
/** The types the server keeps as they are; anything else the browser can read is re-encoded. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** A new image covers at most this share of the view. */
export const IMAGE_VIEW_SHARE = 0.6;
/** Between images placed side by side, in world units. */
export const IMAGE_GAP = 24;
/** Our upload, failing for a while (offline, a server error): tried at most this far apart. */
export const UPLOAD_RETRY_MAX_MS = 30_000;
/** Someone else's picture that isn't stored yet: looked for at most this far apart. */
export const IMAGE_WAIT_MAX_MS = 60_000;

/** A picture on the board, by image id (see Game.images). */
export type ImageEntry = {
  state: "loading" | "ready" | "waiting" | "error";
  bitmap?: ImageBitmap;
  blob?: Blob;
  /** Settles when the latest attempt to load it does. */
  done: Promise<void>;
  /** Attempts that found it not there yet, and the timer for the next. */
  tries: number;
  retry?: number;
};

/** Image files in a paste or drop, in order. */
export function imageFiles(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  let files = [...data.files];
  // Some sources list a pasted image only as an item.
  if (!files.length) files = [...data.items].filter((i) => i.kind === "file").map((i) => i.getAsFile()!).filter(Boolean);
  return files.filter((f) => f.type.startsWith("image/"));
}

/**
 * A picture ready to upload: as it is when it's small and of a type the
 * server keeps; otherwise shrunk to IMAGE_MAX_SIDE and re-encoded as WebP
 * (which keeps transparency). Throws if the browser can't read it.
 */
export async function prepareImage(file: Blob): Promise<{ blob: Blob; bitmap: ImageBitmap }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("That file isn't an image that can be added");
  }
  const side = Math.max(bitmap.width, bitmap.height);
  if (side <= IMAGE_MAX_SIDE && IMAGE_TYPES.includes(file.type) && file.size <= IMAGE_REENCODE_BYTES) {
    return { blob: file, bitmap };
  }
  const k = Math.min(1, IMAGE_MAX_SIDE / side);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bitmap.width * k));
  c.height = Math.max(1, Math.round(bitmap.height * k));
  c.getContext("2d")!.drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, "image/webp", 0.9));
  if (!blob) throw new Error("That image couldn't be read");
  return { blob, bitmap: await createImageBitmap(blob) };
}

export const dataUrlOf = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** What the image store needs from the board. */
export type ImageHost = {
  /** Draw again: a picture loaded, or gave up. */
  render(): void;
  /** Our upload of `imageId` is stored: tell the room. */
  stored(imageId: string): void;
  /** The server refused `imageId`: its shapes must go. */
  refused(imageId: string): void;
  /** Uploads went or came, or failed (`error`): update the "Images" notice. */
  uploads(error: string | null): void;
  /** What's unsaved changed (uploads count). */
  saving(): void;
};

/**
 * The room's pictures, by image id: loading, ready (the bitmap, and the
 * file for SVG export), waiting (its shape is here but the upload isn't
 * yet: tried again now and then, and at once on "image-ready") or failed.
 * Loaded once per board, when first drawn; ours are ready from the start.
 *
 * Also our uploads still to go, oldest first: their shapes are already on
 * the board. Sent one at a time, again after a failure, until the server
 * stores or refuses each.
 */
export class ImageStore {
  private entries = new Map<string, ImageEntry>();
  private uploads: { imageId: string; blob: Blob; tries: number; nextAt: number }[] = [];
  private busy = false;
  /** Pictures being read for the queue (copied from another room). */
  private fetching = 0;
  private disposed = false;

  constructor(
    private board: Pick<BoardConnection, "local" | "fetchImage" | "storeImage" | "fetchImageFrom">,
    private host: ImageHost
  ) {}

  /** The picture for an image id, if it was asked for before. */
  get(id: string) {
    return this.entries.get(id);
  }

  /** The picture for an image id: loading it the first time it's asked for. */
  entry(id: string) {
    let entry = this.entries.get(id);
    if (!entry) {
      entry = { state: "loading", tries: 0, done: Promise.resolve() };
      this.entries.set(id, entry);
      this.fetchEntry(id, entry);
    }
    return entry;
  }

  /** Someone's upload landed ("image-ready"): show it if we were waiting for it. */
  arrived(id: string) {
    const entry = this.entries.get(id);
    if (entry && entry.state !== "ready") this.fetchEntry(id, entry);
  }

  /** Waits until these pictures are loaded (or have failed): for exports. */
  async load(ids: string[]) {
    await Promise.all(ids.map((id) => this.entry(id).done));
  }

  /** A refused picture: forgotten. */
  forget(id: string) {
    this.entries.delete(id);
  }

  /** Our uploads still to go: unsaved work. */
  get pending(): number {
    return this.uploads.length;
  }

  /**
   * For the "Images" notice: uploads still to go (and copies being read),
   * and whether they're waiting for the browser to be back online.
   */
  status() {
    const pending = this.uploads.length + this.fetching;
    return { pending, waiting: pending > 0 && this.offline };
  }

  /** The network is needed, and isn't there. A local board saves without it. */
  private get offline() {
    return !this.board.local && typeof navigator !== "undefined" && navigator.onLine === false;
  }

  /**
   * Loads a picture into its entry. Not there yet (404: its upload is still
   * on its way): waiting, and tried again later, or when "image-ready" says.
   */
  private fetchEntry(id: string, entry: ImageEntry) {
    clearTimeout(entry.retry);
    entry.retry = undefined;
    entry.done = this.board.fetchImage(id)
      .then(async (blob) => {
        entry.bitmap = await createImageBitmap(blob);
        entry.blob = blob;
        entry.state = "ready";
      })
      .catch((err) => {
        const status = statusOf(err);
        if (status === 404 || status === null || status >= 500) {
          entry.state = "waiting";
          entry.tries++;
          const wait = Math.min(IMAGE_WAIT_MAX_MS, 2_000 * 2 ** (entry.tries - 1));
          if (!this.disposed) entry.retry = window.setTimeout(() => this.fetchEntry(id, entry), wait);
        } else {
          entry.state = "error";
        }
      })
      .finally(() => !this.disposed && this.host.render());
  }

  /** A prepared picture: shown from memory at once, stored when the network lets us. Returns its new id. */
  queue(blob: Blob, bitmap: ImageBitmap): string {
    const imageId = crypto.randomUUID();
    this.entries.set(imageId, { state: "ready", bitmap, blob, tries: 0, done: Promise.resolve() });
    this.uploads.push({ imageId, blob, tries: 0, nextAt: 0 });
    this.host.saving();
    void this.flush();
    return imageId;
  }

  /**
   * Pictures of another board (a room we're in, or this browser's own),
   * queued as new ones here.
   * Returns each new id by old id; those that couldn't be read are missing.
   */
  async copy(fromRoom: number, ids: string[]): Promise<Map<string, string>> {
    const moved = new Map<string, string>();
    let failure: string | null = null;
    this.fetching += ids.length;
    this.host.uploads(null);
    for (const id of ids) {
      try {
        const blob = await this.board.fetchImageFrom(fromRoom, id);
        moved.set(id, this.queue(blob, await createImageBitmap(blob)));
      } catch {
        failure = this.board.local ? "Images from a room can't be pasted here" : "An image couldn't be copied";
      } finally {
        this.fetching--;
      }
    }
    this.host.uploads(failure);
    return moved;
  }

  /**
   * Sends the oldest waiting upload, then the next. Offline, or after a
   * failure that may pass (no answer, a server error, too many at once), it
   * waits and tries again, sooner once the network is back. Refused (too big,
   * not an image, no longer an editor): its shapes are taken away again.
   */
  async flush() {
    const item = this.uploads[0];
    if (this.busy || this.disposed || !item || Date.now() < item.nextAt) return;
    if (this.offline) {
      this.host.uploads(null);
      return;
    }
    this.busy = true;
    let failure: string | null = null;
    try {
      await this.board.storeImage(item.imageId, item.blob);
      this.uploads = this.uploads.filter((u) => u !== item);
      this.host.stored(item.imageId);
    } catch (err) {
      if (err instanceof UploadError && !err.retry) {
        this.uploads = this.uploads.filter((u) => u !== item);
        this.host.refused(item.imageId);
        this.entries.delete(item.imageId);
        failure = err.message;
      } else {
        item.tries++;
        const backoff = Math.min(UPLOAD_RETRY_MAX_MS, 1_000 * 2 ** item.tries);
        item.nextAt = Date.now() + Math.max(backoff, err instanceof UploadError ? err.waitMs : 0);
      }
    } finally {
      this.busy = false;
    }
    if (this.disposed) return;
    this.host.uploads(failure);
    this.host.saving();
    if (this.uploads[0] && Date.now() >= this.uploads[0].nextAt) void this.flush();
  }

  /** The network is back (or the room rejoined): waiting uploads go now. */
  online = () => {
    for (const item of this.uploads) item.nextAt = 0;
    void this.flush();
  };

  dispose() {
    this.disposed = true;
    for (const entry of this.entries.values()) clearTimeout(entry.retry);
  }
}
