import { LASER_FADE_MS, LASER_RGB, LASER_SEND_INTERVAL_MS } from "./constants";
import type { LaserPoint } from "./types";

type SentPoint = { x: number; y: number; start?: true };

/**
 * Laser pointer trails: ours ("self") and one per remote connection id. A
 * fading trail, never stored: ours goes out in batches (every
 * LASER_SEND_INTERVAL_MS) that the server relays without touching the
 * database.
 */
export class LaserPointer {
  private trails = new Map<string, LaserPoint[]>();
  private outbox: SentPoint[] = [];
  private timer?: number;
  private lastSent = 0;
  private frame?: number;

  constructor(
    private host: {
      /** Sends a batch of our points to the room. */
      send(points: SentPoint[]): void;
      render(): void;
    }
  ) {}

  /** A point of ours (world units); `start` begins a new stroke. */
  point(pos: { x: number; y: number }, start = false) {
    this.add("self", { x: pos.x, y: pos.y, t: performance.now(), start });
    this.outbox.push(start ? { x: pos.x, y: pos.y, start: true } : { x: pos.x, y: pos.y });
    const wait = LASER_SEND_INTERVAL_MS - (performance.now() - this.lastSent);
    if (wait <= 0) this.flush();
    else if (this.timer === undefined) this.timer = window.setTimeout(() => this.flush(), wait);
  }

  /** Sends our points still waiting. */
  flush() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.outbox.length) return;
    this.lastSent = performance.now();
    this.host.send(this.outbox);
    this.outbox = [];
  }

  /**
   * Someone's batch. Spread over the interval it was drawn in, so it fades
   * smoothly instead of in steps.
   */
  received(connId: string, points: { x: number; y: number; start?: boolean }[]) {
    const now = performance.now();
    const n = points.length;
    points.forEach((p, i) => {
      this.add(connId, {
        x: p.x,
        y: p.y,
        start: p.start,
        t: now - ((n - 1 - i) * LASER_SEND_INTERVAL_MS) / n,
      });
    });
  }

  private add(key: string, point: LaserPoint) {
    let trail = this.trails.get(key);
    if (!trail) this.trails.set(key, (trail = []));
    trail.push(point);
    this.schedule();
  }

  /** Keeps rendering while any trail is still fading. */
  private schedule() {
    if (this.frame !== undefined || !this.trails.size) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.host.render();
    });
  }

  /**
   * Trails in world space (`ctx` already transformed, at zoom `scale`): a
   * soft glow under a bright core, both fading with age.
   */
  draw(ctx: CanvasRenderingContext2D, scale: number, core: string) {
    const now = performance.now();
    for (const [key, trail] of this.trails) {
      const live = trail.filter((p) => now - p.t < LASER_FADE_MS);
      if (!live.length) {
        this.trails.delete(key);
        continue;
      }
      this.trails.set(key, live);
      ctx.save();
      // Flat ends: round caps on see-through segments overlap at every joint
      // and show as beads along the trail.
      ctx.lineCap = "butt";
      for (const [width, alpha, rgb] of [
        [10, 0.25, LASER_RGB],
        [3, 1, core],
      ] as const) {
        for (let i = 1; i < live.length; i++) {
          const a = live[i - 1]!;
          const b = live[i]!;
          if (b.start) continue;
          const life = 1 - (now - b.t) / LASER_FADE_MS;
          ctx.strokeStyle = `rgba(${rgb}, ${alpha * life})`;
          ctx.lineWidth = (width * (0.4 + 0.6 * life)) / scale;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      // A dot at the tip while the pointer is held still.
      const tip = live[live.length - 1]!;
      const tipLife = 1 - (now - tip.t) / LASER_FADE_MS;
      ctx.fillStyle = `rgba(${LASER_RGB}, ${0.9 * tipLife})`;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 4 / scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    this.schedule();
  }

  dispose() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
  }
}
