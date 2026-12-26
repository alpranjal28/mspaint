import { WS_BACKEND_URL } from "../config";
import { ensureSession, redirectToAuth } from "../src/lib/auth";
import { fetchImage, loadShapes, type Payload, uploadImage } from "./http";
import { LOCAL_ROOM, readLocalImage } from "./localConnection";

/**
 * Where the live link to a room stands.
 * - connecting: the first attempt; nothing is on screen yet.
 * - waiting: the owner hasn't approved us yet.
 * - open: subscribed; writes go straight out.
 * - reconnecting: we were in, the link dropped, and we're trying again.
 *   The canvas stays up and writes wait in Game's outbox.
 * - failed: the very first attempt never got in.
 * - denied / removed: the room turned us away (no retry).
 */
export type LinkState = "connecting" | "waiting" | "open" | "reconnecting" | "failed" | "denied" | "removed";
export type Role = "editor" | "viewer";

/**
 * What a board is connected to: a room on the server (RoomConnection), or
 * this browser's own storage (LocalConnection). Game and the canvas chrome
 * use only this, so they work the same on both.
 */
export interface BoardConnection {
  /** Kept in this browser: no other people, no comments, no server. */
  readonly local: boolean;
  readonly state: LinkState;
  readonly role: Role;
  /** When the next reconnect attempt runs (ms epoch), while reconnecting. */
  readonly retryAt: number | null;
  /** Start with everything in view: a board just opened from a file may be drawn anywhere. */
  readonly fitOnLoad?: boolean;
  /** Game's handler for everything that isn't subscription control. */
  onMessage?: (data: any) => void;
  /** Called when the board may have changed without us hearing: load it again. */
  onRejoin?: () => void;
  /** Subscribes to state changes; returns the unsubscribe. */
  subscribe(fn: (state: LinkState) => void): () => void;
  start(): void;
  stop(): void;
  /**
   * Sends now; false means it wasn't sent. A shape write (`chat`) comes back
   * through `onMessage` as "broadcasted", with the same text, once it's stored.
   */
  send(message: object): boolean;
  retryNow(): void;

  /** The board's shapes, handed to `onPage` as they arrive. Throws on failure. */
  loadShapes(onPage?: (page: Payload[]) => void, cancelled?: () => boolean): Promise<Payload[]>;
  /** A picture on this board. Throws; statusOf() tells a refusal from "not there yet". */
  fetchImage(id: string): Promise<Blob>;
  /** Stores a picture on this board. Throws: UploadError with `retry: false` is final. */
  storeImage(id: string, blob: Blob): Promise<unknown>;
  /** A picture on another board (by room id; LOCAL_ROOM for this browser's), to copy here. */
  fetchImageFrom(roomId: number, id: string): Promise<Blob>;
}

/** Ping this often while open... */
const HEARTBEAT_MS = 5_000;
/** ...and treat the link as dead after this long with nothing from the server. */
const SILENCE_MS = 12_000;
/** Give up on an attempt that hasn't got into the room by then. */
const ATTEMPT_MS = 8_000;
/** Backoff between reconnects: 0.5s doubling up to this. */
const MAX_RETRY_MS = 10_000;

/**
 * The live connection to one room, across reconnects. Game reads messages
 * through `onMessage` and is told about each rejoin through `onRejoin`, so
 * it keeps working when the socket underneath is replaced.
 *
 * Bad wifi often leaves a socket that never closes, it just goes quiet: the
 * heartbeat catches that, and the browser's `offline` event catches the rest
 * at once.
 */
export class RoomConnection implements BoardConnection {
  readonly local = false;
  state: LinkState = "connecting";
  role: Role = "editor";
  /** When the next reconnect attempt runs (ms epoch), while reconnecting. */
  retryAt: number | null = null;
  /** Game's handler for everything that isn't subscription control. */
  onMessage?: (data: any) => void;
  /** Called each time we get back into the room after a drop. */
  onRejoin?: () => void;

  private ws: WebSocket | null = null;
  private everOpen = false;
  private attempt = 0;
  private retryTimer?: number;
  private attemptTimer?: number;
  /** An attempt is under way (fetching a token, or the socket is up). */
  private trying = false;
  private heartbeat?: number;
  private lastHeard = 0;
  private stopped = false;
  private listeners = new Set<(state: LinkState) => void>();

  constructor(private roomId: number) {}

