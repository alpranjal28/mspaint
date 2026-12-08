import { RESEND_AFTER_MS } from "./constants";

/**
 * Shape writes not yet confirmed by the server, oldest first. A write stays
 * queued until the server echoes it back (it does that only after storing
 * it), so nothing is lost to a dropped link: it goes again on the next
 * rejoin, or after RESEND_AFTER_MS without an echo.
 */
export class Outbox {
  private items: { id: string; fn: string; text: string; sentAt: number }[] = [];
  /** Sent moves since replaced by a newer one: their echoes are still ours. */
  private replaced = new Set<string>();

  private superseded(text: string) {
    this.replaced.add(text);
    // Echoes that never come (a dropped link) mustn't pile up.
    if (this.replaced.size > 500) this.replaced.delete(this.replaced.values().next().value!);
  }

  constructor(
    /** Sends one write now; false when the link is down. */
    private send: (text: string) => boolean,
    /** What's waiting changed. */
    private changed: () => void
  ) {}

  get length(): number {
    return this.items.length;
  }

  /** Some write was never sent, or has gone unconfirmed too long. */
  get stale(): boolean {
    const now = Date.now();
    return this.items.some((o) => !o.sentAt || now - o.sentAt >= RESEND_AFTER_MS);
  }

  /** Queues a write and sends it if the link is up. */
  add(message: { id?: string; function?: string }) {
    const id = String(message.id ?? "");
    const fn = String(message.function ?? "");
    // Only the latest position of a shape matters: an older queued move is replaced.
    if (fn === "move") {
      this.items = this.items.filter((o) => {
        if (o.fn !== "move" || o.id !== id) return true;
        // Already sent: its echo may still come, and must still read as ours.
        if (o.sentAt) this.superseded(o.text);
        return false;
      });
    }
    this.items.push({ id, fn, text: JSON.stringify(message), sentAt: 0 });
    this.flush();
  }

  /** Sends what's unsent, and re-sends what's gone unconfirmed too long (or everything, `force`). */
  flush(force = false) {
    const now = Date.now();
    for (const item of this.items) {
      if (!force && item.sentAt && now - item.sentAt < RESEND_AFTER_MS) continue;
      if (!this.send(item.text)) break;
      item.sentAt = now;
    }
    this.changed();
  }

  /** The server echoed a write: if it was ours, it's saved (and true). */
  confirm(text: unknown): boolean {
    const i = this.items.findIndex((o) => o.text === text);
    if (i === -1) return typeof text === "string" && this.replaced.delete(text);
    this.items.splice(i, 1);
    this.changed();
    return true;
  }

  /** Drops everything waiting (the server would refuse it now). */
  clear() {
    this.items = [];
    this.changed();
  }

  /** Whether a write of this shape is still waiting. */
  has(shapeId: string): boolean {
    return this.items.some((o) => o.id === shapeId);
  }

  /** The shapes with writes still waiting. */
  shapeIds(): Set<string> {
    return new Set(this.items.map((o) => o.id));
  }
}
