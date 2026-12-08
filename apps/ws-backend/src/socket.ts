// The live socket, as the room logic sees it: whichever server runs it.
// `index.ts` runs on Node with the `ws` library, `bun.ts` on Bun's own
// WebSocket server. Everything else (rooms, shapes, comments, membership)
// is written against this, so both behave the same.

/** One open socket: a user in one tab. */
export interface Sock {
  /** Still open: sends to a closed socket are dropped. */
  readonly open: boolean;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  /** In or out of a room's broadcasts (Bun: a topic; ws: nothing to do). */
  join(roomId: number): void;
  leave(roomId: number): void;
  /** To everyone in the room but this socket. */
  publish(roomId: number, data: string): void;
}

/** How a broadcast reaches a whole room. The server entry sets it. */
export type Publisher = (roomId: number, data: string) => void;

let publisher: Publisher | null = null;

export function setPublisher(p: Publisher) {
  publisher = p;
}

/** To everyone in the room, using the server's own broadcast. */
export function publishToRoom(roomId: number, data: string, fallback: () => void) {
  if (publisher) publisher(roomId, data);
  else fallback();
}

/** Bun's topic name for a room. */
export const topic = (roomId: number) => `room:${roomId}`;
