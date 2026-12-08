/** Rate limits and size caps for live connections. */

// Open sockets per user (tabs, devices). Past this, new ones are refused.
export const MAX_CONNECTIONS_PER_USER = 20;

// Token bucket: `capacity` messages in a burst, refilled at `perSecond`.
// Over the limit, messages are dropped rather than queued.
export class Bucket {
  private tokens: number;
  private last = Date.now();
  constructor(
    private capacity: number,
    private perSecond: number
  ) {
    this.tokens = capacity;
  }
  take() {
    const now = Date.now();
    this.tokens = Math.min(
      this.capacity,
      this.tokens + ((now - this.last) / 1000) * this.perSecond
    );
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
// Every message. Dragging a big selection sends one move per shape per
// frame, so this is generous: it only stops floods.
export const newMessageBucket = () => new Bucket(5000, 2000);
// Messages that write a row (draw, erase, style, ...). A paste or undo of
// many shapes fits in the burst; a sustained stream doesn't.
export const newWriteBucket = () => new Bucket(1000, 50);

/** Ids from clients (shapes, comments, frames, images): at most this long. */
export const ID_MAX = 100;
