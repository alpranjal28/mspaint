// The board kept in this browser (no account, no server): IndexedDB, because
// localStorage holds about 5 MB, blocks the page on every write, and can't
// keep pictures. See LocalConnection, the only thing that should write here.
import type { Payload } from "./http";

const DB_NAME = "draw-app";
const DB_VERSION = 1;
const SHAPES = "shapes";
const IMAGES = "images";
/** The one local board there is so far. Records carry it, so more can come. */
export const LOCAL_BOARD = "default";
/** A picture no shape uses is dropped once it's this old (undo may still want a newer one). */
const ORPHAN_IMAGE_MS = 24 * 60 * 60 * 1000;

/** `seq` keeps the order shapes were first stored in, as the server's ids do. */
type ShapeRow = { seq?: number; board: string; id: string; message: string };
type ImageRow = { board: string; id: string; blob: Blob; at: number };

const result = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Settles when the transaction is committed: only then is anything saved. */
const committed = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("The browser stopped the save"));
  });

let opening: Promise<IDBDatabase> | null = null;
const lostListeners = new Set<() => void>();

/** Called when the browser takes the database away (site data cleared). Returns the unsubscribe. */
export function onStoreLost(fn: () => void): () => void {
  lostListeners.add(fn);
  return () => lostListeners.delete(fn);
}

/** The database, opened once per page. Throws where the browser doesn't allow it. */
export function openStore(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      const shapes = db.createObjectStore(SHAPES, { keyPath: "seq", autoIncrement: true });
      shapes.createIndex("byBoard", "board");
      shapes.createIndex("byShape", ["board", "id"], { unique: true });
      db.createObjectStore(IMAGES, { keyPath: ["board", "id"] }).createIndex("byBoard", "board");
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Another tab is holding the board's storage"));
    request.onsuccess = () => {
      const db = request.result;
      // A newer version of the app wants to upgrade it: don't stand in the way.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      db.onclose = () => {
        opening = null;
        lostListeners.forEach((fn) => fn());
      };
      resolve(db);
    };
  });
  opening.catch(() => (opening = null)); // the next call tries again
  return opening;
}

/** Every stored shape's message, in order. */
export async function readShapes(board: string): Promise<string[]> {
  const db = await openStore();
  const rows = await result<ShapeRow[]>(db.transaction(SHAPES).objectStore(SHAPES).index("byBoard").getAll(board));
  return rows.sort((a, b) => a.seq! - b.seq!).map((r) => r.message);
}

/** A saved write, to confirm. `stored`: for un-erase, the shape as it's kept. */
export type Saved = { message: string; stored?: string };

/**
 * Applies shape writes in one transaction: all of them are saved, or none.
 * The rules are the server's (`handleChat` in the ws backend): a draw of a
 * shape already here changes nothing, a move only touches a shape that's
 * here. Except that an erase really deletes: an un-erase carries the whole
 * shape, and nothing erased should linger on someone's disk.
 */
export async function writeShapes(board: string, messages: string[]): Promise<Saved[]> {
  const db = await openStore();
  const tx = db.transaction(SHAPES, "readwrite");
  const done = committed(tx);
  done.catch(() => {}); // a failure is reported below, once
  const store = tx.objectStore(SHAPES);
  const byShape = store.index("byShape");
  const apply = async (message: string): Promise<Saved> => {
    const write = JSON.parse(message) as Omit<Payload, "function"> & { function: string };
    const { id } = write;
    if (typeof id !== "string") return { message };
    const row = await result<ShapeRow | undefined>(byShape.get([board, id]));
    if (write.function === "draw") {
      if (!row) store.add({ board, id, message } satisfies ShapeRow);
    } else if (write.function === "move") {
      if (row) store.put({ ...row, message } satisfies ShapeRow);
    } else if (write.function === "erase") {
      if (row) store.delete(row.seq!);
    } else if (write.function === "un-erase" && write.shape) {
      const stored = row?.message ?? JSON.stringify({ ...write, function: "draw" });
      if (!row) store.add({ board, id, message: stored } satisfies ShapeRow);
      return { message, stored };
    }
    return { message };
  };
  try {
    const saved: Saved[] = [];
    // One after another: a later write may depend on an earlier one.
    for (const message of messages) saved.push(await apply(message));
    await done;
    return saved;
  } catch (err) {
    try {
      tx.abort();
    } catch {
      // already over
    }
    throw tx.error ?? err;
  }
}

export async function readImage(board: string, id: string): Promise<Blob | null> {
  const db = await openStore();
  const row = await result<ImageRow | undefined>(db.transaction(IMAGES).objectStore(IMAGES).get([board, id]));
  return row?.blob ?? null;
}

export async function writeImage(board: string, id: string, blob: Blob): Promise<void> {
  const db = await openStore();
  const tx = db.transaction(IMAGES, "readwrite");
  tx.objectStore(IMAGES).put({ board, id, blob, at: Date.now() } satisfies ImageRow);
  await committed(tx);
}

/** Drops pictures that no shape uses any more, unless they're recent. */
export async function dropUnusedImages(board: string, used: Set<string>): Promise<void> {
  const db = await openStore();
  const tx = db.transaction(IMAGES, "readwrite");
  const done = committed(tx);
  const cutoff = Date.now() - ORPHAN_IMAGE_MS;
  const walk = tx.objectStore(IMAGES).index("byBoard").openCursor(board);
  walk.onsuccess = () => {
    const at = walk.result;
    if (!at) return;
    const row = at.value as ImageRow;
    if (!used.has(row.id) && row.at < cutoff) at.delete();
    at.continue();
  };
  await done;
}

/** Within a transaction on both stores: removes a board's shapes and pictures. */
function clearBoard(tx: IDBTransaction, board: string): Promise<unknown> {
  return Promise.all(
    [SHAPES, IMAGES].map(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const walk = tx.objectStore(name).index("byBoard").openCursor(board);
          walk.onerror = () => reject(walk.error);
          walk.onsuccess = () => {
            if (!walk.result) return resolve();
            walk.result.delete();
            walk.result.continue();
          };
        })
    )
  );
}

/** Deletes a board: its shapes and its pictures. */
export async function deleteBoard(board: string): Promise<void> {
  await replaceBoard(board, [], []);
}

/** Swaps everything on a board for something else, or if that fails, nothing. */
export async function replaceBoard(
  board: string,
  shapes: { id: string; message: string }[],
  images: { id: string; blob: Blob }[]
): Promise<void> {
  const db = await openStore();
  const tx = db.transaction([SHAPES, IMAGES], "readwrite");
  const done = committed(tx);
  done.catch(() => {}); // a failure is reported below, once
  try {
    await clearBoard(tx, board);
    for (const { id, message } of shapes) tx.objectStore(SHAPES).add({ board, id, message } satisfies ShapeRow);
    const at = Date.now();
    for (const { id, blob } of images) tx.objectStore(IMAGES).put({ board, id, blob, at } satisfies ImageRow);
    await done;
  } catch (err) {
    try {
      tx.abort();
    } catch {
      // already over
    }
    throw tx.error ?? err;
  }
}
