import type { BoardConnection, LinkState } from "./connection";
import { type Payload, parseStored } from "./http";
import {
  deleteBoard,
  dropUnusedImages,
  LOCAL_BOARD,
  onStoreLost,
  openStore,
  readImage,
  readShapes,
  replaceBoard,
  writeImage,
  writeShapes,
} from "./localStore";

/** Why changes aren't being saved: no room left, or the browser refused. */
export type SaveProblem = "full" | "blocked";

/** Stands in for a room id on local boards. Real ids start at 1. */
export const LOCAL_ROOM = 0;

/** What tabs on the same board tell each other: a message for Game, or that the board is gone (and maybe another in its place). */
type TabMessage = { event: object } | { reset: { replaced: boolean } };

/** A picture on the local board, for pasting into a room. Null if it isn't there. */
export const readLocalImage = (id: string) => readImage(LOCAL_BOARD, id);

/**
 * The board kept in this browser, behind the same face as a room's live
 * link, so Game works on it unchanged. It never talks to the server: writes
 * go to IndexedDB, and are confirmed ("broadcasted") only once they're
 * committed. Other tabs on the board get each confirmed write too.
 */
export class LocalConnection implements BoardConnection {
  readonly local = true;
  readonly role = "editor";
  readonly retryAt = null;
  fitOnLoad = false;
  state: LinkState = "connecting";
  /** Set while changes can't be saved. They wait in Game's outbox, which tries again. */
  problem: SaveProblem | null = null;
  onMessage?: (data: any) => void;
  onRejoin?: () => void;
  /** The board was deleted or replaced, here or in another tab: start over with what's there now. */
  onReset?: (how: { replaced: boolean }) => void;

  private queue: string[] = [];
  private saving = false;
  private stopped = false;
  private askedToPersist = false;
  private tabs: BroadcastChannel | null = null;
  private offLost?: () => void;
  private listeners = new Set<(state: LinkState) => void>();

  subscribe(fn: (state: LinkState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  start() {
    if (typeof BroadcastChannel !== "undefined") {
      this.tabs = new BroadcastChannel(`draw-app:${LOCAL_BOARD}`);
      this.tabs.onmessage = ({ data }: MessageEvent<TabMessage>) => {
        if ("reset" in data) this.over(data.reset.replaced);
        else this.onMessage?.(data.event);
      };
    }
    // Site data cleared, or back from the browser's page cache (which hears
    // nothing from other tabs): show what's really stored.
    this.offLost = onStoreLost(() => this.onRejoin?.());
    window.addEventListener("pageshow", this.onPageShow);
    openStore().then(
      () => this.setState("open"),
      () => this.setState("failed")
    );
  }

  stop() {
    this.stopped = true;
    this.offLost?.();
    window.removeEventListener("pageshow", this.onPageShow);
    // Writes already taken still get saved, and other tabs still hear of
    // them: save() closes the channel when it's done.
    if (!this.saving) this.closeTabs();
  }

  private closeTabs() {
    this.tabs?.close();
    this.tabs = null;
  }

  private onPageShow = (e: PageTransitionEvent) => {
    if (e.persisted) this.onRejoin?.();
  };

  private setState(state: LinkState) {
    if (this.stopped) return;
    this.state = state;
    this.listeners.forEach((fn) => fn(state));
  }

  private setProblem(problem: SaveProblem | null) {
    if (this.problem === problem) return;
    this.problem = problem;
    this.setState(this.state);
  }

  /** Shape writes are saved. The rest (cursors, views, presenting) has nobody to go to. */
  send(message: object): boolean {
    if (this.stopped || this.state !== "open") return false;
    const { type, message: text } = message as { type?: string; message?: unknown };
    if (type === "chat" && typeof text === "string") {
      this.queue.push(text);
      void this.save();
    }
    return true;
  }

  retryNow = () => {};

  /** Saves what's queued, a batch per transaction: a drag of many shapes is one. */
  private async save() {
    if (this.saving) return;
    this.saving = true;
    while (this.queue.length) {
      const batch = this.queue;
      this.queue = [];
      if (await this.saveBatch(batch)) continue;
      // Too much together. One by one, erases still go through, and make room.
      if (batch.length > 1) for (const text of batch) await this.saveBatch([text]);
    }
    this.saving = false;
    if (this.stopped) this.closeTabs();
  }

  private async saveBatch(batch: string[]): Promise<boolean> {
    try {
      const saved = await writeShapes(LOCAL_BOARD, batch);
      this.worked();
      for (const s of saved) this.tell({ type: "broadcasted", ...s });
      return true;
    } catch (err) {
      this.failed(err);
      return false;
    }
  }

  /** To Game here, and to the other tabs. */
  private tell(event: object) {
    this.onMessage?.(event);
    this.tellTabs({ event });
  }

  private tellTabs(message: TabMessage) {
    this.tabs?.postMessage(message);
  }

  private worked() {
    this.setProblem(null);
    // Something worth keeping now: ask the browser not to clear it when
    // space runs low. It may ask the user, or say no; we carry on either way.
    if (this.askedToPersist) return;
    this.askedToPersist = true;
    navigator.storage?.persist?.().catch(() => {});
  }

  private failed(err: unknown) {
    console.error("Couldn't save to this browser:", err);
    this.setProblem((err as { name?: string } | null)?.name === "QuotaExceededError" ? "full" : "blocked");
  }

  async loadShapes(onPage?: (page: Payload[]) => void, cancelled?: () => boolean): Promise<Payload[]> {
    const shapes = parseStored(await readShapes(LOCAL_BOARD));
    if (cancelled?.()) return shapes;
    onPage?.(shapes);
    const used = new Set(shapes.flatMap(({ shape }) => (shape.type === "rect" && shape.imageId ? [shape.imageId] : [])));
    dropUnusedImages(LOCAL_BOARD, used).catch(() => {}); // only tidying: next time, then
    return shapes;
  }

  async fetchImage(id: string): Promise<Blob> {
    const blob = await readLocalImage(id);
    if (!blob) throw new Error("That image isn't stored here (yet)");
    return blob;
  }

  async storeImage(id: string, blob: Blob): Promise<void> {
    try {
      await writeImage(LOCAL_BOARD, id, blob);
    } catch (err) {
      this.failed(err);
      throw err;
    }
    this.worked();
    this.tellTabs({ event: { type: "image-ready", imageId: id } });
  }

  /** Pictures in rooms are behind an account, and a local board makes no requests. */
  async fetchImageFrom(): Promise<Blob> {
    throw new Error("Images from a room can't be pasted here");
  }

  /** Deletes the board from this browser, in every tab. */
  async deleteBoard(): Promise<void> {
    await deleteBoard(LOCAL_BOARD);
    this.reset(false);
  }

  /** Puts an opened file's board in place of this one, in every tab. On failure this one stays. */
  async replaceBoard(shapes: { id: string }[], images: { id: string; blob: Blob }[]): Promise<void> {
    await replaceBoard(
      LOCAL_BOARD,
      shapes.map((s) => ({ id: s.id, message: JSON.stringify(s) })),
      images
    );
    this.reset(true);
  }

  private reset(replaced: boolean) {
    this.tellTabs({ reset: { replaced } });
    this.over(replaced);
  }

  private over(replaced: boolean) {
    this.queue = [];
    this.stop();
    this.onReset?.({ replaced });
  }
}