  /** Subscribes to state changes; returns the unsubscribe. */
  subscribe(fn: (state: LinkState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  start() {
    window.addEventListener("online", this.retryNow);
    window.addEventListener("offline", this.onOffline);
    this.connect();
  }

  stop() {
    this.stopped = true;
    window.removeEventListener("online", this.retryNow);
    window.removeEventListener("offline", this.onOffline);
    clearTimeout(this.retryTimer);
    clearTimeout(this.attemptTimer);
    clearInterval(this.heartbeat);
    this.detach()?.close();
  }

  /** Sends if the room is open right now; false means it wasn't sent. */
  send(message: object): boolean {
    if (this.state !== "open" || this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }

  loadShapes(onPage?: (page: Payload[]) => void, cancelled?: () => boolean) {
    return loadShapes(this.roomId, onPage, cancelled);
  }

  fetchImage(id: string) {
    return fetchImage(this.roomId, id);
  }

  storeImage(id: string, blob: Blob) {
    return uploadImage(this.roomId, blob, id);
  }

  async fetchImageFrom(roomId: number, id: string) {
    if (roomId !== LOCAL_ROOM) return fetchImage(roomId, id); // we're a member, or it's refused
    const blob = await readLocalImage(id);
    if (!blob) throw new Error("That image isn't in this browser any more");
    return blob;
  }

  /** Skips the backoff wait (the "Retry now" button, or the network came back). */
  retryNow = () => {
    if (this.state !== "reconnecting" || this.trying) return;
    clearTimeout(this.retryTimer);
    this.connect();
  };

  private onOffline = () => {
    if (this.state === "open") this.drop();
  };

  private setState(state: LinkState) {
    this.state = state;
    if (state !== "reconnecting") this.retryAt = null;
    this.listeners.forEach((fn) => fn(state));
  }

  private async connect() {
    if (this.trying) return;
    this.trying = true;
    this.retryAt = null;
    this.listeners.forEach((fn) => fn(this.state));
    // An attempt that hangs (a dead network can stall the handshake) is given up on.
    clearTimeout(this.attemptTimer);
    this.attemptTimer = window.setTimeout(() => {
      // Only while this attempt is still under way: not once it got in or was refused.
      if (!this.trying || this.state === "open" || this.state === "waiting" || this.stopped) return;
      this.detach()?.close();
      if (this.everOpen) this.scheduleRetry();
      else this.setState("failed");
    }, ATTEMPT_MS);
    // A token that's valid now: the server closes on bad ones without saying why.
    const token = await ensureSession().catch(() => undefined);
    if (this.stopped || !this.trying) return;
    if (token === null) return redirectToAuth();
    if (!token) return; // network trouble: the attempt timer retries

    const ws = new WebSocket(`${WS_BACKEND_URL}?token=${encodeURIComponent(token)}`);
    this.ws = ws;
    ws.onopen = () => {
      this.lastHeard = Date.now();
      ws.send(JSON.stringify({ type: "subscribe", roomId: this.roomId }));
    };
    ws.onmessage = (e) => {
      this.lastHeard = Date.now();
      let data: any;
      try {
        data = JSON.parse(e.data);
      } catch {
        return;
      }
      if (data.type === "pong") return;
      const here = Number(data.roomId) === this.roomId;
      if (here && data.type === "subscribed") {
        this.role = data.role === "viewer" ? "viewer" : "editor";
        this.attempt = 0;
        clearTimeout(this.attemptTimer);
        const rejoin = this.everOpen;
        this.everOpen = true;
        this.startHeartbeat();
        this.setState("open");
        if (rejoin) {
          // The role may have changed while we were away.
          this.onMessage?.({ type: "role", roomId: this.roomId, role: this.role });
          this.onRejoin?.();
        }
      } else if (here && data.type === "subscribe-pending") {
        clearTimeout(this.attemptTimer);
        this.setState("waiting"); // stays connected; "subscribed" arrives on approval
      } else if (here && data.type === "subscribe-error") {
        this.detach()?.close();
        this.setState("denied");
      } else {
        this.onMessage?.(data);
      }
    };
    ws.onerror = () => {};
    ws.onclose = (e) => {
      if (this.ws !== ws || this.stopped) return;
      this.detach();
      // The owner removed us (or deleted the room).
      if (e.code === 4003) return this.setState("removed");
      if (!this.everOpen) return this.setState("failed");
      this.scheduleRetry();
    };
  }

  /** Lets go of the current socket without hearing from it again. */
  private detach(): WebSocket | null {
    const ws = this.ws;
    this.ws = null;
    this.trying = false;
    clearInterval(this.heartbeat);
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = null;
      ws.onerror = () => {}; // closing a half-open socket may still error
    }
    return ws;
  }

  /** The link is dead (or hopeless): close it ourselves and start over. */
  private drop() {
    // A dead link may take minutes to finish closing; don't wait for it.
    this.detach()?.close();
    if (this.everOpen && !this.stopped) this.scheduleRetry();
  }

  private scheduleRetry() {
    const delay = Math.min(MAX_RETRY_MS, 500 * 2 ** this.attempt) * (0.8 + Math.random() * 0.4);
    this.attempt++;
    this.retryAt = Date.now() + delay;
    this.setState("reconnecting");
    clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => this.connect(), delay);
  }

  private startHeartbeat() {
    clearInterval(this.heartbeat);
    this.heartbeat = window.setInterval(() => {
      if (Date.now() - this.lastHeard > SILENCE_MS) return this.drop();
      this.ws?.send(JSON.stringify({ type: "ping" }));
    }, HEARTBEAT_MS);
  }
}
